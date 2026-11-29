import {t} from './i18n';

export interface WritableFileHandle extends FileSystemFileHandle {
  requestPermission(options: {mode: 'readwrite'}): Promise<PermissionState>;
  queryPermission(options: {mode: 'readwrite'}): Promise<PermissionState>;
}
export type DroppedFile = {file: File; handle?: WritableFileHandle; content: string; hash: string};
export type ExternalDocument = DroppedFile & {handleKey?: string; server?: {id: string; path: string; singleFile: string}};
// Stable persisted tab identifier: renaming it would lose restored external tabs.
export const BROWSER_TAB = '__folio_browser_file__';
export const MAX_TEXT_FILE = 5 * 1024 * 1024;

export async function hashBytes(bytes: ArrayBuffer) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
export async function readTextFile(file: File) {
  if (file.size > MAX_TEXT_FILE) throw new Error(t("Выберите текстовый файл размером до 5 МБ."));
  const bytes = await file.arrayBuffer();
  if (new Uint8Array(bytes).includes(0)) throw new Error(t("Бинарный файл нельзя открыть как текст."));
  let content: string;
  try { content = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes); }
  catch { throw new Error(t("Поддерживаются текстовые файлы в UTF-8.")); }
  return {content, hash: await hashBytes(bytes), crlf: content.includes('\r\n')};
}

// Capture handles before returning from drop: the browser revokes access afterwards.
export function captureDroppedFile(data: DataTransfer): Promise<DroppedFile> {
  const items = [...data.items].filter((item) => item.kind === 'file');
  if (items.length !== 1) return Promise.reject(new Error(t("Перетащите один текстовый файл за раз.")));
  const item = items[0] as DataTransferItem & {getAsFileSystemHandle?: () => Promise<WritableFileHandle | FileSystemDirectoryHandle | null>};
  const file = item.getAsFile();
  const entry = item.webkitGetAsEntry?.();
  const handlePromise = item.getAsFileSystemHandle?.().catch(() => null);
  return (async () => {
    const handle = await handlePromise;
    if (entry?.isDirectory || handle?.kind === 'directory') throw new Error(t("Перетаскивание папок пока не поддерживается. Используйте «Открыть»."));
    if (!file) throw new Error(t("Не удалось прочитать файл. Попробуйте «Открыть файл»."));
    return {file, handle: handle?.kind === 'file' ? handle as WritableFileHandle : undefined, ...await readTextFile(file)};
  })();
}
