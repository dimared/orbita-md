import {ChevronRight, FolderFill} from '@gravity-ui/icons';
import {Button, Icon, Loader, TextInput} from '@gravity-ui/uikit';
import {useEffect, useState} from 'react';

import {api, query} from './api';
import {Overlay} from './components';
import {t} from './i18n';
import type {Entry, Project} from './types';

export type FileOperation = {entry: Entry; kind: 'rename' | 'move'};
export function FileOperationDialog({project, operation, onCommit, onClose}: {project: Project; operation: FileOperation; onCommit: (from: string, to: string) => Promise<void>; onClose: () => void}) {
  const {entry, kind} = operation;
  const parent = entry.path.split('/').slice(0, -1).join('/');
  const [name, setName] = useState(entry.name);
  const [folder, setFolder] = useState(kind === 'move' ? '' : parent);
  const [folders, setFolders] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (kind !== 'move') return;
    const controller = new AbortController(); setLoading(true); setError('');
    void api<Entry[]>(`/tree?${query({project: project.id, path: folder, hidden: true})}`, {signal: controller.signal}).then((rows) => setFolders(rows.filter((row) => row.directory && (!entry.directory || (row.path !== entry.path && !row.path.startsWith(`${entry.path}/`)))))).catch((e) => { if (e.name !== 'AbortError') setError(e.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [folder]);
  const target = folder ? `${folder}/${name.trim()}` : name.trim();
  async function submit() {
    setError('');
    if (!name.trim() || /[/\\\x00-\x1f]/.test(name) || ['.', '..'].includes(name.trim())) { setError(t("Укажите имя без пути и управляющих символов.")); return; }
    setBusy(true);
    try { await onCommit(entry.path, target); onClose(); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <Overlay title={kind === 'rename' ? (entry.directory ? t("Переименовать папку") : t("Переименовать файл")) : (entry.directory ? t("Переместить папку") : t("Переместить файл"))} onClose={() => !busy && onClose()}><p className="muted">{entry.path}</p><form onSubmit={(event) => { event.preventDefault(); void submit(); }}><TextInput autoFocus controlProps={{'aria-label': t("Новое имя"), onFocus: (event) => { const end = !entry.directory && name.lastIndexOf('.') > 0 ? name.lastIndexOf('.') : name.length; event.target.setSelectionRange(0, end); }}} value={name} onUpdate={setName} disabled={busy} />{kind === 'move' && <><p className="destination-path">{t("Папка назначения: ")}<strong>{project.name}{folder ? ` / ${folder}` : t(" (корень)")}</strong></p><div className="destination-folders">{folder && <button type="button" disabled={busy} onClick={() => setFolder(folder.split('/').slice(0, -1).join('/'))}>{t("← На уровень выше")}</button>}{loading ? <Loader size="s" /> : folders.map((item) => <button key={item.path} type="button" disabled={busy} onClick={() => setFolder(item.path)}><Icon data={FolderFill} size={17} /><span>{item.name}</span><Icon data={ChevronRight} size={13} /></button>)}{!loading && !folders.length && <p className="muted">{t("В этой папке нет доступных подпапок.")}</p>}</div></>}{error && <p className="error-text" role="alert">{error}</p>}<div className="modal-footer"><Button disabled={busy} onClick={onClose}>{t("Отмена")}</Button><Button type="submit" view="action" loading={busy} disabled={busy || loading || !name.trim() || target === entry.path}>{kind === 'rename' ? t("Переименовать") : t("Переместить сюда")}</Button></div></form></Overlay>;
}
