import {Check, FloppyDisk} from '@gravity-ui/icons';
import {Button, Icon, Loader} from '@gravity-ui/uikit';
import {forwardRef, useEffect, useImperativeHandle, useRef, useState} from 'react';

import {api, ApiError, query, send} from './api';
import {Overlay} from './components';
import {Editor} from './Editor';
import type {EditorHandle} from './Editor';
import {EditorModeSwitch} from './EditorModeSwitch';
import {hashBytes, MAX_TEXT_FILE, readTextFile} from './dropped-files';
import type {ExternalDocument} from './dropped-files';
import {FormatTools} from './features';
import {getLanguage, t} from './i18n';
import {Markdown} from './Markdown';
import type {Mode} from './types';
import type {EditorViewState} from './workspace';

export type BrowserDocumentHandle = {save: () => Promise<boolean>; content: () => string; dirty: () => boolean};
type Disk = {content: string; hash: string; crlf: boolean};
type Props = {initialView?: EditorViewState; onViewChange?: (view: EditorViewState) => void; document: ExternalDocument; hidden: boolean; autoSave: boolean; mode: Mode; onMode: (mode: Mode) => void;
  onDirty: (dirty: boolean) => void; onSaveAs: (content: string) => void; notify: (text: string, error?: boolean) => void;
  onEditor: (editor: EditorHandle | null) => void; onLink: (image: boolean) => void};

export const BrowserDocument = forwardRef<BrowserDocumentHandle, Props>(function BrowserDocument(props, ref) {
  const initial = props.document.content.replace(/\r\n/g, '\n');
  const [content, setContent] = useState(initial);
  const [disk, setDisk] = useState<Disk>({content: initial, hash: props.document.hash, crlf: props.document.content.includes('\r\n')});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [compare, setCompare] = useState<Disk | null>(null);
  const preview = useRef<HTMLDivElement>(null);
  const documentEditor = useRef<EditorHandle | null>(null);
  const running = useRef<Promise<boolean> | null>(null);
  const latest = useRef({content, disk, conflict, props}); latest.current = {content, disk, conflict, props};
  const mounted = useRef(true);
  const dirty = content !== disk.content;
  const name = props.document.file.name;
  const markdown = /\.(md|markdown)$/i.test(name);
  const mode = markdown ? props.mode : 'source';
  const draftKey = `orbita-md:browser-draft:${props.document.hash}:${name}`;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    try {
      const draft = sessionStorage.getItem(draftKey);
      if (draft !== null && draft !== initial) { setContent(draft); props.notify(t("Восстановлен черновик перетащенного файла.")); }
    } catch {}
  }, []);
  useEffect(() => {
    props.onDirty(dirty);
    try { if (dirty) sessionStorage.setItem(draftKey, content); else sessionStorage.removeItem(draftKey); } catch {}
  }, [dirty, content]);
  async function readDisk(): Promise<Disk> {
    const server = props.document.server;
    if (server) {
      const data = await api<{content: string; version: string}>(`/file?${query({project: server.id, path: server.singleFile})}`);
      return {content: data.content, hash: data.version, crlf: false};
    }
    const data = await readTextFile(await props.document.handle!.getFile());
    return {...data, content: data.content.replace(/\r\n/g, '\n')};
  }
  async function save(expectedHash?: string): Promise<boolean> {
    if (running.current) {
      if (!await running.current) return false;
      return save(expectedHash);
    }
    const snapshot = latest.current;
    if (snapshot.content === snapshot.disk.content) return true;
    if (snapshot.conflict && !expectedHash) { props.notify(t("Файл изменился извне. Сначала сравните версии."), true); return false; }
    setBusy(true); setError('');
    const operation = (async () => {
      let writable: FileSystemWritableFileStream | undefined;
      try {
        const server = props.document.server;
        if (server) {
          const result = await send<{version: string}>('/file', {project: server.id, path: server.singleFile, content: snapshot.content, version: expectedHash || snapshot.disk.hash}, 'PUT');
          const nextDisk = {content: snapshot.content, hash: result.version, crlf: false};
          latest.current = {...latest.current, disk: nextDisk};
          if (mounted.current) { setDisk(nextDisk); setConflict(false); setCompare(null); }
          return true;
        }
        const current = await readDisk();
        if (current.hash !== (expectedHash || snapshot.disk.hash)) {
          if (mounted.current) { setConflict(true); setError(t("Файл изменился в другой вкладке или программе.")); }
          return false;
        }
        const text = current.crlf ? snapshot.content.replace(/\r?\n/g, '\r\n') : snapshot.content;
        if (new TextEncoder().encode(text).length > MAX_TEXT_FILE) throw new Error(t("Файл больше 5 МБ."));
        writable = await props.document.handle!.createWritable({mode: 'exclusive'} as FileSystemCreateWritableOptions);
        if ((await readDisk()).hash !== current.hash) {
          if (mounted.current) { setConflict(true); setError(t("Файл изменился во время сохранения.")); }
          await writable.abort(); writable = undefined; return false;
        }
        await writable.write(text); await writable.close(); writable = undefined;
        // Hash the bytes we wrote; a later external edit must still be detected.
        const bytes = new TextEncoder().encode(text);
        const hash = await hashBytes(bytes.buffer);
        if (mounted.current) {
          const nextDisk = {content: snapshot.content, hash, crlf: current.crlf};
          latest.current = {...latest.current, disk: nextDisk};
          setDisk(nextDisk); setConflict(false); setCompare(null);
        }
        return true;
      } catch (e: any) {
        if (e instanceof ApiError && e.status === 409 && mounted.current) setConflict(true);
        const message = e.name === 'NotAllowedError' ? t("Браузер не разрешил запись. Откройте файл заново или сохраните копию.") : e.message;
        if (mounted.current) setError(message);
        props.notify(message, true); return false;
      } finally {
        await writable?.abort().catch(() => {});
        running.current = null; if (mounted.current) setBusy(false);
      }
    })();
    running.current = operation; return operation;
  }
  const saveRef = useRef(save); saveRef.current = save;
  useImperativeHandle(ref, () => ({save: async () => {
    const saved = await saveRef.current();
    // Do not close or replace the tab if more input arrived during the write.
    if (saved && latest.current.content !== latest.current.disk.content) {
      props.notify(t("Завершите ввод и повторите действие."), true); return false;
    }
    return saved;
  }, content: () => latest.current.content, dirty: () => latest.current.content !== latest.current.disk.content}));
  useEffect(() => {
    if (!props.autoSave || !dirty || busy || conflict || error) return;
    const timer = setTimeout(() => void saveRef.current(), 850);
    return () => clearTimeout(timer);
  }, [content, disk, props.autoSave, busy, conflict, error]);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (latest.current.content !== latest.current.disk.content) { event.preventDefault(); event.returnValue = ''; }
    };
    const sync = async () => {
      if (running.current) return;
      try {
        const current = await readDisk(); if (!mounted.current || running.current) return;
        const state = latest.current;
        if (current.hash === state.disk.hash) return;
        if (state.content !== state.disk.content && state.content !== current.content) { setConflict(true); return; }
        setContent(current.content); setDisk(current); setConflict(false); setError('');
      } catch { /* Saving reports unavailable or moved files without dropping the draft. */ }
    };
    window.addEventListener('beforeunload', beforeUnload); window.addEventListener('focus', sync);
    return () => { window.removeEventListener('beforeunload', beforeUnload); window.removeEventListener('focus', sync); };
  }, []);
  async function compareVersions() {
    try { setCompare(await readDisk()); } catch (e: any) { setError(e.message); }
  }
  return <div className={`browser-document ${props.hidden ? 'pane-hidden' : ''}`}>
    <div className="editor-topline"><div className="breadcrumbs"><span className="external-label" title={props.document.server?.path || t("Файл открыт напрямую через браузер")}>{t("Внешний файл")}</span><span>{name}</span><Button view="flat" title={t("Сохранить как")} onClick={() => props.onSaveAs(content)}><Icon data={FloppyDisk} size={16} /></Button></div><div className="editor-save">{busy ? <><Loader size="s" />{t("Сохранение…")}</> : conflict ? t("Конфликт версий") : error ? t("Не сохранено") : dirty ? t("Изменено") : <><Icon data={Check} size={14} />{t("Сохранено")}</>}</div></div>
    <div className="editor-toolbar"><FormatTools disabled={mode === 'read' || !markdown} wrap={(before, after) => documentEditor.current?.wrap(before, after)} link={props.onLink} /><div className="toolbar-spacer" />{markdown && <EditorModeSwitch mode={mode} onChange={props.onMode} />}</div>
    {(conflict || error) && <div className="conflict-banner"><span>{error || t("Файл изменился извне. Ваш текст остаётся в редакторе.")}</span><Button size="s" onClick={() => conflict ? void compareVersions() : void save() }>{conflict ? t("Сравнить версии") : t("Повторить")}</Button><Button size="s" onClick={() => props.onSaveAs(content)}>{t("Сохранить копию")}</Button></div>}
    <div className={`document-area mode-${mode}`}><div className={`editor-pane ${mode === 'read' ? 'pane-hidden' : ''}`}>{mode === 'split' && <div className="pane-caption">MARKDOWN</div>}<Editor ref={(editor) => { documentEditor.current = editor; props.onEditor(editor); }} initialView={props.initialView} onViewChange={props.onViewChange} value={content} live={mode === 'live'} projectId={props.document.server?.id || ''} filePath={name} onChange={(text) => { latest.current = {...latest.current, content: text}; setContent(text); }} onSave={() => void saveRef.current()} onPosition={() => {}} onScroll={(ratio) => { if (preview.current && mode === 'split') preview.current.scrollTop = ratio * (preview.current.scrollHeight - preview.current.clientHeight); }} /></div>{(mode === 'split' || mode === 'read') && <div className="preview-pane">{mode === 'split' && <div className="pane-caption">{t("ПРЕДПРОСМОТР")}</div>}<div className="preview-scroll" ref={preview}><article className="markdown-body"><Markdown content={content} projectId={props.document.server?.id || ''} filePath={name} /></article></div></div>}</div>
    <footer className="statusbar"><span>{t("Внешний файл · ")}{props.document.server ? t("локальный сервер") : t("доступ через браузер")}</span><div className="statusbar-spacer" /><span>{content.length.toLocaleString(getLanguage())}{t(" симв.")}</span><span>UTF-8</span></footer>
    {compare && <Overlay title={t("Сравнить версии оригинала")} wide onClose={() => setCompare(null)}><div className="conflict-compare"><section><h3>{t("На диске")}</h3><pre>{compare.content}</pre></section><section><h3>{t("Ваш текст")}</h3><pre>{content}</pre></section></div><div className="modal-footer"><Button disabled={busy} onClick={() => setCompare(null)}>{t("Продолжить редактирование")}</Button><Button disabled={busy} onClick={() => { setContent(compare.content); setDisk(compare); setConflict(false); setError(''); setCompare(null); }}>{t("Принять версию с диска")}</Button><Button view="action" loading={busy} disabled={busy} onClick={() => void save(compare.hash)}>{t("Сохранить мою версию")}</Button></div></Overlay>}
  </div>;
});
