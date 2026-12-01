import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream, createWriteStream} from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {promisify} from 'node:util';

const run = promisify(execFile);
const repo = 'dimared/orbita-md';
const api = `https://api.github.com/repos/${repo}`;
const stable = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
const limit = 256 * 1024 * 1024;
function newer(version, current) {
  const parts = current.split('.').map(Number);
  for (const [i, part] of version.split('.').map(Number).entries()) {
    if (part !== parts[i]) return part > parts[i];
  }
  return false;
}
async function github(args, timeout) {
  return run('gh', args, {cwd: os.homedir(), timeout, maxBuffer: 2 * 1024 * 1024, windowsHide: true, env: {...process.env, GH_PROMPT_DISABLED: '1', GH_HOST: 'github.com'}});
}
async function latest(current) {
  const response = await fetch(api + '/releases/latest', {signal: AbortSignal.timeout(12000)});
  let release, privateAccess = false;
  if (response.status === 404) {
    try { release = JSON.parse((await github(['api', `repos/${repo}/releases/latest`], 15000)).stdout); privateAccess = true; }
    catch { throw new Error('GitHub Releases временно недоступен.'); }
  } else {
    if (!response.ok) throw new Error('GitHub Releases временно недоступен.');
    release = await response.json();
  }
  const version = String(release.tag_name).replace(/^v/, '');
  if (release.draft || release.prerelease || !stable.test(version) || release.tag_name !== 'v' + version || !newer(version, current)) return null;
  const name = `orbita-md-${version}-${process.platform}-${process.arch}.zip`;
  const asset = release.assets?.find((a) => a.name === name && a.state === 'uploaded');
  if (!asset || !/^sha256:[a-f0-9]{64}$/.test(asset.digest) || !(asset.size > 0 && asset.size <= limit)) return null;
  return {version, name, size: asset.size, digest: asset.digest.slice(7), privateAccess};
}
async function download(release, file) {
  if (release.privateAccess) {
    await github(['release', 'download', 'v'+release.version, '--repo', 'github.com/'+repo, '--pattern', release.name, '--output', file], 180000);
  } else {
    const url = `https://github.com/${repo}/releases/download/v${release.version}/${release.name}`;
    const response = await fetch(url, {signal: AbortSignal.timeout(180000)});
    if (!response.ok || !response.body) throw new Error('Не удалось скачать обновление.');
    let size = 0;
    const bounded = new Transform({transform(chunk, _, done) {
      size += chunk.length;
      if (size > release.size) done(new Error('Некорректный размер архива.')); else done(null, chunk);
    }});
    await pipeline(response.body, bounded, createWriteStream(file, {flags:'wx', mode:0o600}));
  }
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if ((await fs.stat(file)).size !== release.size || hash.digest('hex') !== release.digest) throw new Error('Контрольная сумма обновления не совпала.');
}
export function registerUpdates({app, version, busy, restart, fail}) {
  const launcher = process.env.ORBITA_INSTANCE && process.env.ORBITA_LAUNCHER;
  let cached, expires = 0, checking;
  let preparing = false, prepared = '', restarting = false;
  function offer(refresh = false) {
    if (checking) return checking;
    if (!refresh && Date.now() < expires) return cached;
    checking = latest(version).then((release) => {
      cached = release;
      expires = Date.now() + 3600000;
      return release;
    }).finally(() => { checking = undefined; });
    return checking;
  }
  app.get('/api/update', async (req, res) => {
    const release = await offer(req.query.refresh === '1');
    res.json({version: release?.version || null, installable: !!launcher});
  });
  app.post('/api/update/prepare', async (req, res) => {
    if (!launcher) fail(400, 'Автообновление доступно в сборке из Releases.');
    if (preparing || restarting) fail(409, 'Обновление уже выполняется.');
    const release = await offer();
    if (!release || req.body.version !== release.version) fail(409, 'Предложение обновления устарело.');
    if (prepared === release.version) return res.json({ok:true});
    if (preparing) fail(409, 'Обновление уже загружается.');
    preparing = true;
    let temp;
    try {
      temp = await fs.mkdtemp(path.join(os.tmpdir(),'orbita-update-'));
      const file = path.join(temp, 'release.zip');
      await download(release,file);
      await run(launcher, ['--unpack', file, release.version], {timeout:180000, windowsHide:true});
      prepared = release.version;
      res.json({ok:true});
    } catch {fail(502, 'Установка не удалась. Проверьте доступ к Releases, свободное место и права записи в папку программы.');}
    finally {preparing=false; if(temp) await fs.rm(temp,{recursive:true,force:true});}
  });
  app.post('/api/update/apply', async (req,res) => {
    if (!launcher || !prepared || req.body.version !== prepared || restarting) fail(409,'Обновление не готово.');
    if (busy()) fail(409,'Дождитесь завершения операций с файлами и Git.');
    restarting = true;
    try { await fs.writeFile(path.join(process.env.ORBITA_RUNTIME_DIR || path.dirname(launcher),'pending'),prepared+'\n',{mode:0o600}); }
    catch (error) { restarting=false; throw error; }
    res.on('finish', restart); res.json({ok:true});
  });
  return () => restarting;
}
