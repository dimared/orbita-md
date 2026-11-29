import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

export function registerFileActions({app, exec, fail, itemPath, maxFile, persist, project, publish, rawAttachment, safePath, serial, within}) {
  const move = async (req, res) => {
    const item = project(req);
    if (item.singleFile) fail(400, 'Для перемещения откройте папку проекта.');
    const result = await serial(item.id, async () => {
      const from = await itemPath(item, req.body.from);
      const to = await itemPath(item, req.body.to, {missing: true});
      const stat = await fs.lstat(path.resolve(item.path, req.body.from));
      if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) fail(400, 'Выберите обычный файл или папку.');
      if (from === to) {
        if (req.body.from === req.body.to) return {from: req.body.from, to: req.body.to, directory: stat.isDirectory()};
        if (!['darwin', 'win32'].includes(process.platform) || req.body.from.toLowerCase() !== req.body.to.toLowerCase()) fail(409, 'Это имя уже занято.');
        // A case-only rename can resolve to the same existing file on macOS/Windows.
        await fs.rename(from, path.resolve(item.path, req.body.to));
      } else {
        if (stat.isDirectory() && within(from, to)) fail(400, 'Нельзя переместить папку внутрь неё самой.');
        try { await fs.lstat(to); fail(409, 'Такое имя уже занято. Выберите другое имя или папку.'); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        if (!(await fs.stat(path.dirname(to))).isDirectory()) fail(400, 'Папка назначения не существует.');
        await fs.rename(from, to);
      }
      return {from: req.body.from, to: req.body.to, directory: stat.isDirectory()};
    });
    publish(item.id, {kind: 'move', ...result}); res.json(result);
  };
  app.post('/api/rename', move);
  app.post('/api/files/move', move);
  app.post('/api/reveal', async (req, res) => {
    const item = project(req);
    const target = req.body.path === '' && !item.singleFile ? await safePath(item.path, '', {rootAllowed: true}) : await itemPath(item, req.body.path);
    try {
      if (process.platform === 'darwin') await exec('open', ['-R', target], {timeout: 10000});
      else if (process.platform === 'win32') {
        try { await exec('explorer.exe', [`/select,${target}`], {timeout: 10000}); }
        catch (error) { if (error.code !== 1) throw error; }
      } else {
        try {
          await exec('gdbus', ['call', '--session', '--dest', 'org.freedesktop.FileManager1', '--object-path', '/org/freedesktop/FileManager1', '--method', 'org.freedesktop.FileManager1.ShowItems', JSON.stringify([pathToFileURL(target).href]), ''], {timeout: 10000});
        } catch {
          const folder = (await fs.stat(target)).isDirectory() ? target : path.dirname(target);
          await exec('xdg-open', [folder], {timeout: 10000});
        }
      }
      res.json({ok: true});
    } catch { fail(503, 'Не удалось открыть системный проводник. Проверьте, что сервер запущен в графической сессии.'); }
  });
  app.post('/api/attachments', rawAttachment, async (req, res) => {
    const item = project(req);
    const note = String(req.query.note || '');
    const name = String(req.query.name || '');
    if (!Buffer.isBuffer(req.body) || !req.body.length || req.body.length > maxFile) fail(413, 'Выберите изображение размером до 5 МБ.');
    if (!name || /[/\\\x00-\x1f]/.test(name) || !/\.(png|jpe?g|gif|webp|avif|ico)$/i.test(name)) fail(415, 'Поддерживаются PNG, JPEG, GIF, WebP, AVIF и ICO.');
    const result = await serial(item.id, async () => {
      const noteFile = await itemPath(item, note);
      if (!(await fs.stat(noteFile)).isFile()) fail(400, 'Сначала сохраните заметку.');
      const folder = path.posix.dirname(note);
      const ext = path.posix.extname(name);
      const stem = name.slice(0, -ext.length);
      for (let number = 1; number <= 1000; number++) {
        const filename = number === 1 ? name : `${stem} (${number})${ext}`;
        const relative = folder === '.' ? filename : `${folder}/${filename}`;
        const target = await safePath(item.path, relative, {missing: true});
        try {
          await fs.writeFile(target, req.body, {flag: 'wx'});
          if (item.singleFile) { item.attachments ||= []; item.attachments.push(relative); await persist(); }
          return {path: relative, name: filename};
        } catch (error) { if (error.code !== 'EEXIST') throw error; }
      }
      fail(409, 'Слишком много изображений с таким именем. Выберите другое имя.');
    });
    publish(item.id, {kind: 'change', path: result.path}); res.json(result);
  });
}
