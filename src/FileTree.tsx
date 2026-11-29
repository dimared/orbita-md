import {ChevronRight, FileText, FolderFill, FolderOpenFill, TrashBin} from '@gravity-ui/icons';
import {Icon, Loader} from '@gravity-ui/uikit';
import {forwardRef, useEffect, useImperativeHandle, useRef, useState} from 'react';
import type {DragEvent} from 'react';

import {api, query} from './api';
import {IconButton} from './components';
import {ContextMenu, menuPoint} from './ContextMenu';
import type {MenuItem, MenuPoint} from './ContextMenu';
import {t} from './i18n';
import type {Entry, GitStatus, Project} from './types';

const ENTRY_MIME = 'application/x-orbita-md-entry';
export type TreeReveal = {path: string; sequence: number};
export type TreeMove = {from: string; to: string; sequence: number};
export type FileTreeHandle = {collapseAll: () => void};
type Props = {project: Project; active?: string; epoch: number; hidden: boolean; status?: GitStatus;
  onOpen: (path: string) => void; onDelete: (path: string) => void; onOperation: (entry: Entry, kind: 'rename' | 'move') => void;
  onMove: (from: string, to: string) => void; onReveal: (path: string) => void; onCreate: (kind: 'file' | 'folder', parent: string) => void;
  reveal?: TreeReveal; move?: TreeMove};

export const FileTree = forwardRef<FileTreeHandle, Props>(function FileTree(props, ref) {
  const {project, reveal, move} = props;
  const wrapper = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    try { const value = JSON.parse(localStorage.getItem(`orbita-md:expanded:${project.id}`) || '[]'); return new Set(Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []); } catch { return new Set(); }
  });
  const [menu, setMenu] = useState<{point: MenuPoint; entry?: Entry} | null>(null);
  const [dragging, setDragging] = useState(false);
  useImperativeHandle(ref, () => ({collapseAll: () => { setExpanded(new Set()); setMenu(null); }}), []);
  useEffect(() => { try { localStorage.setItem(`orbita-md:expanded:${project.id}`, JSON.stringify([...expanded])); } catch {} }, [expanded]);
  useEffect(() => {
    if (!move) return;
    setExpanded((prev) => new Set([...prev].map((path) => path === move.from || path.startsWith(`${move.from}/`) ? move.to + path.slice(move.from.length) : path)));
  }, [move?.sequence]);
  useEffect(() => {
    if (!reveal) return;
    setExpanded((prev) => { const next = new Set(prev); const parts = reveal.path.split('/').filter(Boolean); parts.forEach((_, i) => next.add(parts.slice(0, i + 1).join('/'))); return next; });
    if (!reveal.path) { const content = wrapper.current?.closest('.sidebar-content'); if (content) content.scrollTop = 0; return; }
    const find = () => {
      const row = [...(wrapper.current?.querySelectorAll<HTMLElement>('[data-tree-path]') || [])].find((element) => element.dataset.treePath === reveal.path);
      if (row) { row.scrollIntoView({block: 'nearest'}); return true; } return false;
    };
    const observer = new MutationObserver(() => { if (find()) observer.disconnect(); });
    if (wrapper.current) observer.observe(wrapper.current, {childList: true, subtree: true});
    if (find()) observer.disconnect();
    const timer = setTimeout(() => observer.disconnect(), 5000);
    return () => { observer.disconnect(); clearTimeout(timer); };
  }, [reveal?.sequence]);
  const toggle = (path: string) => setExpanded((prev) => { const next = new Set(prev); if (next.has(path)) next.delete(path); else next.add(path); return next; });
  function drop(event: DragEvent<HTMLElement>, folder: string) {
    if (!event.dataTransfer.types.includes(ENTRY_MIME)) return;
    event.preventDefault(); event.stopPropagation(); setDragging(false);
    try {
      const item = JSON.parse(event.dataTransfer.getData(ENTRY_MIME));
      if (item.project !== project.id || typeof item.path !== 'string') return;
      const target = [folder, item.path.split('/').pop()].filter(Boolean).join('/');
      if (target !== item.path) props.onMove(item.path, target);
    } catch { /* Ignore unrelated or malformed drag payloads. */ }
  }
  const allow = (event: DragEvent<HTMLElement>) => { if (event.dataTransfer.types.includes(ENTRY_MIME)) { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'; } };
  const entry = menu?.entry;
  const folder = entry?.directory ? entry.path : entry?.path.split('/').slice(0, -1).join('/') || '';
  const items: MenuItem[] = [
    ...(entry && !entry.directory ? [{label: t("Открыть файл"), action: () => props.onOpen(entry.path)}] : []),
    {label: t("Новая заметка"), action: () => props.onCreate('file', folder)},
    {label: t("Новая папка"), action: () => props.onCreate('folder', folder)},
    ...(entry ? [{label: t("Переименовать…"), action: () => props.onOperation(entry, 'rename'), separator: true}, {label: t("Переместить…"), action: () => props.onOperation(entry, 'move')}] : []),
    {label: t("Показать в системном проводнике"), action: () => props.onReveal(entry?.path || ''), separator: true},
    ...(entry && !entry.directory ? [{label: t("В системную корзину…"), action: () => props.onDelete(entry.path), danger: true, separator: true}] : []),
  ];
  return <div ref={wrapper} className="file-tree" onContextMenu={(event) => { event.preventDefault(); setMenu({point: menuPoint(event)}); }}>
    {dragging && <button className="tree-root-drop" onDragOver={allow} onDrop={(event) => drop(event, '')}>{t("Переместить в корень проекта")}</button>}
    <TreeLevel {...props} folder="" depth={0} expanded={expanded} toggle={toggle} onMenu={(entry, point) => setMenu({entry, point})} onDragging={setDragging} onDropFolder={drop} />
    {menu && <ContextMenu point={menu.point} items={items} onClose={() => setMenu(null)} />}
  </div>;
});
function TreeLevel(props: Props & {folder: string; depth: number; expanded: Set<string>; toggle: (path: string) => void; onMenu: (entry: Entry, point: MenuPoint) => void; onDragging: (value: boolean) => void; onDropFolder: (event: DragEvent<HTMLElement>, path: string) => void}) {
  const {project, active, epoch, hidden, status, onOpen, onDelete, expanded, toggle, folder, depth} = props;
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [dropTarget, setDropTarget] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api<Entry[]>(`/tree?${query({project: project.id, path: folder, hidden})}`, {signal: controller.signal}).then((list) => { setEntries(list); setError(''); }).catch((e) => { if (e.name !== 'AbortError') setError(e.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [project.id, folder, epoch, hidden]);
  return <>{loading && !entries.length && <div className="tree-loading"><Loader size="s" /></div>}{error && <div className="sidebar-note error-text">{error}</div>}{!loading && !entries.length && !error && <div className="empty-folder" style={{paddingLeft: `${(16 + depth * 15) / 16}rem`}}>{t("Папка пуста")}</div>}{entries.map((entry) => {
    const opened = expanded.has(entry.path);
    const gitFile = status?.files.find((f) => f.path === entry.path);
    const tag = gitFile ? (gitFile.conflict ? '!' : gitFile.index === '?' ? 'U' : gitFile.worktree.trim() || gitFile.index.trim()) : '';
    return <div key={entry.path}><div className="tree-item-row"><button data-tree-path={entry.path} draggable className={`tree-row ${active === entry.path ? 'selected' : ''} ${props.reveal?.path === entry.path ? 'tree-revealed' : ''} ${dropTarget === entry.path ? 'tree-drop-target' : ''}`} style={{paddingLeft: `${(12 + depth * 15) / 16}rem`}}
      onClick={() => entry.directory ? toggle(entry.path) : onOpen(entry.path)} title={entry.path} aria-expanded={entry.directory ? opened : undefined}
      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); props.onMenu(entry, menuPoint(event)); }}
      onDragStart={(event) => { event.dataTransfer.setData(ENTRY_MIME, JSON.stringify({project: project.id, path: entry.path})); event.dataTransfer.effectAllowed = 'move'; props.onDragging(true); }} onDragEnd={() => { props.onDragging(false); setDropTarget(''); }}
      onDragOver={(event) => { if (entry.directory && event.dataTransfer.types.includes(ENTRY_MIME)) { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'; setDropTarget(entry.path); } }}
      onDragLeave={() => setDropTarget('')} onDrop={(event) => { if (entry.directory) { setDropTarget(''); props.onDropFolder(event, entry.path); } }}>
      {entry.directory ? <><span className={`tree-chevron ${opened ? 'open' : ''}`}><Icon data={ChevronRight} size={12} /></span><Icon data={opened ? FolderOpenFill : FolderFill} size={16} /></> : <><span className="tree-indent" /><Icon data={FileText} size={15} /></>}<span className="tree-name">{entry.name}</span>{tag && <span className="file-status">{tag}</span>}
    </button>{!entry.directory && <span className="tree-delete"><IconButton icon={TrashBin} label={t("Удалить {0}", entry.path)} onClick={() => onDelete(entry.path)} /></span>}</div>{entry.directory && opened && depth < 20 && <TreeLevel {...props} folder={entry.path} depth={depth + 1} />}</div>;
  })}</>;
}
