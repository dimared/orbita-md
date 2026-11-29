import {execFile} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import {createServer} from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

import chokidar from 'chokidar';
import express from 'express';
import ignore from 'ignore';

import {registerBrowserAccess} from './browser-access.mjs';
import {registerFileActions} from './file-actions.mjs';
import {gitAutomation} from './git-automation.mjs';
import {gitBranches} from './git-branches.mjs';
import {gitIdentitySettings} from './git-identity.mjs';
import {cleanGitOutput, gitJournal} from './git-journal.mjs';
import {confirmPath, showPairingCode} from './local-dialog.mjs';
import {openBrowser} from './open-browser.mjs';
import {startupSettings} from './startup.mjs';
import {systemTrash} from './system-trash.mjs';
import {registerUpdates} from './updates.mjs';

const exec = promisify(execFile);
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {version: appVersion} = JSON.parse(await fs.readFile(path.join(appRoot, 'package.json'), 'utf8'));
const legacyDataDir = path.join(appRoot, '.folio-data');
const hasLegacyData = await fs.stat(legacyDataDir).then((stat) => stat.isDirectory(), (error) => { if (error.code !== 'ENOENT') throw error; return false; });
const dataDir = path.resolve(process.env.ORBITA_MD_DATA_DIR || process.env.FOLIO_DATA_DIR || (hasLegacyData ? legacyDataDir : path.join(appRoot, '.orbita-md-data')));
const port = Number(process.env.PORT || 8080);
const dev = process.argv.includes('--dev');
const MAX_FILE = 5 * 1024 * 1024;
const TEXT = /\.(md|markdown|mdx|txt|json|ya?ml|toml|js|jsx|ts|tsx|css|scss|html|xml|csv|py|sh|cpp|h|ini|conf|log|svg)$/i;
const SKIP = new Set(['.git', '.orbita-md-data', '.folio-data', '.folio-trash', 'node_modules', '.venv', 'vendor', 'dist', 'build']);
const clients = new Map();
const watchers = new Map();
const queues = new Map();
const gitProgress = new Map();
const latestGitOperation = new Map();
const discardPreviews = new Map();
let state = {projects: [], lastProjectId: null};
await fs.mkdir(dataDir, {recursive: true});
const journal = await gitJournal(dataDir);
try { state = JSON.parse(await fs.readFile(path.join(dataDir, 'projects.json'), 'utf8')); } catch {}
state.files ||= [];
const startup = await startupSettings({appRoot, dataDir, port});

class HttpError extends Error {
  constructor(status, message, details = {}) { super(message); this.status = status; this.details = details; }
}
const fail = (status, message, details) => { throw new HttpError(status, message, details); };
const identitySettings = gitIdentitySettings({git, fail});
const branches = gitBranches({git, fail, noGitOperation});
const digest = (content) => createHash('sha256').update(content).digest('hex');
function decodeText(buffer) {
  try { return new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(buffer).replace(/\r\n/g, '\n'); }
  catch { fail(415, 'Поддерживаются текстовые файлы в UTF-8. Этот файл использует другую кодировку.'); }
}
const within = (root, target) => target === root || (!path.relative(root, target).startsWith(`..${path.sep}`) && path.relative(root, target) !== '..' && !path.isAbsolute(path.relative(root, target)));
const serial = async (key, fn) => {
  const prev = queues.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  queues.set(key, next);
  try { return await next; } finally { if (queues.get(key) === next) queues.delete(key); }
};
const automation = gitAutomation({clients, fail, git, gitStatus, noGitOperation, persist, publish, recordOperation, serial});
async function persist() {
  await serial('registry', async () => {
    const tmp = path.join(dataDir, 'projects.tmp');
    await fs.writeFile(tmp, JSON.stringify(state, null, 2), {mode: 0o600});
    await fs.rename(tmp, path.join(dataDir, 'projects.json'));
  });
}
function project(req) {
  const item = [...state.projects, ...state.files].find((p) => p.id === (req.query.project || req.body?.project));
  if (!item) fail(404, 'Проект не найден. Откройте папку заново.');
  return item;
}
async function safePath(root, input, {missing = false, rootAllowed = false} = {}) {
  if (typeof input !== 'string' || input.includes('\0') || input.includes('\\') || path.isAbsolute(input)) fail(400, 'Некорректный путь.');
  if (input.split('/').some((part) => SKIP.has(part) || part === '..')) fail(403, 'Служебные каталоги недоступны.');
  const target = path.resolve(root, input);
  if (!within(root, target) || (!rootAllowed && target === root)) fail(403, 'Путь выходит за пределы проекта.');
  let resolved;
  try { resolved = await fs.realpath(target); }
  catch (error) {
    if (error.code !== 'ENOENT' || !missing) throw error;
    let ancestor = path.dirname(target);
    while (true) {
      try {
        const realAncestor = await fs.realpath(ancestor);
        resolved = path.resolve(realAncestor, path.relative(ancestor, target));
        break;
      } catch (parentError) {
        if (parentError.code !== 'ENOENT' || ancestor === path.dirname(ancestor)) throw parentError;
        ancestor = path.dirname(ancestor);
      }
    }
  }
  if (!within(root, resolved)) fail(403, 'Ссылка ведёт за пределы проекта.');
  return resolved;
}
async function itemPath(item, input, options = {}) {
  if (item.singleFile && input !== item.singleFile) fail(403, 'Открыт только выбранный файл.');
  return safePath(item.path, input, options);
}
async function standalone(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) fail(400, 'Укажите абсолютный путь к файлу.');
  const absolute = await fs.realpath(file);
  const stat = await fs.stat(absolute);
  if (!stat.isFile() || stat.size > MAX_FILE) fail(400, 'Выберите текстовый файл размером до 5 МБ.');
  const buffer = await fs.readFile(absolute);
  if (buffer.includes(0)) fail(415, 'Бинарный файл нельзя редактировать как текст.');
  decodeText(buffer);
  let item = state.files.find((p) => path.join(p.path, p.singleFile) === absolute);
  if (!item) { item = {id: randomUUID(), path: path.dirname(absolute), singleFile: path.basename(absolute), name: path.basename(absolute)}; state.files.push(item); }
  await persist(); watch(item); return item;
}
function publish(id, event) {
  for (const res of clients.get(id) || []) res.write(`data: ${JSON.stringify(event)}\n\n`);
}
function watch(item) {
  if (watchers.has(item.id)) return;
  const watcher = chokidar.watch(item.singleFile ? path.join(item.path, item.singleFile) : item.path, {
    ignoreInitial: true, depth: 12,
    ignored: (file) => path.relative(item.path, file).split(path.sep).some((part) => SKIP.has(part)),
    awaitWriteFinish: {stabilityThreshold: 200, pollInterval: 80},
  });
  watcher.on('all', (kind, file) => publish(item.id, {kind, path: path.relative(item.path, file).split(path.sep).join('/')}));
  watcher.on('error', () => publish(item.id, {kind: 'watch-error'}));
  watchers.set(item.id, watcher);
}
async function openProject(folder) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) fail(400, 'Укажите абсолютный путь к папке.');
  const absolute = await fs.realpath(folder);
  if (!(await fs.stat(absolute)).isDirectory()) fail(400, 'Выберите папку.');
  let item = state.projects.find((p) => p.path === absolute);
  if (!item) { item = {id: randomUUID(), path: absolute, name: path.basename(absolute) || absolute}; state.projects.unshift(item); }
  item.openedAt = new Date().toISOString();
  state.lastProjectId = item.id;
  await persist();
  watch(item);
  return item;
}
async function approveManualPath(target, req, {create = false} = {}) {
  if (typeof target !== 'string' || !path.isAbsolute(target)) fail(400, 'Укажите полный путь.');
  const absolute = create ? path.join(await fs.realpath(path.dirname(target)), path.basename(target)) : await fs.realpath(target);
  if (state.projects.some((item) => within(item.path, absolute)) ||
      state.files.some((item) => path.join(item.path, item.singleFile) === absolute)) return absolute;
  const allowed = await serial('picker', () => confirmPath(absolute, req.get('Accept-Language') === 'en').catch(() => false));
  if (!allowed) fail(403, 'Доступ к пути не подтверждён.');
  return absolute;
}
async function nativePicker(kind, language) {
  const title = language === 'en'
    ? (kind === 'file' ? 'Open file in OrbitaMD' : 'Open folder in OrbitaMD')
    : (kind === 'file' ? 'Открыть файл в OrbitaMD' : 'Открыть папку в OrbitaMD');
  const options = {timeout: 120000, maxBuffer: 1024 * 1024};
  try {
    if (process.platform === 'darwin') {
      const {stdout} = await exec('osascript', ['-e', `POSIX path of (choose ${kind === 'file' ? 'file' : 'folder'} with prompt "${title}")`], options);
      return stdout.trim();
    }
    if (process.platform === 'win32') {
      let script = `Add-Type -AssemblyName System.Windows.Forms; $dialog = New-Object System.Windows.Forms.FolderBrowserDialog; $dialog.Description = "${title}"; if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; [Console]::WriteLine($dialog.SelectedPath) }`;
      if (kind === 'file') script = script.replace('FolderBrowserDialog', 'OpenFileDialog').replace('$dialog.Description', '$dialog.Title').replace('$dialog.SelectedPath', '$dialog.FileName');
      const {stdout} = await exec('powershell.exe', ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], options);
      return stdout.trim();
    }
    try {
      const {stdout} = await exec('zenity', ['--file-selection', ...(kind === 'folder' ? ['--directory'] : []), `--title=${title}`], options);
      return stdout.trim();
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const {stdout} = await exec('kdialog', [kind === 'file' ? '--getopenfilename' : '--getexistingdirectory', os.homedir(), '--title', title], options);
      return stdout.trim();
    }
  } catch (error) {
    if (/-128|cancel/i.test(error.stderr || '') || (error.code === 1 && !String(error.stderr || '').trim())) return '';
    fail(503, 'Системный диалог недоступен. Укажите путь вручную.', {fallback: true});
  }
}
async function git(item, args, options = {}) {
  const {allowExitCodes = [], progress, ...execOptions} = options;
  try {
    const running = exec('git', ['-c', 'core.quotepath=false', ...args], {
      cwd: item.path, timeout: 60000, maxBuffer: 6 * 1024 * 1024,
      env: {...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_COMMON_DIR: undefined, GIT_INDEX_FILE: undefined, GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1', GIT_PAGER: 'cat'}, ...execOptions,
    });
    if (progress) {
      running.child.stdout.on('data', (chunk) => progress(String(chunk)));
      running.child.stderr.on('data', (chunk) => progress(String(chunk)));
    }
    const {stdout, stderr} = await running;
    return {stdout, stderr, exitCode: 0};
  } catch (error) {
    if (allowExitCodes.includes(error.code)) return {stdout: String(error.stdout || ''), stderr: String(error.stderr || ''), exitCode: error.code};
    if (error.code === 'ENOENT') fail(503, 'Git не установлен или недоступен в PATH.');
    const raw = cleanGitOutput(String(error.stderr || error.stdout || error.message));
    // Progress meters can fill the entire error card before the actual reason.
    // Keep the original stream in operation.output, and show the diagnostic here.
    const diagnostic = raw.replace(/\r/g, '\n').split('\n').filter((line) => line.trim() && !/^(?:remote:\s*)?(?:Enumerating objects:|Counting objects:|Compressing objects:|Writing objects:|Receiving objects:|Resolving deltas:|Delta compression using |Total \d)/.test(line)).join('\n');
    const timeout = error.killed && error.signal === 'SIGTERM';
    const details = (diagnostic || raw).slice(-5000);
    const reason = timeout ? `Git не завершился за 60 секунд. Команда остановлена по таймауту.\n\n${details}` : details;
    fail(400, reason || 'Не удалось выполнить Git-команду.', {gitExitCode: error.code, gitSignal: error.signal || undefined, gitTimeout: !!timeout});
  }
}
async function repository(item) {
  if (item.singleFile) fail(400, 'Для Git откройте папку проекта.');
  const {stdout} = await git(item, ['rev-parse', '--show-toplevel']);
  const root = await fs.realpath(stdout.trim());
  if (root !== item.path) fail(400, `Откройте корень Git-репозитория: ${root}`);
}
async function gitStatus(item) {
  if (item.singleFile) return {available: false, files: [], branch: ''};
  // A parent repository is not silently treated as the selected project's repository.
  try { await fs.lstat(path.join(item.path, '.git')); }
  catch { return {available: false, files: [], branch: ''}; }
  await repository(item);
  const {stdout} = await git(item, ['status', '--porcelain=v1', '-z', '--branch', '--untracked-files=all']);
  const parts = stdout.split('\0');
  const header = parts.shift() || '';
  const branch = header.replace(/^## /, '').replace(/^(?:No commits yet on|Initial commit on) /, '').split('...')[0];
  const ahead = Number(header.match(/ahead (\d+)/)?.[1] || 0);
  const behind = Number(header.match(/behind (\d+)/)?.[1] || 0);
  const files = [];
  for (let i = 0; i < parts.length; i++) {
    if (!parts[i]) continue;
    const status = parts[i].slice(0, 2);
    const file = {path: parts[i].slice(3), index: status[0], worktree: status[1], conflict: /U|AA|DD/.test(status)};
    if (/[RC]/.test(status)) file.originalPath = parts[++i];
    files.push(file);
  }
  let identity, identityError;
  try { identity = await identitySettings.read(item); }
  catch (error) { identityError = error.message; }
  return {available: true, branch, ahead, behind, files, identity, identityError, automation: automation.settings(item)};
}

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  const host = req.headers.host;
  if (![ `127.0.0.1:${port}`, `localhost:${port}`, `orbita.localhost:${port}`, `orbita-md.localhost:${port}`, `folio.localhost:${port}`, `[::1]:${port}` ].includes(host)) return res.status(403).send('Invalid host');
  if (req.headers.origin && req.headers.origin !== `http://${host}`) return res.status(403).send('Invalid origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; object-src 'none'; base-uri 'none'" + (dev ? '' : "; script-src 'self'"));
  next();
});
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  if (['cross-site', 'same-site'].includes(req.get('Sec-Fetch-Site'))) return res.status(403).send('Cross-origin API request rejected');
  next();
});
app.get('/api/health', (_req, res) => res.json({app: 'orbita-md', version: appVersion, instance: process.env.ORBITA_INSTANCE}));
const openTrustedBrowser = registerBrowserAccess(app, {openBrowser, port, showCode: showPairingCode});
app.use(express.json({limit: '6mb'}));
let pendingWrites = 0;
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD'].includes(req.method)) return next();
  if (updating()) return res.status(503).json({error: 'Идёт перезапуск OrbitaMD.'});
  pendingWrites++;
  res.once('close', () => { pendingWrites--; });
  next();
});
const updating = registerUpdates({app, version: appVersion, fail, busy: () => pendingWrites > 1 || queues.size > 0, restart: () => shutdown(75)});
app.get('/api/session', (_req, res) => res.json({platform: process.platform}));
app.get('/api/settings/startup', async (_req, res) => res.json(await startup.get()));
app.put('/api/settings/startup', async (req, res) => {
  try { res.json(await serial('startup-settings', () => startup.update(req.body))); }
  catch (error) { fail(400, `Не удалось изменить настройки запуска. ${String(error.stderr || error.message).slice(0, 1500)}`); }
});
app.get('/api/projects', (_req, res) => res.json(state));
app.post('/api/projects/open', async (req, res) => {
  const selected = req.body.native ? await serial('picker', () => nativePicker('folder', req.get('Accept-Language'))) : await approveManualPath(req.body.path, req);
  if (!selected) return res.json({cancelled: true});
  res.json(await openProject(selected));
});
app.post('/api/files/open', async (req, res) => {
  const expectedHash = req.body.expectedHash;
  if (expectedHash !== undefined && (typeof expectedHash !== 'string' || !/^[a-f0-9]{64}$/.test(expectedHash))) fail(400, 'Некорректная версия файла.');
  const selected = req.body.native ? await serial('picker', () => nativePicker('file', req.get('Accept-Language'))) : await approveManualPath(req.body.path, req);
  if (!selected) return res.json({cancelled: true});
  if (expectedHash) {
    if (typeof selected !== 'string' || !path.isAbsolute(selected)) fail(400, 'Укажите полный путь к оригиналу.');
    const stat = await fs.stat(selected);
    if (!stat.isFile() || stat.size > MAX_FILE) fail(400, 'Выберите текстовый файл размером до 5 МБ.');
    if (digest(await fs.readFile(selected)) !== expectedHash) fail(409, 'Выбран другой файл или оригинал уже изменился. Перетащите актуальную версию заново.');
  }
  res.json(await standalone(selected));
});
app.post('/api/files/save-as', async (req, res) => {
  const {path: target, content} = req.body;
  if (typeof target !== 'string' || !path.isAbsolute(target) || typeof content !== 'string') fail(400, 'Укажите полный путь к новому файлу.');
  if (Buffer.byteLength(content) > MAX_FILE) fail(413, 'Файл больше 5 МБ.');
  const approved = await approveManualPath(target, req, {create: true});
  await fs.writeFile(approved, content, {flag: 'wx'});
  res.json(await standalone(approved));
});
app.post('/api/files/trash', async (req, res) => {
  const item = project(req);
  const result = await serial(item.id, async () => {
    const file = await itemPath(item, req.body.path);
    if ((await fs.lstat(path.join(item.path, req.body.path))).isSymbolicLink()) fail(400, 'Удаление символических ссылок через OrbitaMD не поддерживается.');
    const stat = await fs.stat(file);
    if (!stat.isFile()) fail(400, 'Выберите файл.');
    if (stat.size > MAX_FILE) fail(413, 'Удаление через OrbitaMD доступно для файлов до 5 МБ.');
    if (digest(await fs.readFile(file)) !== req.body.version) fail(409, 'Файл изменился. Обновите его перед удалением.');
    await systemTrash(file, {exec, fail});
    return {ok: true};
  });
  publish(item.id, {kind: 'unlink', path: req.body.path}); res.json(result);
});
app.post('/api/projects/demo', async (_req, res) => {
  const source = path.join(appRoot, 'example-vault');
  const demo = process.env.ORBITA_LAUNCHER ? path.join(dataDir, 'example-vault') : source;
  if (demo !== source) await fs.cp(source, demo, {recursive: true, force: false});
  res.json(await openProject(demo));
});
app.post('/api/projects/activate', async (req, res) => {
  const item = project(req);
  await fs.access(item.path);
  state.lastProjectId = item.id;
  item.openedAt = new Date().toISOString();
  await persist(); watch(item); res.json(item);
});
app.get('/api/browse', async (req, res) => {
  const folder = await fs.realpath(typeof req.query.path === 'string' && req.query.path ? req.query.path : os.homedir());
  const entries = await fs.readdir(folder, {withFileTypes: true});
  res.json({path: folder, parent: path.dirname(folder), entries: entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => ({name: e.name, path: path.join(folder, e.name)})).sort((a, b) => a.name.localeCompare(b.name))});
});
app.get('/api/tree', async (req, res) => {
  const item = project(req);
  if (item.singleFile) return res.json([{name: item.singleFile, path: item.singleFile, directory: false, text: true}]);
  const relative = String(req.query.path || '');
  const folder = await itemPath(item, relative, {rootAllowed: true});
  const entries = await fs.readdir(folder, {withFileTypes: true});
  const files = [];
  for (const e of entries) {
    if (SKIP.has(e.name) || (req.query.hidden !== 'true' && e.name.startsWith('.'))) continue;
    // Directory symlinks are excluded; files are checked again at read/write time.
    if (!e.isFile() && !e.isDirectory()) continue;
    files.push({name: e.name, path: relative ? `${relative}/${e.name}` : e.name, directory: e.isDirectory(), text: TEXT.test(e.name) || !e.name.includes('.')});
  }
  files.sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name, 'ru', {numeric: true}));
  res.json(files);
});
app.get('/api/file/version', async (req, res) => {
  const file = await itemPath(project(req), String(req.query.path || ''));
  const stat = await fs.stat(file);
  if (!stat.isFile()) fail(400, 'Выберите файл.');
  if (stat.size > MAX_FILE) fail(413, 'Удаление через OrbitaMD доступно для файлов до 5 МБ.');
  res.json({version: digest(await fs.readFile(file))});
});
app.get('/api/file', async (req, res) => {
  const file = await itemPath(project(req), String(req.query.path || ''));
  const stat = await fs.stat(file);
  if (!stat.isFile()) fail(400, 'Это не файл.');
  if (stat.size > MAX_FILE) fail(413, 'Файл больше 5 МБ. Откройте его во внешнем редакторе.');
  const buffer = await fs.readFile(file);
  if (buffer.includes(0)) fail(415, 'Бинарный файл нельзя открыть как текст.');
  res.json({content: decodeText(buffer), version: digest(buffer)});
});
app.put('/api/file', async (req, res) => {
  const item = project(req);
  const result = await serial(item.id, async () => {
    const file = await itemPath(item, req.body.path);
    if (typeof req.body.content !== 'string' || Buffer.byteLength(req.body.content) > MAX_FILE) fail(413, 'Файл больше 5 МБ.');
    const current = await fs.readFile(file);
    if (digest(current) !== req.body.version) fail(409, 'Файл изменён в другой вкладке или программе. Ваш текст сохранён в редакторе.');
    const currentText = current.toString('utf8');
    const content = Buffer.from(currentText.includes('\r\n') ? req.body.content.replace(/\r?\n/g, '\r\n') : req.body.content);
    if (content.length > MAX_FILE) fail(413, 'Файл больше 5 МБ.');
    const mode = (await fs.stat(file)).mode;
    const tmp = path.join(path.dirname(file), `.orbita-md-${randomUUID()}.tmp`);
    try {
      await fs.writeFile(tmp, content, {mode, flag: 'wx'});
      // Recheck after writing the temporary file before replacing the original.
      if (digest(await fs.readFile(file)) !== req.body.version) fail(409, 'Файл изменился во время сохранения.');
      await fs.rename(tmp, file);
    } finally { await fs.unlink(tmp).catch(() => {}); }
    return {version: digest(content)};
  });
  publish(item.id, {kind: 'change', path: req.body.path});
  res.json(result);
});
app.post('/api/files', async (req, res) => {
  const item = project(req);
  await serial(item.id, async () => {
    const file = await itemPath(item, req.body.path, {missing: true});
    if (req.body.directory) await fs.mkdir(file);
    else {
      const content = typeof req.body.content === 'string' ? req.body.content : '';
      if (Buffer.byteLength(content) > MAX_FILE) fail(413, 'Файл больше 5 МБ.');
      await fs.writeFile(file, content, {flag: 'wx'});
    }
  });
  res.json({ok: true});
});
registerFileActions({app, exec, fail, itemPath, maxFile: MAX_FILE, persist, project, publish, rawAttachment: express.raw({type: 'application/octet-stream', limit: '5mb'}), safePath, serial, within});
app.get('/api/assets', async (req, res) => {
  const item = project(req);
  const relative = String(req.query.path || '');
  const file = item.singleFile && item.attachments?.includes(relative) ? await safePath(item.path, relative) : await itemPath(item, relative);
  if (!/\.(png|jpg|jpeg|gif|webp|avif|ico)$/i.test(file)) fail(415, 'Неподдерживаемый формат изображения.');
  res.sendFile(file);
});
app.get('/api/events', (req, res) => {
  const item = project(req); watch(item);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  res.write(': connected\n\n');
  if (!clients.has(item.id)) clients.set(item.id, new Set());
  const group = clients.get(item.id);
  group.add(res);
  if (group.size === 1) automation.schedule(item);
  const timer = setInterval(() => res.write(': keepalive\n\n'), 20000);
  req.on('close', () => { clearInterval(timer); group.delete(res); if (!group.size) automation.schedule(item); });
});
app.get('/api/search', async (req, res) => {
  const item = project(req);
  if (item.singleFile) fail(400, 'Для поиска по папке откройте проект. В отдельном файле используйте поиск редактора.');
  const query = String(req.query.q || '').slice(0, 500);
  if (!query.trim()) return res.json({results: [], truncated: false});
  let cancelled = false;
  res.on('close', () => { cancelled = true; });
  const needle = req.query.case === 'true' ? query : query.toLocaleLowerCase();
  const results = [];
  let count = 0, bytes = 0, truncated = false;
  const deadline = Date.now() + 7000;
  async function walk(folder, relative, parentRules, depth = 0) {
    if (cancelled || truncated) return;
    if (depth > 20) { truncated = true; return; }
    const rules = [...parentRules];
    try { rules.push({base: relative, matcher: ignore().add(await fs.readFile(path.join(folder, '.gitignore'), 'utf8'))}); } catch {}
    const entries = await fs.readdir(folder, {withFileTypes: true});
    for (const e of entries) {
      if (cancelled || truncated) return;
      if (count > 12000 || bytes > 100 * 1024 * 1024 || Date.now() > deadline) { truncated = true; return; }
      if (SKIP.has(e.name) || e.name.startsWith('.')) continue;
      const rel = relative ? `${relative}/${e.name}` : e.name;
      if (rules.some(({base, matcher}) => matcher.ignores((base ? rel.slice(base.length + 1) : rel) + (e.isDirectory() ? '/' : '')))) continue;
      const absolute = path.join(folder, e.name);
      if (e.isDirectory()) { await walk(absolute, rel, rules, depth + 1); continue; }
      if (!e.isFile() || !(TEXT.test(e.name) || !e.name.includes('.'))) continue;
      count++;
      try {
        const stat = await fs.stat(absolute);
        if (stat.size > MAX_FILE) continue;
        bytes += stat.size;
        const content = await fs.readFile(absolute, 'utf8');
        if (content.includes('\0')) continue;
        const lines = content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const haystack = req.query.case === 'true' ? lines[i] : lines[i].toLocaleLowerCase();
          const column = haystack.indexOf(needle);
          if (column >= 0) {
            const start = Math.max(0, column - 70);
            results.push({path: rel, line: i + 1, column, text: lines[i].slice(start, start + Math.max(240, query.length + 80)), offset: start});
            if (results.length >= 250) { truncated = true; return; }
          }
        }
      } catch {}
    }
  }
  await walk(item.path, '', []);
  if (!cancelled) res.json({results, truncated, filesScanned: count});
});
app.get('/api/git', async (req, res) => res.json(await serial(project(req).id, () => gitStatus(project(req)))));
app.post('/api/git/automation', async (req, res) => {
  const item = project(req);
  res.json(await serial(item.id, async () => {
    await repository(item);
    return automation.update(item, req.body);
  }));
});
app.get('/api/git/branches', async (req, res) => {
  const item = project(req);
  res.json(await serial(item.id, async () => { await repository(item); return branches.list(item); }));
});
app.post('/api/git/identity', async (req, res) => {
  const item = project(req);
  const identity = await serial(item.id, async () => { await repository(item); return identitySettings.save(item, req.body); });
  publish(item.id, {kind: 'git'}); res.json(identity);
});
app.get('/api/git/diff', async (req, res) => {
  const item = project(req);
  await repository(item);
  await itemPath(item, String(req.query.path || ''), {missing: true});
  const args = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', ...(req.query.staged === 'true' ? ['--cached'] : []), '--', String(req.query.path)];
  const result = await serial(item.id, () => git(item, args));
  res.json({diff: result.stdout});
});
app.get('/api/git/progress', (req, res) => {
  const item = project(req), id = req.query.operation;
  res.json(typeof id === 'string' ? gitProgress.get(`${item.id}:${id}`) || journal.find(item.id, id) : latestGitOperation.get(item.id) || journal.latest(item.id));
});
app.get('/api/git/operations', (req, res) => res.json(journal.list(project(req).id)));
async function noGitOperation(item) {
  const {stdout} = await git(item, ['rev-parse', '--absolute-git-dir']);
  for (const marker of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer']) {
    if (await fs.access(path.join(stdout.trim(), marker)).then(() => true, () => false)) fail(400, 'Сначала завершите merge, rebase или cherry-pick.');
  }
}
async function discardSnapshot(item, paths) {
  const head = await git(item, ['rev-parse', '--verify', 'HEAD']).then((r) => r.stdout.trim(), () => '');
  const index = (await git(item, ['ls-files', '--stage', '-z', '--', ...paths])).stdout;
  const files = [];
  for (const relative of paths) {
    const file = await itemPath(item, relative, {missing: true});
    const stat = await fs.lstat(path.join(item.path, relative)).catch((error) => { if (error.code === 'ENOENT') return null; throw error; });
    if (stat && (!stat.isFile() || stat.size > MAX_FILE)) fail(400, 'Откат поддерживает обычные файлы до 5 МБ.');
    const buffer = await fs.readFile(file).catch((error) => { if (error.code === 'ENOENT') return null; throw error; });
    files.push([relative, buffer ? digest(buffer) : null]);
  }
  return {head, fingerprint: digest(JSON.stringify({head, index, files}))};
}
app.post('/api/git/discard-preview', async (req, res) => {
  const item = project(req);
  const result = await serial(item.id, async () => {
    await repository(item); await noGitOperation(item);
    const status = await gitStatus(item);
    const selected = status.files.find((f) => f.path === req.body.path);
    if (!selected) fail(409, 'Список изменений обновился.');
    if (selected.conflict) fail(400, 'Сначала разрешите конфликт Git.');
    const paths = [...new Set([selected.path, ...(selected.originalPath && /R/.test(selected.index + selected.worktree) ? [selected.originalPath] : [])])];
    const snapshot = await discardSnapshot(item, paths);
    const id = randomUUID();
    for (const [key, value] of discardPreviews) if (Date.now() - value.date > 600000) discardPreviews.delete(key);
    discardPreviews.set(id, {project: item.id, paths, ...snapshot, date: Date.now()});
    const diff = await git(item, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', ...(snapshot.head ? ['HEAD'] : ['--cached']), '--', ...paths]);
    return {id, paths, diff: diff.stdout.slice(0, 300000), untracked: selected.index === '?'};
  });
  res.json(result);
});
async function recordOperation(item, action, requestedId, execute) {
  const operation = {id: typeof requestedId === 'string' ? requestedId.slice(0, 100) : randomUUID(), action: String(action || '').slice(0, 40), phase: 'В очереди', started: Date.now(), phaseStarted: Date.now(), steps: [], output: '', done: false};
  const report = (phase) => {
    latestGitOperation.set(item.id, operation);
    const now = Date.now();
    if (phase !== operation.phase) operation.steps.push({phase: operation.phase, duration: now - operation.phaseStarted});
    operation.phase = phase; operation.phaseStarted = now; gitProgress.set(`${item.id}:${operation.id}`, operation);
    publish(item.id, {kind: 'git-progress', ...operation});
  };
  const output = (chunk) => {
    operation.output = cleanGitOutput(operation.output + chunk).slice(-16000);
    publish(item.id, {kind: 'git-progress', ...operation});
  };
  let result, failure;
  try {
    result = await execute(report, output);
    if (!result) return null;
    operation.done = true; operation.finished = Date.now(); operation.exitCode = 0; report('Готово');
    if (!operation.output) output(result.stdout + result.stderr);
  } catch (error) {
    failure = error;
    operation.done = true; operation.finished = Date.now(); operation.error = cleanGitOutput(error.message);
    operation.exitCode = error.details?.gitExitCode; operation.signal = error.details?.gitSignal; operation.timeout = error.details?.gitTimeout;
    report('Ошибка');
  }
  try { await journal.save(item.id, operation); }
  catch (error) { operation.logError = 'Не удалось записать журнал Git на диск.'; console.error('[OrbitaMD Git]', operation.logError, error.message); }
  const summary = `[OrbitaMD Git] ${new Date(operation.finished).toISOString()} ${operation.action} · ${item.name} · ${operation.phase} · ${((operation.finished - operation.started) / 1000).toFixed(1)} с`;
  if (failure) console.error(`${summary}\n${operation.error}`); else console.info(summary);
  if (gitProgress.size > 100) for (const [id, value] of gitProgress) {
    if (value.done && id !== `${item.id}:${operation.id}`) gitProgress.delete(id);
    if (gitProgress.size <= 100) break;
  }
  // A failed push may still leave a new local commit; refresh every open tab.
  publish(item.id, {kind: !failure && (operation.action.startsWith('branch-') || operation.action === 'auto-pull') ? 'branch-change' : 'git'});
  if (failure) throw failure;
  return {output: cleanGitOutput(result.stdout + result.stderr).slice(-16000)};
}
app.post('/api/git/action', async (req, res) => {
  const item = project(req);
  res.json(await recordOperation(item, req.body.action, req.body.operation, (report, output) => {
    report('В очереди');
    return serial(item.id, async () => {
      report('Проверяем репозиторий');
      if (req.body.action === 'init') {
        if (item.singleFile) fail(400, 'Для создания Git откройте папку проекта.');
        const exists = await fs.lstat(path.join(item.path, '.git')).then(() => true, (error) => { if (error.code === 'ENOENT') return false; throw error; });
        if (exists) { await repository(item); return {stdout: 'Git-репозиторий уже существует.', stderr: ''}; }
        report('Создаём Git-репозиторий');
        return git(item, ['init'], {progress: output});
      }
      await repository(item);
      const {action, message} = req.body;
      const paths = req.body.paths;
      if (['stage', 'unstage'].includes(action)) {
        if (!Array.isArray(paths) || !paths.length || paths.length > 1000) fail(400, 'Выберите файлы.');
        for (const file of paths) await itemPath(item, file, {missing: true});
      }
      switch (action) {
        case 'branch-switch':
        case 'branch-create':
          report(action === 'branch-create' ? 'Создаём и открываем ветку' : 'Переключаем ветку');
          return branches.change(item, req.body, output);
        case 'stage': return git(item, ['add', '--', ...paths]);
        case 'unstage': {
          let hasHead = false;
          try { await git(item, ['rev-parse', '--verify', 'HEAD']); hasHead = true; } catch {}
          return git(item, hasHead ? ['reset', '-q', 'HEAD', '--', ...paths] : ['rm', '--cached', '--ignore-unmatch', '--', ...paths]);
        }
        case 'discard': {
          const preview = discardPreviews.get(req.body.preview);
          if (!preview || preview.project !== item.id || Date.now() - preview.date > 600000) fail(409, 'Обновите предпросмотр отката.');
          await noGitOperation(item);
          const snapshot = await discardSnapshot(item, preview.paths);
          if (snapshot.fingerprint !== preview.fingerprint) fail(409, 'Файлы или stage изменились. Обновите предпросмотр.');
          report('Отменяем изменения');
          const tracked = snapshot.head ? (await git(item, ['ls-tree', '-z', '--name-only', snapshot.head, '--', ...preview.paths])).stdout.split('\0').filter(Boolean) : [];
          const added = preview.paths.filter((relative) => !tracked.includes(relative));
          if (tracked.length) await git(item, ['restore', '--source=HEAD', '--staged', '--worktree', '--', ...tracked]);
          if (added.length) {
            await git(item, ['rm', '--cached', '-f', '--ignore-unmatch', '--', ...added]);
            for (const relative of added) await fs.unlink(await itemPath(item, relative, {missing: true})).catch((error) => { if (error.code !== 'ENOENT') throw error; });
          }
          discardPreviews.delete(req.body.preview);
          return {stdout: 'Изменения отменены.', stderr: ''};
        }
        case 'commit':
          if (typeof message !== 'string' || !message.trim() || message.length > 10000) fail(400, 'Введите сообщение коммита.');
          report('Создаём коммит');
          return git(item, ['commit', '-m', message], {progress: output});
        case 'fast-commit': {
          if (message != null && (typeof message !== 'string' || message.length > 10000)) fail(400, 'Слишком длинное сообщение коммита.');
          const status = await gitStatus(item);
          if (status.files.some((file) => file.conflict)) fail(400, 'Сначала разрешите конфликты Git.');
          await noGitOperation(item);
          const transcript = [];
          let created = false;
          try {
            report('Добавляем изменения в stage');
            await git(item, ['add', '--all'], {progress: output});
            const staged = await git(item, ['diff', '--cached', '--name-only', '-z']);
            if (staged.stdout) {
              const automaticMessage = `Update files · ${new Date().toISOString()}`;
              report('Создаём коммит · hooks и подпись');
              const committed = await git(item, ['commit', '-m', message?.trim() || automaticMessage], {progress: output});
              created = true;
              transcript.push(committed.stdout, committed.stderr);
            } else transcript.push('Новых изменений для коммита нет. Отправляем существующие коммиты.\n');
            report('Отправляем изменения · push');
            const pushed = await git(item, ['push', '--progress'], {progress: output});
            transcript.push(pushed.stdout, pushed.stderr);
            return {stdout: transcript.join(''), stderr: ''};
          } catch (error) {
            const state = created ? 'Коммит создан локально, но push не выполнен. Повторный Fast commit попробует отправить его снова.' : 'Fast commit не завершён. Уже добавленные в stage изменения сохранены.';
            fail(error.status || 400, `${state}\n\n${error.message}`, error.details);
          }
        }
        case 'pull': report('Получаем изменения'); return git(item, ['pull', '--ff-only', '--progress'], {progress: output});
        case 'push': report('Отправляем изменения · push'); return git(item, ['push', '--progress'], {progress: output});
        default: fail(400, 'Неизвестная Git-команда.');
      }
    });
  }));
});
app.use('/api', (_req, res) => res.status(404).json({error: 'Неизвестный API-маршрут.'}));
app.use((error, _req, res, _next) => {
  if (res.headersSent) return res.end();
  const code = error.status || ({ENOENT: 404, EACCES: 403, EPERM: 403, EEXIST: 409}[error.code]) || 500;
  const message = error.status ? error.message : ({ENOENT: 'Файл или папка больше не существуют.', EACCES: 'Нет доступа к файлу или папке.', EPERM: 'Операционная система не разрешила доступ.', EEXIST: 'Файл или папка уже существуют.'}[error.code] || 'Не удалось выполнить действие.');
  res.status(code).json({error: message, ...error.details});
});
const server = createServer(app);
let vite;
if (dev) {
  const {createServer: createViteServer} = await import('vite');
  vite = await createViteServer({
    root: appRoot, appType: 'spa',
    server: {
      middlewareMode: true, hmr: {server},
      fs: {
        allow: ['src', 'public', 'node_modules', 'index.html'].map((name) => path.join(appRoot, name)),
        deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.orbita-md-data/**', '**/.folio-data/**', dataDir.replaceAll('\\', '/') + '/**'],
      },
    },
  });
  app.use(vite.middlewares);
} else {
  try { await fs.access(path.join(appRoot, 'dist', 'index.html')); }
  catch { console.error('Сначала выполните pnpm build, либо используйте pnpm dev.'); process.exit(1); }
  app.use(express.static(path.join(appRoot, 'dist')));
  app.get('/{*path}', (_req, res) => res.sendFile(path.join(appRoot, 'dist', 'index.html')));
}
server.on('error', (error) => { console.error(error.code === 'EADDRINUSE' ? `Порт ${port} занят. Задайте другой через PORT.` : error.message); process.exit(1); });
server.listen(port, '127.0.0.1', () => {
  const url = `http://orbita.localhost:${port}`;
  const systemName = {darwin: 'macOS', linux: 'Linux', win32: 'Windows'}[process.platform] || process.platform;
  console.log(`\n  OrbitaMD → ${url}\n  ${dev ? 'Режим разработки' : 'Готовая сборка'} · ${systemName}\n`);
  if (!process.argv.includes('--no-open') && (process.argv.includes('--open') || (startup.shouldOpen() && (process.argv.includes('--launcher') || process.argv.includes('--autostart'))))) {
    void openTrustedBrowser(new URL(url).host).catch(() => console.error('Откройте адрес OrbitaMD в браузере.'));
  }
});
async function shutdown(exitCode = 0) {
  for (const group of clients.values()) for (const client of group) client.end();
  await Promise.all([...watchers.values()].map((w) => w.close()));
  await vite?.close();
  server.close(() => process.exit(exitCode));
  setTimeout(() => process.exit(exitCode), 2000).unref();
}
process.on('SIGINT', () => shutdown());
process.on('SIGTERM', () => shutdown());
