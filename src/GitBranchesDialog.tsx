import {Check, CodeCommit, Plus} from '@gravity-ui/icons';
import {Button, Icon, Loader, TextInput} from '@gravity-ui/uikit';
import {useEffect, useState} from 'react';

import {api, query} from './api';
import {Overlay} from './components';
import {t} from './i18n';
import type {GitBranches, Project} from './types';

export function GitBranchesDialog({project, busy, onClose, onChange}: {
  project: Project; busy: boolean; onClose: () => void;
  onChange: (action: 'branch-switch' | 'branch-create', branch: string, expected: {branch: string; head: string}) => Promise<boolean>;
}) {
  const [data, setData] = useState<GitBranches | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError('');
    void api<GitBranches>(`/git/branches?${query({project: project.id})}`, {signal: controller.signal}).then(setData).catch((error) => { if (error.name !== 'AbortError') setError(error.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [project.id, revision]);
  async function change(action: 'branch-switch' | 'branch-create', branch: string) {
    if (!data || busy || loading) return;
    setError('');
    if (await onChange(action, branch, {branch: data.branch, head: data.head})) onClose();
    else setError(t("Операция не выполнена. Подробности — в уведомлении и журнале Git. При изменении веток обновите список."));
  }
  const disabled = busy || loading;
  return <Overlay title={t("Ветки Git")} onClose={() => !busy && onClose()}>
    <p className="muted">{t("Текущая: ")}<strong>{data ? data.branch || `HEAD · ${data.head.slice(0, 8)}` : '…'}</strong>{t(". Перед переключением OrbitaMD сохранит открытые файлы. Git сохранит совместимые правки и остановится, если они будут перезаписаны.")}</p>
    <div className="branch-filter"><TextInput autoFocus value={filter} onUpdate={setFilter} placeholder={t("Найти ветку…")} controlProps={{'aria-label': t("Найти ветку")}} hasClear /><Button disabled={disabled} onClick={() => setRevision((value) => value + 1)}>{t("Обновить")}</Button></div>
    {error && <p className="error-text" role="alert">{error}</p>}
    <div className="branch-list" aria-label={t("Список веток")}>{loading ? <Loader size="s" /> : data && <>
      {data.branches.length === 0 && <p className="muted">{t("Ветки появятся после первого коммита. Сейчас можно выбрать новое имя текущей ветки.")}</p>}
      {[false, true].map((remote) => {
        const entries = data.branches.filter((branch) => branch.remote === remote && branch.name.toLocaleLowerCase().includes(filter.toLocaleLowerCase()));
        if (!entries.length) return null;
        return <section key={String(remote)}><h4>{remote ? t("Удалённые") : t("Локальные")}</h4>{entries.map((branch) => <button type="button" key={branch.ref} disabled={disabled || branch.current || !!branch.worktree} onClick={() => void change('branch-switch', branch.ref)} title={branch.current ? t("Текущая ветка") : branch.worktree ? t("Открыта в другом рабочем дереве: {0}", branch.worktree) : remote ? t("Создать локальную {0} с отслеживанием {1}", branch.localName, branch.name) : t("Переключиться на {0}", branch.name)}><Icon data={branch.current ? Check : CodeCommit} size={16} /><span><strong>{branch.name}</strong>{(branch.upstream || (branch.worktree && !branch.current)) && <small>{branch.worktree && !branch.current ? t("Открыта в другом рабочем дереве") : branch.upstream}</small>}</span>{branch.current && <small>{t("Текущая")}</small>}</button>)}</section>;
      })}
      {!!data.branches.length && !data.branches.some((branch) => branch.name.toLocaleLowerCase().includes(filter.toLocaleLowerCase())) && <p className="muted">{t("Ветка не найдена.")}</p>}
    </>}</div>
    <form className="branch-create" onSubmit={(event) => { event.preventDefault(); void change('branch-create', name.trim()); }}><label htmlFor="new-branch-name">{t("Новая ветка от текущей")}</label><div><TextInput id="new-branch-name" controlProps={{'aria-label': t("Имя новой ветки"), maxLength: 200}} value={name} onUpdate={setName} placeholder="notes/new-idea" disabled={disabled} /><Button type="submit" view="action" disabled={disabled || !data || !name.trim()} loading={busy}><Icon data={Plus} size={15} />{t("Создать и перейти")}</Button></div></form>
  </Overlay>;
}
