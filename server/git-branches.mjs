export function gitBranches({git, fail, noGitOperation}) {
  async function current(item) {
    const [branch, head] = await Promise.all([
      git(item, ['symbolic-ref', '--quiet', '--short', 'HEAD'], {allowExitCodes: [1]}),
      git(item, ['rev-parse', '--verify', 'HEAD'], {allowExitCodes: [128]}),
    ]);
    return {branch: branch.stdout.trim(), head: head.exitCode === 0 ? head.stdout.trim() : ''};
  }
  async function list(item) {
    const [state, refs, remotes] = await Promise.all([
      current(item),
      git(item, ['for-each-ref', '--sort=refname', '--format=%(refname)%00%(symref)%00%(upstream:short)%00%(worktreepath)%00', 'refs/heads/', 'refs/remotes/']),
      git(item, ['remote']),
    ]);
    const remoteNames = remotes.stdout.trim().split('\n').filter(Boolean).sort((a, b) => b.length - a.length);
    const tokens = refs.stdout.split('\0');
    const branches = [];
    for (let i = 0; i + 3 < tokens.length; i += 4) {
      const ref = tokens[i].replace(/^\n/, '');
      const [, symbolic, upstream, worktree] = tokens.slice(i, i + 4);
      if (symbolic) continue;
      const remote = ref.startsWith('refs/remotes/');
      const name = ref.slice(remote ? 13 : 11);
      const origin = remote && remoteNames.find((value) => name.startsWith(`${value}/`));
      branches.push({ref, name, remote, localName: origin ? name.slice(origin.length + 1) : name, upstream, worktree, current: !remote && name === state.branch});
    }
    return {...state, branches};
  }
  async function change(item, input, progress) {
    await noGitOperation(item);
    const state = await list(item);
    if (!input.expected || input.expected.branch !== state.branch || input.expected.head !== state.head) fail(409, 'Текущая ветка изменилась. Обновите список веток.');
    if (input.action === 'branch-create') {
      const name = typeof input.branch === 'string' ? input.branch.trim() : '';
      if (!name || name.length > 200 || name.startsWith('-') || name === 'HEAD') fail(400, 'Введите корректное имя ветки.');
      await git(item, ['check-ref-format', `refs/heads/${name}`]);
      return git(item, ['switch', '--no-guess', '-c', name], {progress});
    }
    const target = state.branches.find((branch) => branch.ref === input.branch);
    if (!target) fail(409, 'Ветка больше не существует. Обновите список.');
    if (target.current) return {stdout: 'Эта ветка уже открыта.', stderr: ''};
    if (!target.remote) return git(item, ['switch', '--no-guess', '--', target.name], {progress});
    if (state.branches.some((branch) => !branch.remote && branch.name === target.localName)) fail(409, `Локальная ветка «${target.localName}» уже есть. Выберите её в списке локальных веток.`);
    return git(item, ['switch', '--no-guess', '--track', '-c', target.localName, target.ref], {progress});
  }
  return {list, change};
}
