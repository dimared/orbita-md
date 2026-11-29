const interval = 5 * 60_000;
const defaults = Object.freeze({scope: 'off', push: false, pull: false});

export function gitAutomation({clients, fail, git, gitStatus, noGitOperation, persist, publish, recordOperation, serial}) {
  const timers = new Map();
  const settings = (item) => ({...defaults, ...item.gitAutomation});

  async function upstream(item, ref) {
    const target = await git(item, ['for-each-ref', '--format=%(refname)%00%(upstream:remotename)%00%(upstream:remoteref)', ref]);
    const row = target.stdout.trimEnd().split('\n').map((line) => line.split('\0')).find(([name]) => name === ref);
    if (!row?.[1] || row[1] === '.' || !row[2]?.startsWith('refs/heads/')) fail(400, 'Настройте удалённую upstream-ветку для текущей ветки.');
    return {remote: row[1], remoteRef: row[2]};
  }

  async function pull(item) {
    if (!clients.get(item.id)?.size) return null;
    const status = await gitStatus(item);
    if (!status.available || status.files.length) return null;
    await noGitOperation(item);
    const branch = await git(item, ['symbolic-ref', '--quiet', 'HEAD'], {allowExitCodes: [1]});
    if (branch.exitCode) fail(409, 'Для автопулла переключитесь на ветку.');
    const {remote, remoteRef} = await upstream(item, branch.stdout.trim());
    const before = await git(item, ['rev-parse', '--verify', 'HEAD']);
    const result = await git(item, ['pull', '--ff-only', '--no-rebase', '--no-squash', '--no-autostash', '--no-recurse-submodules', '--', remote, remoteRef]);
    const after = await git(item, ['rev-parse', '--verify', 'HEAD']);
    return before.stdout === after.stdout ? null : result;
  }

  async function commit(item, report, output) {
    const {scope, push} = settings(item);
    if (!['staged', 'all'].includes(scope) || !clients.get(item.id)?.size) return null;
    const status = await gitStatus(item);
    if (!status.available) return null;
    const eligible = scope === 'all' ? status.files : status.files.filter((file) => ![' ', '?', '!'].includes(file.index));
    if (!eligible.length) return null;

    report('Проверяем репозиторий');
    if (status.files.some((file) => file.conflict)) fail(409, 'Сначала разрешите конфликты Git.');
    await noGitOperation(item);
    const branch = await git(item, ['symbolic-ref', '--quiet', 'HEAD'], {allowExitCodes: [1]});
    if (branch.exitCode) fail(409, 'Для автокоммита переключитесь на ветку.');
    if (!status.identity?.ready) fail(400, status.identity?.error || status.identityError || 'Укажите автора коммитов.');

    if (scope === 'all') {
      report('Добавляем все изменения в stage');
      await git(item, ['add', '--all'], {progress: output});
    }
    const diff = await git(item, ['diff', '--cached', '--quiet', '--exit-code'], {allowExitCodes: [1]});
    if (!diff.exitCode) return {stdout: 'В stage нет изменений.', stderr: ''};
    report('Создаём автокоммит');
    const committed = await git(item, ['commit', '-m', `Update files · ${new Date().toISOString()}`], {progress: output});
    if (!push) return committed;

    report('Отправляем коммиты ветки');
    try {
      const ref = branch.stdout.trim();
      const {remote, remoteRef} = await upstream(item, ref);
      return await git(item, ['push', '--progress', '--no-follow-tags', '--recurse-submodules=no', '--', remote, `${ref}:${remoteRef}`], {progress: output});
    } catch (error) {
      fail(error.status || 400, `Автокоммит сохранён локально. Повторить отправку можно кнопкой Push.\n\n${error.message}`, error.details);
    }
  }

  function schedule(item) {
    clearTimeout(timers.get(item.id));
    timers.delete(item.id);
    const {scope, pull: pullEnabled} = settings(item);
    if ((scope === 'off' && !pullEnabled) || !clients.get(item.id)?.size) return;
    const timer = setTimeout(async () => {
      try {
        await serial(item.id, async () => {
          if (timers.get(item.id) !== timer) return;
          if (pullEnabled) await recordOperation(item, 'auto-pull', undefined, () => pull(item));
          if (scope !== 'off' && timers.get(item.id) === timer) await recordOperation(item, 'auto-commit', undefined, (report, output) => commit(item, report, output));
        });
      } catch { /* recordOperation exposes the failure in the project Git journal. */ }
      finally { if (timers.get(item.id) === timer) schedule(item); }
    }, interval);
    timers.set(item.id, timer);
  }

  async function update(item, input) {
    const current = settings(item);
    const scope = input.scope === undefined ? current.scope : input.scope;
    const push = input.push === undefined ? current.push : input.push;
    const pull = input.pull === undefined ? current.pull : input.pull;
    if (!['off', 'staged', 'all'].includes(scope) || typeof push !== 'boolean' || typeof pull !== 'boolean') fail(400, 'Некорректные настройки автоматизации Git.');
    if (scope === 'off' && input.push === true) fail(409, 'Сначала включите автокоммит.');
    const previous = item.gitAutomation;
    item.gitAutomation = {scope, push: scope !== 'off' && push, pull};
    try { await persist(); }
    catch (error) { item.gitAutomation = previous; throw error; }
    schedule(item);
    publish(item.id, {kind: 'git-settings'});
    return settings(item);
  }

  return {settings, schedule, update};
}
