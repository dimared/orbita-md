import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const settingsPattern = '^(user|author|committer)\\.(name|email)$';
const resetKeys = ['user.name', 'user.email', 'author.name', 'author.email'];

export function gitIdentitySettings({git, fail}) {
  async function read(item) {
    const result = await git(item, ['config', '--null', '--show-scope', '--show-origin', '--get-regexp', settingsPattern], {allowExitCodes: [1]});
    const tokens = result.stdout.split('\0');
    const settings = new Map();
    for (let i = 0; i + 2 < tokens.length; i += 3) {
      const separator = tokens[i + 2].indexOf('\n');
      if (separator >= 0) settings.set(tokens[i + 2].slice(0, separator), {scope: tokens[i], origin: tokens[i + 1], value: tokens[i + 2].slice(separator + 1)});
    }
    const [authorResult, committerResult, configResult, directoryResult, commonResult] = await Promise.all([
      git(item, ['var', 'GIT_AUTHOR_IDENT'], {allowExitCodes: [1, 128]}),
      git(item, ['var', 'GIT_COMMITTER_IDENT'], {allowExitCodes: [1, 128]}),
      git(item, ['rev-parse', '--git-path', 'config']),
      git(item, ['rev-parse', '--absolute-git-dir']),
      git(item, ['rev-parse', '--git-common-dir']),
    ]);
    const parse = (value) => value.match(/^(.*?) <([^>]*)> -?\d+ [+-]\d{4}\s*$/);
    const author = parse(authorResult.stdout), committer = parse(committerResult.stdout);
    const configFile = path.resolve(item.path, configResult.stdout.trim());
    const common = await fs.realpath(path.resolve(item.path, commonResult.stdout.trim()));
    const directory = await fs.realpath(directoryResult.stdout.trim());
    const configStat = await fs.lstat(configFile);
    const ownResult = await git(item, ['config', '--file', configFile, '--no-includes', '--null', '--get-regexp', '^(user|author)\\.(name|email)$'], {allowExitCodes: [1]});
    const ownKeys = ownResult.stdout.split('\0').filter(Boolean).map((entry) => entry.slice(0, entry.indexOf('\n')));
    const field = (kind, resolved) => {
      const key = settings.has(`author.${kind}`) ? `author.${kind}` : `user.${kind}`;
      const setting = settings.get(key);
      const envKey = kind === 'name' ? 'GIT_AUTHOR_NAME' : 'GIT_AUTHOR_EMAIL';
      const environment = process.env[envKey] !== undefined || (kind === 'email' && !setting && process.env.EMAIL !== undefined);
      const environmentKey = process.env[envKey] !== undefined ? envKey : 'EMAIL';
      const fallback = environment ? process.env[environmentKey] ?? '' : setting?.value ?? '';
      return {value: resolved ?? fallback, scope: environment ? 'environment' : setting?.scope || (resolved ? 'auto' : 'none'), origin: environment ? environmentKey : setting?.origin, key};
    };
    const name = field('name', author?.[1]), email = field('email', author?.[2]);
    let reason = '';
    if (common !== directory) reason = 'Это связанное рабочее дерево. Автор показан с учётом его настроек; изменение общего конфига затронуло бы другие рабочие деревья.';
    if (!configStat.isFile() || configStat.isSymbolicLink()) reason = 'Конфиг проекта не является обычным файлом. Измените его через Git.';
    for (const value of [name, email]) {
      if (['environment', 'command'].includes(value.scope)) reason = 'Автор переопределён в окружении или параметрах запуска Git. Настройки проекта не смогут переопределить это значение.';
      if (['local', 'worktree'].includes(value.scope) && value.origin?.startsWith('file:') && path.resolve(item.path, value.origin.slice(5)) !== configFile) reason = 'Автор задан в подключённом конфиге проекта. Источник указан у значения; измените его через Git.';
    }
    const committerIdentity = committer ? {name: committer[1], email: committer[2]} : undefined;
    return {
      name, email, committer: committerIdentity,
      ready: !!author && !!committer,
      error: !author || !committer ? 'Git пока не может определить автора или коммиттера. Задайте имя и email.' : undefined,
      editable: !reason, reason: reason || undefined,
      hasOverrides: ownKeys.some((key) => resetKeys.includes(key)),
      configFile,
    };
  }

  async function save(item, input) {
    const identity = await read(item);
    if (!identity.editable) fail(400, identity.reason);
    const reset = input.reset === true;
    let name = '', email = '';
    if (!reset) {
      if (typeof input.name !== 'string' || typeof input.email !== 'string') fail(400, 'Укажите имя и email автора.');
      name = input.name.trim(); email = input.email.trim();
      if (!name || name.length > 200 || /[\x00-\x1f\x7f<>]/.test(name)) fail(400, 'Введите имя до 200 символов без переводов строк и угловых скобок.');
      if (email.length > 320 || !/^[^\s<>@\x00-\x1f\x7f]+@[^\s<>@\x00-\x1f\x7f]+$/.test(email)) fail(400, 'Введите корректный email автора.');
    }
    const file = identity.configFile, lockPath = `${file}.lock`, temporary = `${file}.orbita-md-${randomUUID()}`;
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink()) fail(400, 'Конфиг проекта должен быть обычным файлом.');
    let lock;
    try { lock = await fs.open(lockPath, 'wx', stat.mode & 0o777); }
    catch (error) { if (error.code === 'EEXIST') fail(409, 'Конфиг Git занят другой операцией. Повторите сохранение позже.'); throw error; }
    let installed = false;
    try {
      await fs.writeFile(temporary, await fs.readFile(file), {mode: 0o600, flag: 'wx'});
      if (reset) {
        for (const key of resetKeys) await git(item, ['config', '--file', temporary, '--unset-all', key], {allowExitCodes: [5]});
      } else {
        await git(item, ['config', '--file', temporary, '--replace-all', identity.name.key, name]);
        await git(item, ['config', '--file', temporary, '--replace-all', identity.email.key, email]);
      }
      await lock.writeFile(await fs.readFile(temporary)); await lock.close();
      await fs.rename(lockPath, file); installed = true;
    } finally {
      await lock.close().catch(() => {});
      if (!installed) await fs.unlink(lockPath).catch(() => {});
      await fs.unlink(temporary).catch(() => {});
    }
    return read(item);
  }
  return {read, save};
}
