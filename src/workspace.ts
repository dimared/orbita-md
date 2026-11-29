import type {ExternalDocument, WritableFileHandle} from './dropped-files';

export type EditorViewState = {anchor: number; head: number; scrollRatio: number; top?: number};
export type ExternalSnapshot = {kind: 'server'; id: string; path: string; singleFile: string; name: string} | {kind: 'browser'; key: string; name: string};
export type WorkspaceSnapshot = {version: 1; tabs: string[]; active: string; views: Record<string, EditorViewState>; external?: ExternalSnapshot};
const workspaceKey = (project: string) => `orbita-md:workspace:${project}`;
export function readWorkspace(project: string): WorkspaceSnapshot {
  let value: any;
  try { value = JSON.parse(localStorage.getItem(workspaceKey(project)) || 'null'); } catch {}
  if (!value || value.version !== 1 || !Array.isArray(value.tabs)) {
    let tabs: string[] = [], active = '';
    try { tabs = JSON.parse(localStorage.getItem(`orbita-md:tabs:${project}`) || '[]'); active = JSON.parse(localStorage.getItem(`orbita-md:active:${project}`) || '""'); } catch {}
    value = {version: 1, tabs, active, views: {}};
  }
  const tabs = Array.isArray(value.tabs) ? [...new Set<string>(value.tabs.filter((path: unknown) => typeof path === 'string' && path.length < 4096))].slice(0, 100) : [];
  const views: Record<string, EditorViewState> = Object.create(null);
  for (const [path, view] of Object.entries(value.views || {}).slice(0, 500)) {
    const state = view as EditorViewState;
    if (state && [state.anchor, state.head, state.scrollRatio].every(Number.isFinite)) views[path] = {anchor: Math.max(0, state.anchor), head: Math.max(0, state.head), scrollRatio: Math.max(0, Math.min(1, state.scrollRatio)), ...(Number.isFinite(state.top) ? {top: Math.max(0, state.top!)} : {})};
  }
  const external = value.external;
  const validExternal = external && typeof external.name === 'string' && ((external.kind === 'server' && ['id', 'path', 'singleFile'].every((key) => typeof external[key] === 'string')) || (external.kind === 'browser' && typeof external.key === 'string'));
  return {version: 1, tabs, active: typeof value.active === 'string' ? value.active : '', views, ...(validExternal ? {external} : {})};
}
export function writeWorkspace(project: string, value: WorkspaceSnapshot) {
  try { localStorage.setItem(workspaceKey(project), JSON.stringify(value)); } catch {}
}
export function externalSnapshot(document: ExternalDocument | null): ExternalSnapshot | undefined {
  if (!document) return;
  if (document.server) return {kind: 'server', ...document.server, name: document.file.name};
  if (document.handleKey) return {kind: 'browser', key: document.handleKey, name: document.file.name};
}
// Persisted database name is retained for existing file handles and permissions.
async function handleDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('folio-file-handles', 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('handles')) request.result.createObjectStore('handles'); };
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  });
}
export async function rememberHandle(handle: WritableFileHandle): Promise<string | undefined> {
  try {
    const db = await handleDatabase(); const key = crypto.randomUUID();
    try { await new Promise<void>((resolve, reject) => { const transaction = db.transaction('handles', 'readwrite'); transaction.objectStore('handles').put(handle, key); transaction.oncomplete = () => resolve(); transaction.onerror = () => reject(transaction.error); transaction.onabort = () => reject(transaction.error); }); }
    finally { db.close(); }
    return key;
  } catch { return; }
}
export async function restoreHandle(key: string): Promise<WritableFileHandle | undefined> {
  try {
    const db = await handleDatabase();
    try { return await new Promise<WritableFileHandle | undefined>((resolve, reject) => { const request = db.transaction('handles').objectStore('handles').get(key); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); }); }
    finally { db.close(); }
  } catch { return; }
}
