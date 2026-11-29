import {ArrowDownToLine, ArrowLeft, ArrowRotateLeft, ArrowUpFromLine, ArrowsRotateRight, Check, ChevronDown, ChevronRight, CodeCommit, FileText, FolderFill, FolderOpenFill, Gear, Magnifier, Minus, Plus, TrashBin, Xmark} from '@gravity-ui/icons';
import {Button, Icon, Loader, Modal, TextArea, TextInput, Tooltip} from '@gravity-ui/uikit';
import {useEffect, useRef, useState} from 'react';
import type {ReactNode} from 'react';

import {api, query, send} from './api';
import {DiffView} from './DiffView';
import {GitAutomationSettings} from './GitAutomationSettings';
import {GitBranchesDialog} from './GitBranchesDialog';
import {GitIdentityCard} from './GitIdentityCard';
import type {Entry, GitFile, GitOperation, GitStatus, Project, SearchHit} from './types';

export function IconButton({icon, label, onClick, disabled, active, loading}: {icon: any; label: string; onClick: () => void; disabled?: boolean; active?: boolean; loading?: boolean}) {
  return <Tooltip content={label} openDelay={350}><Button view={active ? 'flat-action' : 'flat'} size="m" aria-label={label} onClick={onClick} disabled={disabled} loading={loading}><Icon data={icon} size={16} /></Button></Tooltip>;
}
export function Overlay({title, children, onClose, wide = false}: {title: string; children: ReactNode; onClose: () => void; wide?: boolean}) {
  return <Modal open onClose={onClose}><div className={`modal-content ${wide ? 'wide' : ''}`}><div className="modal-heading"><h2>{title}</h2><IconButton icon={Xmark} label="Закрыть" onClick={onClose} /></div>{children}</div></Modal>;
}
export {FileTree} from './FileTree';

export function SearchPanel({project, onOpen}: {project: Project; onOpen: (path: string, line?: number) => void}) {
  const [text, setText] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [result, setResult] = useState<{results: SearchHit[]; truncated: boolean; filesScanned?: number} | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!text.trim()) { setResult(null); setBusy(false); setError(''); return; }
    const controller = new AbortController();
    setBusy(true); setResult(null);
    const timer = setTimeout(() => api(`/search?${query({project: project.id, q: text, case: caseSensitive})}`, {signal: controller.signal}).then((r) => { setResult(r); setError(''); }).catch((e) => { if (e.name !== 'AbortError') setError(e.message); }).finally(() => { if (!controller.signal.aborted) setBusy(false); }), 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [text, caseSensitive, project.id]);
  const groups = new Map<string, SearchHit[]>();
  result?.results.forEach((hit) => groups.set(hit.path, [...(groups.get(hit.path) || []), hit]));
  return <div className="search-panel"><div className="search-input-row"><TextInput autoFocus value={text} onUpdate={setText} placeholder="Найти в файлах…" hasClear startContent={<Icon data={Magnifier} size={15} />} /><Button size="m" view={caseSensitive ? 'flat-action' : 'flat'} title="Учитывать регистр" aria-label="Учитывать регистр" onClick={() => setCaseSensitive(!caseSensitive)}>Aa</Button></div>
    {busy && <div className="sidebar-note"><Loader size="s" /> Ищем в файлах…</div>}
    {error && <div className="sidebar-note error-text">{error}</div>}
    {!text && <div className="sidebar-empty"><Icon data={Magnifier} size={28} /><h3>Найдите нужную мысль</h3><p>Поиск по содержимому текстовых файлов. Скрытые и игнорируемые папки пропускаются.</p></div>}
    {result && <div className="search-summary">{result.results.length}{result.truncated ? '+' : ''} совпадений · {groups.size} файлов</div>}
    {result && !result.results.length && <div className="sidebar-note">Ничего не найдено. Попробуйте другой запрос.</div>}
    {[...groups].map(([file, hits]) => <div className="search-group" key={file}><div className="search-file"><Icon data={FileText} size={14} /><span title={file}>{file}</span><span className="count">{hits.length}</span></div>{hits.map((hit) => {
      const at = hit.column - hit.offset;
      return <button className="search-hit" key={`${hit.line}:${hit.column}`} onClick={() => onOpen(file, hit.line)}><span className="line-no">{hit.line}</span><span>{hit.text.slice(0, at)}<mark>{hit.text.slice(at, at + text.length)}</mark>{hit.text.slice(at + text.length)}</span></button>;
    })}</div>)}
    {result?.truncated && <div className="sidebar-note">Показана часть результатов. Уточните запрос.</div>}
  </div>;
}

const gitActionLabels: Record<string, string> = {init: 'Создать Git', 'branch-create': 'Создать ветку', 'branch-switch': 'Переключить ветку', stage: 'Stage', unstage: 'Unstage', commit: 'Commit', 'auto-commit': 'Автокоммит', 'auto-pull': 'Автопулл', 'fast-commit': 'Fast commit&push', discard: 'Откат', pull: 'Pull', push: 'Push'};
function GitOperationView({operation, busy = false, clock = Date.now()}: {operation: GitOperation; busy?: boolean; clock?: number}) {
  return <div className={`git-progress ${operation.error ? 'git-progress-error' : ''}`} role={operation.error ? 'alert' : 'status'}>
    <strong>{busy && <Loader size="s" />}{gitActionLabels[operation.action] || 'Git'} · {operation.phase}</strong>
    <span>{Math.max(0, Math.floor(((operation.finished || (operation.done ? operation.phaseStarted : clock)) - operation.started) / 1000))} с</span>
    {operation.error && <pre className="git-operation-error">{operation.error}</pre>}
    {operation.logError && <small className="error-text">{operation.logError}</small>}
    {(operation.exitCode != null || operation.signal) && <small>{operation.exitCode != null ? `Код завершения: ${operation.exitCode}` : ''}{operation.signal ? ` · Сигнал: ${operation.signal}` : ''}</small>}
    {operation.steps.filter((step) => step.phase !== 'В очереди').map((step, i) => <small key={i}>{step.phase} · {(step.duration / 1000).toFixed(1)} с</small>)}
    {operation.output && <details open={!!operation.error}><summary>Вывод Git</summary><pre>{operation.output}</pre></details>}
  </div>;
}

export function GitPanel({project, status, autoOperation, refresh, beforeAction, onOpen, onDiscard, onBranchChange, notify}: {
  project: Project; status: GitStatus | null; autoOperation: GitOperation | null; refresh: () => Promise<void>; beforeAction: () => Promise<boolean>;
  onOpen: (path: string) => void; onDiscard: (paths: string[]) => Promise<void>; notify: (message: string, error?: boolean) => void;
  onBranchChange: () => Promise<void>;
}) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState('');
  const [diff, setDiff] = useState<{file: GitFile; staged: boolean; text: string} | null>(null);
  const [operationId, setOperationId] = useState('');
  const [progress, setProgress] = useState<GitOperation | null>(null);
  const [journalOpen, setJournalOpen] = useState(false);
  const [branchesOpen, setBranchesOpen] = useState(false);
  const [operations, setOperations] = useState<GitOperation[]>([]);
  const [journalError, setJournalError] = useState('');
  const [journalLoading, setJournalLoading] = useState(false);
  const runningAction = useRef(false);
  const actionGeneration = useRef(0);
  const [clock, setClock] = useState(Date.now());
  const [discard, setDiscard] = useState<{id: string; paths: string[]; diff: string; untracked: boolean} | null>(null);
  useEffect(() => {
    let stopped = false; const generation = actionGeneration.current;
    void api<GitOperation | null>(`/git/progress?${query({project: project.id})}`).then((value) => {
      if (!stopped && generation === actionGeneration.current && value) setProgress(value);
    }).catch(() => {});
    return () => { stopped = true; };
  }, [project.id]);
  useEffect(() => {
    if (!journalOpen) return;
    let stopped = false;
    setJournalLoading(true); setJournalError('');
    void api<GitOperation[]>(`/git/operations?${query({project: project.id})}`).then((value) => { if (!stopped) setOperations(value); }).catch((error) => { if (!stopped) setJournalError(error.message); }).finally(() => { if (!stopped) setJournalLoading(false); });
    return () => { stopped = true; };
  }, [journalOpen, project.id]);
  useEffect(() => { if (!busy) return; const timer = setInterval(() => setClock(Date.now()), 500); return () => clearInterval(timer); }, [busy]);
  useEffect(() => {
    if (!operationId) return;
    let stopped = false;
    const load = () => { setClock(Date.now()); void api(`/git/progress?${query({project: project.id, operation: operationId})}`).then((value) => { if (!stopped && value) setProgress(value); }).catch(() => {}); };
    load(); const timer = setInterval(load, 700);
    return () => { stopped = true; clearInterval(timer); };
  }, [operationId, project.id]);
  async function previewDiscard(file: GitFile) {
    setBusy('discard-preview');
    try { if (await beforeAction()) setDiscard(await send('/git/discard-preview', {project: project.id, path: file.path})); }
    catch (e: any) { notify(e.message, true); }
    finally { setBusy(''); }
  }

  const staged = status?.files.filter((f) => ![' ', '?', '!'].includes(f.index)) || [];
  const unstaged = status?.files.filter((f) => f.worktree !== ' ' && f.worktree !== '!') || [];
  const canCommit = !!message.trim() && !!staged.length && !busy && status?.identity?.ready !== false && !status?.files.some((file) => file.conflict);
  const commitShortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘Enter' : 'Ctrl+Enter';
  async function action(name: string, files?: GitFile[], preview?: string, branchInput?: {branch: string; expected: {branch: string; head: string}}): Promise<boolean> {
    if (busy || runningAction.current) return false;
    runningAction.current = true; actionGeneration.current++;
    setBusy(name);
    const operation = crypto.randomUUID();
    const local: GitOperation = {id: operation, action: name, phase: 'Сохраняем открытые файлы', started: Date.now(), phaseStarted: Date.now(), output: '', done: false, steps: []};
    setProgress(local);
    const finalProgress = () => api<GitOperation | null>(`/git/progress?${query({project: project.id, operation})}`).catch(() => null);
    let failed = false;
    try {
      if (!await beforeAction()) { setProgress({...local, phase: 'Не выполнено: файлы не сохранены', done: true, finished: Date.now()}); return false; }
      const paths = [...new Set(files?.flatMap((f) => [f.path, ...(f.originalPath ? [f.originalPath] : [])]))];
      setOperationId(operation);
      const result = await send('/git/action', {project: project.id, action: name, paths, message, preview, operation, ...branchInput});
      const final = await finalProgress();
      setProgress(final || {...local, phase: 'Готово', done: true, finished: Date.now(), output: result.output || ''});
      if (name === 'discard' && discard) { await onDiscard(discard.paths).catch(() => notify('Откат выполнен, но не удалось обновить открытые файлы.', true)); setDiscard(null); }
      if (name === 'commit' || name === 'fast-commit') setMessage('');
      if (name.startsWith('branch-')) await onBranchChange().catch(() => notify('Ветка переключена, но не удалось обновить открытые файлы. Обновите страницу.', true));
      notify(({init: 'Git-репозиторий создан', 'branch-switch': 'Ветка переключена', 'branch-create': 'Новая ветка создана и открыта', stage: 'Изменения добавлены в stage', unstage: 'Изменения убраны из stage', commit: 'Коммит создан', discard: 'Изменения отменены', 'fast-commit': 'Fast commit&push: изменения отправлены', pull: 'Изменения получены', push: 'Изменения отправлены'} as Record<string, string>)[name]);
      return true;
    } catch (e: any) {
      const final = await finalProgress();
      if (final?.done && !final.error) {
        setProgress(final); if (name === 'commit' || name === 'fast-commit') setMessage('');
        notify('Git-операция завершилась. Результат восстановлен из журнала.');
        if (name.startsWith('branch-')) await onBranchChange().catch(() => notify('Ветка переключена, но не удалось обновить открытые файлы. Обновите страницу.', true));
        return true;
      } else {
        failed = true;
        setProgress(final?.done ? final : {...local, phase: 'Ошибка', done: true, finished: Date.now(), output: final?.output || '', error: e.message});
        notify(`${gitActionLabels[name] || 'Git'}: ${e.message}`, true);
        return false;
      }
    } finally {
      runningAction.current = false; setBusy(''); setOperationId('');
      await refresh().catch(() => { if (!failed) notify('Git-операция завершилась, но не удалось обновить статус репозитория.', true); });
    }
  }
  const latest = autoOperation && (!progress || autoOperation.started >= progress.started) ? autoOperation : progress;
  async function showDiff(file: GitFile, isStaged: boolean) {
    setBusy('diff');
    try {
      if (!await beforeAction()) return;
      let text: string;
      if (file.index === '?') { const r = await api(`/file?${query({project: project.id, path: file.path})}`); text = r.content; }
      else text = (await api(`/git/diff?${query({project: project.id, path: file.path, staged: isStaged})}`)).diff;
      setDiff({file, staged: isStaged, text});
    } catch (e: any) { notify(e.message, true); } finally { setBusy(''); }
  }
  const group = (label: string, files: GitFile[], isStaged: boolean) => <div className="git-group"><div className="git-section-title"><span>{label}</span><span className="count">{files.length}</span>{files.length > 0 && <IconButton icon={isStaged ? Minus : Plus} label={isStaged ? 'Убрать всё из stage' : 'Добавить всё в stage'} disabled={!!busy} onClick={() => void action(isStaged ? 'unstage' : 'stage', files)} />}</div>{files.map((f) => <div className="git-file" key={f.path}><button onClick={() => void showDiff(f, isStaged)} title={`Посмотреть diff: ${f.path}`}><Icon data={FileText} size={15} /><span>{f.path}</span><b className={f.conflict ? 'error-text' : ''}>{f.conflict ? '!' : isStaged ? f.index : f.worktree === '?' ? 'U' : f.worktree}</b></button><IconButton icon={isStaged ? Minus : Plus} label={isStaged ? `Unstage ${f.path}` : `Stage ${f.path}`} disabled={!!busy} onClick={() => void action(isStaged ? 'unstage' : 'stage', [f])} /><IconButton icon={ArrowRotateLeft} label={`Отменить изменения ${f.path}`} disabled={!!busy || f.conflict} onClick={() => void previewDiscard(f)} /></div>)}</div>;
  return <div className="git-panel">{!status ? <div className="sidebar-note"><Loader size="s" /> Проверяем репозиторий…</div> : !status.available ? <><div className="sidebar-empty"><Icon data={CodeCommit} size={30} /><h3>Здесь пока нет Git</h3>{project.singleFile ? <p>Откройте папку проекта, чтобы использовать Git.</p> : <><p>Создайте локальный репозиторий в этой папке. Файлы можно будет добавлять в коммиты.</p><Button view="action" loading={busy === 'init'} disabled={!!busy} onClick={() => void action('init')}><Icon data={Plus} size={15} />Создать Git</Button></>}</div>{progress && <GitOperationView operation={progress} busy={!!busy} clock={clock} />}</> : <>
    <div className="git-branch"><button type="button" className="git-branch-select" title="Переключить или создать ветку" aria-label={`Ветки Git: ${status.branch}`} disabled={!!busy} onClick={() => setBranchesOpen(true)}><span className="dot green" /><span>{status.branch}</span><Icon data={ChevronDown} size={12} /></button><span className="git-sync"><span className={status.ahead ? 'sync-count sync-ahead' : 'sync-count'} title="Коммитов для отправки">↑ {status.ahead || 0}</span><span className={status.behind ? 'sync-count sync-behind' : 'sync-count'} title="Коммитов для получения">↓ {status.behind || 0}</span></span></div>
    <details className="git-identity-card">
      <summary><Icon data={Gear} size={15} /><span>Настройки Git</span>{status.identity?.ready === false && <small className="error-text">Укажите автора</small>}<Icon data={ChevronRight} size={14} /></summary>
      {status.identity && <GitIdentityCard project={project} identity={status.identity} disabled={!!busy} onSaved={refresh} notify={notify} />}
      {status.automation && <GitAutomationSettings project={project} value={status.automation} disabled={!!busy} refresh={refresh} notify={notify} />}
    </details>
    {status.identityError && <details className="sidebar-note error-text"><summary>Не удалось определить автора</summary><p>{status.identityError}</p></details>}
    <div className="commit-box"><TextArea controlProps={{'aria-label': 'Сообщение коммита'}} onKeyDown={(event) => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && !event.nativeEvent.isComposing) {
        event.preventDefault(); event.stopPropagation(); if (canCommit) void action('commit');
      }
    }} value={message} onUpdate={setMessage} placeholder="Сообщение коммита" minRows={3} maxRows={6} /><Button width="max" view="action" title={`Создать коммит (${commitShortcut})`} disabled={!canCommit} loading={busy === 'commit'} onClick={() => void action('commit')}><Icon data={Check} size={16} /> Создать коммит</Button><small>Только файлы в stage · {commitShortcut}</small></div>
    <div className="git-network"><Button onClick={() => void action('pull')} disabled={!!busy} loading={busy === 'pull'}><Icon data={ArrowDownToLine} size={15} /> Pull</Button><Button onClick={() => void action('push')} disabled={!!busy} loading={busy === 'push'}><Icon data={ArrowUpFromLine} size={15} /> Push</Button><IconButton icon={ArrowsRotateRight} label="Обновить Git" disabled={!!busy} onClick={() => void refresh().catch((error) => notify(error.message, true))} /></div>
    <div className="git-fast-commit"><Button width="max" view="outlined" title="Сохранить файлы → добавить всё в stage → commit → push" disabled={!!busy || status.identity?.ready === false || status.files.some((f) => f.conflict)} loading={busy === 'fast-commit'} onClick={() => void action('fast-commit')}><Icon data={CodeCommit} size={16} /> Fast commit&amp;push <Icon data={ArrowUpFromLine} size={15} /></Button><small>Все изменения → коммит → push. Пустое сообщение заменится датой и временем.</small></div>
    <Button className="git-journal-button" view="flat" width="max" onClick={() => setJournalOpen(true)}>Журнал Git</Button>
    {latest && <GitOperationView operation={latest} busy={!latest.done} clock={busy ? clock : Date.now()} />}
    {group('В stage', staged, true)}{group('Изменения', unstaged, false)}
    {!status.files.length && <div className="sidebar-empty compact"><Icon data={Check} size={25} /><h3>Всё сохранено в истории</h3><p>Рабочая папка чистая.</p></div>}
    {status.files.some((f) => f.conflict) && <div className="sidebar-note error-text">Есть конфликты Git. Исправьте маркеры в файлах и добавьте их в stage.</div>}
    <div className="sidebar-note">Pull использует fast-forward. Авторизация — через ваш SSH agent или Git credential helper.</div>
  </>}
  {branchesOpen && <GitBranchesDialog project={project} busy={!!busy} onClose={() => setBranchesOpen(false)} onChange={(name, branch, expected) => action(name, undefined, undefined, {branch, expected})} />}
  {journalOpen && <Overlay title="Журнал Git" wide onClose={() => setJournalOpen(false)}><p className="muted">Последние операции проекта «{project.name}». Журнал сохраняется между перезапусками приложения.</p>{journalLoading ? <Loader size="s" /> : journalError ? <p className="error-text">{journalError}</p> : !operations.length ? <p className="muted">Операций пока нет.</p> : operations.map((operation) => <section className="git-journal-entry" key={operation.id}><time dateTime={new Date(operation.started).toISOString()}>{new Date(operation.started).toLocaleString('ru')}</time><GitOperationView operation={operation} /></section>)}</Overlay>}
  {discard && <Overlay title="Отменить изменения файла?" wide onClose={() => !busy && setDiscard(null)}><p className="muted">{discard.paths.join(', ')}. Изменения в stage и рабочей копии будут отменены без сохранения копий. Незакоммиченные правки будут потеряны. {discard.untracked ? 'Новый файл будет удалён безвозвратно, минуя системную корзину.' : ''}</p><pre className="discard-preview">{discard.diff || 'Новый или бинарный файл: текстовый diff недоступен.'}</pre><div className="modal-footer"><Button disabled={!!busy} onClick={() => setDiscard(null)}>Оставить изменения</Button><Button view="outlined-danger" disabled={!!busy} loading={busy === 'discard'} onClick={() => void action('discard', undefined, discard.id)}>Отменить изменения</Button></div></Overlay>}
  {diff && <Overlay title={diff.file.path} wide onClose={() => setDiff(null)}><div className="diff-toolbar"><span>{diff.staged ? 'Изменения в stage' : 'Рабочая копия'}</span><Button onClick={() => { onOpen(diff.file.path); setDiff(null); }}>Открыть файл</Button></div><DiffView text={diff.text} untracked={diff.file.index === '?'} /></Overlay>}
  </div>;
}

export function FolderPicker({onClose, onSelect, notify}: {onClose: () => void; onSelect: (path: string) => Promise<void>; notify: (s: string, error?: boolean) => void}) {
  const [folder, setFolder] = useState<{path: string; parent: string; entries: {name: string; path: string}[]} | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const counter = useRef(0);
  async function load(value = '') {
    const current = ++counter.current; setBusy(true);
    try { const result = await api(`/browse?${query({path: value})}`); if (current === counter.current) { setFolder(result); setInput(result.path); } }
    catch (e: any) { notify(e.message, true); } finally { if (current === counter.current) setBusy(false); }
  }
  useEffect(() => { void load(); }, []);
  return <Overlay title="Открыть папку" onClose={onClose}><p className="muted">Выберите папку на компьютере, где запущен OrbitaMD.</p><form className="folder-path" onSubmit={(e) => { e.preventDefault(); void load(input); }}><TextInput value={input} onUpdate={setInput} placeholder="Абсолютный путь к папке" /><Button type="submit" disabled={busy}>Перейти</Button></form><div className="folder-list">{folder && folder.parent !== folder.path && <button onClick={() => void load(folder.parent)}><Icon data={ArrowLeft} size={16} /> На уровень выше</button>}{folder?.entries.map((e) => <button key={e.path} onClick={() => void load(e.path)}><Icon data={FolderFill} size={18} /><span>{e.name}</span><Icon data={ChevronRight} size={13} /></button>)}{busy && <div className="sidebar-note"><Loader size="s" /></div>}</div><div className="modal-footer"><Button onClick={onClose}>Отмена</Button><Button view="action" disabled={busy || !folder} onClick={() => folder && void onSelect(folder.path)}>Открыть эту папку</Button></div></Overlay>;
}
