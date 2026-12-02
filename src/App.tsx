import {ArrowRight, ArrowUpRightFromSquare, ArrowsRotateRight, Check, ChevronDown, CodeCommit, FilePlus, FileText, FloppyDisk, FolderOpen, FolderPlus, Gear, LayoutColumns, Magnifier, Moon, Pencil, Plus, SquareMinus, SquareXmark, Sun, TrashBin, Xmark} from '@gravity-ui/icons';
import {Button, Icon, Loader, Select, Switch, TextInput, ThemeProvider} from '@gravity-ui/uikit';
import {useCallback, useEffect, useRef, useState} from 'react';

import {api, ApiError, query, send} from './api';
import {AttachmentDialog} from './AttachmentDialog';
import {BrandMark} from './BrandMark';
import {Breadcrumbs} from './Breadcrumbs';
import {BrowserDocument} from './BrowserDocument';
import type {BrowserDocumentHandle} from './BrowserDocument';
import {FileTree, FolderPicker, GitPanel, IconButton, Overlay, SearchPanel} from './components';
import {ContextMenu, menuPoint} from './ContextMenu';
import type {MenuItem, MenuPoint} from './ContextMenu';
import {DropFileDialog} from './DropFileDialog';
import {BROWSER_TAB, captureDroppedFile, readTextFile} from './dropped-files';
import type {DroppedFile, ExternalDocument} from './dropped-files';
import {Editor} from './Editor';
import type {EditorHandle} from './Editor';
import {EditorModeSwitch} from './EditorModeSwitch';
import {FormatTools, StartupControls} from './features';
import {FileOperationDialog} from './FileOperationDialog';
import type {FileOperation} from './FileOperationDialog';
import type {FileTreeHandle, TreeMove, TreeReveal} from './FileTree';
import {serverMessage, setLanguage, t, useLanguage} from './i18n';
import {Markdown} from './Markdown';
import {MermaidDark} from './mermaid';
import {getTheme, normalizeTheme, preferredTheme, themeCss, themes} from './themes';
import type {BufferFile, GitOperation, GitStatus, Mode, Project} from './types';
import {subscribeToProject} from './project-events';
import {CheckForUpdates, ReleaseUpdate, useReleaseOffer} from './ReleaseUpdate';
import type {ReleaseOffer} from './ReleaseUpdate';
import {APP_VERSION} from './version';
import {externalSnapshot, readWorkspace, rememberHandle, restoreHandle, writeWorkspace} from './workspace';
import type {EditorViewState, ExternalSnapshot} from './workspace';

const storage = {
  read<T,>(key: string, fallback: T): T { try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; } },
  write(key: string, value: unknown) { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} },
};
function fullFilePath(folder: string, relative: string) {
  const separator = folder.startsWith('/') ? '/' : '\\';
  const base = folder.endsWith(separator) ? folder.slice(0, -1) : folder;
  return base + separator + relative.split('/').join(separator);
}

const modKey = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
const fileName = (file: string) => file.split('/').pop() || file;
const isMarkdown = (file: string) => /\.(md|markdown)$/i.test(file);
const isDirty = (file: BufferFile) => file.content !== file.savedContent;

export function App() {
  const language = useLanguage();
  useEffect(() => {
    document.documentElement.lang = language;
    document.title = language === 'en' ? 'OrbitaMD — Local notes' : 'OrbitaMD — локальные заметки';
  }, [language]);
  const [theme, setTheme] = useState(() => normalizeTheme(storage.read('orbita-md:theme', 'system')));
  const [lightTheme, setLightTheme] = useState(() => preferredTheme('light', storage.read('orbita-md:light-theme', 'default-white')));
  const [darkTheme, setDarkTheme] = useState(() => preferredTheme('dark', storage.read('orbita-md:dark-theme', 'violet-dark')));
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  const [uiScale, setUiScale] = useState(() => { const value = storage.read<number>('orbita-md:ui-scale', 125); return [90,100,110,115,125,140,150].includes(value) ? value : 125; });
  const [scratch, setScratch] = useState('');
  const [droppedFile, setDroppedFile] = useState<DroppedFile | null>(null);
  const [draggingFile, setDraggingFile] = useState(false);
  const dropPending = useRef(false);
  const [browserDocument, setBrowserDocument] = useState<ExternalDocument | null>(null);
  const browserDocumentRef = useRef(browserDocument); browserDocumentRef.current = browserDocument;
  const browserEditorRef = useRef<BrowserDocumentHandle>(null);
  const [browserDirty, setBrowserDirty] = useState(false);
  const scratchRef = useRef(''); scratchRef.current = scratch;
  const scratchContext = useRef('');
  const [accessDialog, setAccessDialog] = useState<'open' | 'save' | null>(null);
  const [accessPath, setAccessPath] = useState('');
  const [accessError, setAccessError] = useState('');
  const [accessBusy, setAccessBusy] = useState(false);
  const [saveAsContent, setSaveAsContent] = useState('');
  const saveAsSource = useRef<{path: string; project: string} | null>(null);
  const [saveAsScratch, setSaveAsScratch] = useState(false);
  const saveAsExternal = useRef(false);
  const [deleteFile, setDeleteFile] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [fileOperation, setFileOperation] = useState<FileOperation | null>(null);
  const [treeReveal, setTreeReveal] = useState<TreeReveal>();
  const [treeMove, setTreeMove] = useState<TreeMove>();
  const fileTreeRef = useRef<FileTreeHandle>(null);
  const treeSequence = useRef(0);
  const [tabMenu, setTabMenu] = useState<{path: string; point: MenuPoint} | null>(null);
  const [linkDialog, setLinkDialog] = useState<{image: boolean; target: string; selected: boolean} | null>(null);
  const [linkText, setLinkText] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [attachment, setAttachment] = useState<{file: File; note: string; projectId: string; target: string; workspace?: string} | null>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const attachmentRef = useRef(attachment); attachmentRef.current = attachment;
  const [autoSave, setAutoSave] = useState(() => storage.read('orbita-md:autosave', true));
  const [hidden, setHidden] = useState(() => storage.read('orbita-md:hidden', false));
  const [mode, setMode] = useState<Mode>(() => storage.read('orbita-md:mode', 'live'));
  const [project, setProject] = useState<Project | null>(null);
  const projectRef = useRef(project); projectRef.current = project;
  const [projects, setProjects] = useState<Project[]>([]);
  const [ready, setReady] = useState(false);
  const [releaseOffer, setReleaseOffer] = useReleaseOffer(ready);
  const [releaseDialog, setReleaseDialog] = useState<ReleaseOffer | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(true);
  const [startupError, setStartupError] = useState('');
  const [sidebar, setSidebar] = useState<'files' | 'search' | 'git'>('files');
  const [buffers, setBuffers] = useState<BufferFile[]>([]);
  const buffersRef = useRef(buffers); buffersRef.current = buffers;
  const [active, setActive] = useState('');
  const activeRef = useRef(active); activeRef.current = active;
  const [epoch, setEpoch] = useState(0);
  const [git, setGit] = useState<GitStatus | null>(null);
  const [autoOperation, setAutoOperation] = useState<GitOperation | null>(null);
  const [gitError, setGitError] = useState('');
  const [position, setPosition] = useState({line: 1, col: 1});
  const [toast, setToast] = useState<{text: string; error: boolean; action?: {label: string; run: () => void}} | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [settings, setSettings] = useState(false);
  const [folderPicker, setFolderPicker] = useState(false);
  const [switcher, setSwitcher] = useState(false);
  const [opening, setOpening] = useState(false);
  const [fileDialog, setFileDialog] = useState<'file' | 'folder' | 'rename' | null>(null);
  const [fileInput, setFileInput] = useState('');
  const [fileError, setFileError] = useState('');
  const [fileBusy, setFileBusy] = useState(false);
  const [palette, setPalette] = useState(false);
  const [paletteText, setPaletteText] = useState('');
  const [openBusy, setOpenBusy] = useState('');
  const [closingTabs, setClosingTabs] = useState(false);
  const [downloadUrl, setDownloadUrl] = useState('');
  const editorRefs = useRef(new Map<string, EditorHandle>());
  const saving = useRef(new Map<string, Promise<boolean>>());
  const autosaveTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const previewRef = useRef<HTMLDivElement>(null);
  const views = useRef<Record<string, EditorViewState>>(Object.create(null));
  const restoringWorkspace = useRef(true);
  const workspaceContext = useRef('');
  const pendingExternalSnapshot = useRef<ExternalSnapshot | undefined>(undefined);
  const workspaceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startupExternal = useRef<Project | null>(null);
  const current = buffers.find((b) => b.path === active);
  const currentMode = current && !isMarkdown(current.path) ? 'source' : mode;
  const activeTheme = getTheme(theme === 'system' ? (systemDark ? darkTheme : lightTheme) : theme);
  const effectiveDark = activeTheme.mode === 'dark';
  function chooseTheme(id: string) {
    if (id !== 'system') {
      const selected = getTheme(id);
      if (selected.mode === 'dark') setDarkTheme(selected.id);
      else setLightTheme(selected.id);
    }
    setTheme(normalizeTheme(id));
  }
  const notify = useCallback((text: string, error = false, action?: {label: string; run: () => void}) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({text, error, action}); toastTimer.current = setTimeout(() => setToast(null), action ? 15000 : error ? 10000 : 4000);
  }, []);
  const updateBuffers = useCallback((fn: (prev: BufferFile[]) => BufferFile[]) => {
    const next = fn(buffersRef.current); buffersRef.current = next; setBuffers(next);
  }, []);
  function flushWorkspace() {
    const context = projectRef.current?.id || 'no-project';
    if (!ready || restoringWorkspace.current || workspaceContext.current !== context) return;
    writeWorkspace(context, {version: 1, tabs: buffersRef.current.map((file) => file.path), active: activeRef.current, views: views.current, external: externalSnapshot(browserDocumentRef.current) || pendingExternalSnapshot.current});
  }
  const flushWorkspaceRef = useRef(flushWorkspace); flushWorkspaceRef.current = flushWorkspace;
  function prepareAttachment(file: File, target = activeRef.current || '__scratch__') {
    if (attachmentRef.current) return;
    if (file.size > 5 * 1024 * 1024) { notify(t("Изображение больше 5 МБ."), true); return; }
    if (target === '__scratch__') { notify(t("Сначала сохраните заметку: изображение будет помещено рядом с ней."), true); return; }
    const external = target === BROWSER_TAB ? browserDocumentRef.current?.server : undefined;
    if (target === BROWSER_TAB && !external) {
      notify(t("Браузер не передаёт путь к папке этого файла. Откройте оригинал через системное окно, чтобы прикрепить изображение рядом с ним."), true, {label: t("Открыть файл"), run: () => void openStandalone()}); return;
    }
    const note = external?.singleFile || buffersRef.current.find((item) => item.path === target)?.path;
    const projectId = external?.id || projectRef.current?.id;
    if (!note || !projectId) return;
    setAttachment({file, note, projectId, target, workspace: projectRef.current?.id});
  }
  const prepareAttachmentRef = useRef(prepareAttachment); prepareAttachmentRef.current = prepareAttachment;
  async function saveAttachment(name: string, description: string) {
    if (!attachment) return;
    if (projectRef.current?.id !== attachment.workspace || !editorRefs.current.has(attachment.target)) throw new Error(t("Заметка уже закрыта. Откройте её и повторите действие."));
    const result = await api<{path: string; name: string}>(`/attachments?${query({project: attachment.projectId, note: attachment.note, name})}`, {method: 'POST', headers: {'Content-Type': 'application/octet-stream'}, body: attachment.file});
    const editor = editorRefs.current.get(attachment.target);
    if (projectRef.current?.id === attachment.workspace && editor) {
      const url = encodeURIComponent(result.name).replace(/[()]/g, (char) => `%${char.charCodeAt(0).toString(16)}`);
      editor.insert(`![${description.replace(/[\[\]\\\r\n]/g, '')}](${url})`);
      if (mode === 'read') setMode('live');
      setEpoch((value) => value + 1); notify(t("Изображение сохранено рядом с заметкой."));
    } else notify(t("Изображение сохранено: {0}. Заметка уже закрыта.", result.path), true);
  }
  function saveView(path: string, view: EditorViewState) {
    views.current[path] = view;
    if (workspaceTimer.current) clearTimeout(workspaceTimer.current);
    workspaceTimer.current = setTimeout(() => flushWorkspaceRef.current(), 250);
  }
  useEffect(() => {
    const flush = () => flushWorkspaceRef.current();
    window.addEventListener('pagehide', flush); window.addEventListener('beforeunload', flush);
    return () => { window.removeEventListener('pagehide', flush); window.removeEventListener('beforeunload', flush); if (workspaceTimer.current) clearTimeout(workspaceTimer.current); };
  }, []);
  useEffect(() => {
    let depth = 0;
    const containsFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files');
    const enter = (event: DragEvent) => { if (containsFiles(event)) { event.preventDefault(); depth++; setDraggingFile(true); } };
    const over = (event: DragEvent) => { if (containsFiles(event)) { event.preventDefault(); event.dataTransfer!.dropEffect = 'copy'; } };
    const leave = (event: DragEvent) => { if (containsFiles(event) && (--depth <= 0 || !event.relatedTarget)) { depth = 0; setDraggingFile(false); } };
    const reset = () => { depth = 0; setDraggingFile(false); };
    const drop = (event: DragEvent) => {
      if (!containsFiles(event) || !event.dataTransfer) return;
      event.preventDefault(); event.stopPropagation(); reset();
      if (restoringWorkspace.current) { notify(t("Дождитесь восстановления рабочего пространства.")); return; }
      if (dropPending.current || attachmentRef.current) { notify(t("Сначала завершите открытие предыдущего файла."), true); return; }
      const items = [...event.dataTransfer.items].filter((item) => item.kind === 'file');
      const file = items.length === 1 ? items[0].getAsFile() : null;
      if (file && /\.(png|jpe?g|gif|webp|avif|ico)$/i.test(file.name)) { prepareAttachmentRef.current(file); return; }
      dropPending.current = true;
      // Capture the browser handle during this drop event, before awaiting anything.
      void captureDroppedFile(event.dataTransfer).then(setDroppedFile).catch((error) => { dropPending.current = false; notify(error.message, true); });
    };
    window.addEventListener('dragenter', enter, true); window.addEventListener('dragover', over, true);
    window.addEventListener('dragleave', leave, true); window.addEventListener('drop', drop, true);
    window.addEventListener('blur', reset); window.addEventListener('dragend', reset);
    const paste = (event: ClipboardEvent) => {
      const file = event.clipboardData?.files[0];
      if (file?.type.startsWith('image/') && (event.target as HTMLElement)?.closest('.cm-editor')) { event.preventDefault(); event.stopPropagation(); prepareAttachmentRef.current(file); }
    };
    window.addEventListener('paste', paste, true);
    return () => {
      window.removeEventListener('dragenter', enter, true); window.removeEventListener('dragover', over, true);
      window.removeEventListener('dragleave', leave, true); window.removeEventListener('drop', drop, true);
      window.removeEventListener('blur', reset); window.removeEventListener('dragend', reset);
      window.removeEventListener('paste', paste, true);
    };
  }, [notify]);
  function closeDropDialog() { setDroppedFile(null); dropPending.current = false; }
  async function openBrowserOriginal(drop: DroppedFile & {handleKey?: string}) {
    if (!restoringWorkspace.current && !await saveAll()) return false;
    const context = projectRef.current?.id;
    const data = await readTextFile(await drop.handle!.getFile());
    const handleKey = drop.handleKey || await rememberHandle(drop.handle!);
    if (projectRef.current?.id !== context) return false;
    if (!restoringWorkspace.current) delete views.current[BROWSER_TAB];
    const document = {...drop, ...data, handleKey};
    pendingExternalSnapshot.current = undefined; browserDocumentRef.current = document;
    setBrowserDirty(false); setBrowserDocument(document);
    activeRef.current = BROWSER_TAB; setActive(BROWSER_TAB); return true;
  }
  async function openServerOriginal(item: Project, skipExternalSave = false) {
    if (!item.singleFile) throw new Error(t("Не удалось открыть отдельный файл."));
    if (!restoringWorkspace.current && !await saveAll(skipExternalSave)) return false;
    const p = projectRef.current;
    const absolute = `${item.path.replace(/\\/g, '/').replace(/\/$/, '')}/${item.singleFile}`;
    const root = p?.path.replace(/\\/g, '/').replace(/\/$/, '');
    const normalize = (value: string) => /Win/.test(navigator.platform) ? value.toLowerCase() : value;
    if (p && root && normalize(absolute).startsWith(`${normalize(root)}/`)) {
      await openFile(absolute.slice(root.length + 1)); return true;
    }
    const loaded = await api<{content: string; version: string}>(`/file?${query({project: item.id, path: item.singleFile})}`);
    if (projectRef.current?.id !== p?.id) return false;
    if (!restoringWorkspace.current) delete views.current[BROWSER_TAB];
    pendingExternalSnapshot.current = undefined;
    setBrowserDirty(false);
    const document = {file: new File([loaded.content], item.singleFile, {type: 'text/plain'}), content: loaded.content, hash: loaded.version, server: {id: item.id, path: item.path, singleFile: item.singleFile}};
    browserDocumentRef.current = document; setBrowserDocument(document);
    activeRef.current = BROWSER_TAB; setActive(BROWSER_TAB); return true;
  }
  async function importDroppedFile(name: string, content: string) {
    const p = projectRef.current;
    if (!p || p.singleFile) throw new Error(t("Откройте папку проекта для сохранения копии."));
    await send('/files', {project: p.id, path: name, content});
    if (projectRef.current?.id === p.id) { setEpoch((n) => n + 1); await openFile(name); void refreshGit(); }
    return true;
  }
  async function closeBrowserDocument() {
    if (!await browserEditorRef.current?.save()) return;
    setBrowserDocument(null); browserDocumentRef.current = null; setBrowserDirty(false);
    if (activeRef.current === BROWSER_TAB) { activeRef.current = buffersRef.current.at(-1)?.path || ''; setActive(activeRef.current); }
  }
  const refreshGit = useCallback(async () => {
    if (!project) return;
    try { const result = await api<GitStatus>(`/git?${query({project: project.id})}`); if (projectRef.current?.id === project.id) { setGit(result); setGitError(''); } }
    catch (e: any) { if (projectRef.current?.id === project.id) { setGit({available: false, branch: '', files: []}); setGitError(e.message); } }
  }, [project?.id]);

  useEffect(() => {
    void (async () => {
      try {
        const state = await api<{projects: Project[]; files: Project[]; lastProjectId: string | null}>('/projects');
        setProjects(state.projects);
        const requested = new URL(location.href).searchParams.get('project');
        const selected = [...state.projects, ...(state.files || [])].find((p) => p.id === (requested || state.lastProjectId));
        if (selected) {
          try {
            if (selected.singleFile) { startupExternal.current = selected; history.replaceState(null, '', '/'); return; }
            await send('/projects/activate', {project: selected.id});
            setProject(selected);
            history.replaceState(null, '', `/?${query({project: selected.id})}`);
          } catch (e: any) { notify(e.message, true); }
        } else if (requested) notify(t("Проект из адреса не найден. Откройте папку заново."), true);
      } catch (e: any) { setStartupError(e.message); }
      finally { setReady(true); }
    })();
  }, []);
  useEffect(() => {
    storage.write('orbita-md:ui-scale', uiScale);
    document.documentElement.style.setProperty('--ui-scale', String(uiScale / 100));
    document.documentElement.style.zoom = '';
    document.documentElement.style.fontSize = `${16 * uiScale / 100}px`;
  }, [uiScale]);
  useEffect(() => {
    const id = project?.id || 'no-project';
    let value = '';
    try { value = sessionStorage.getItem(`orbita-md:scratch:${id}`) || ''; } catch {}
    scratchContext.current = id; scratchRef.current = value; setScratch(value);
  }, [project?.id]);
  function updateScratch(value: string) {
    scratchRef.current = value; setScratch(value);
    try { sessionStorage.setItem(`orbita-md:scratch:${scratchContext.current}`, value); } catch {}
  }
  useEffect(() => { storage.write('orbita-md:theme', theme); }, [theme]);
  useEffect(() => { storage.write('orbita-md:light-theme', lightTheme); }, [lightTheme]);
  useEffect(() => { storage.write('orbita-md:dark-theme', darkTheme); }, [darkTheme]);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = () => setSystemDark(media.matches);
    media.addEventListener('change', listener); return () => media.removeEventListener('change', listener);
  }, []);
  useEffect(() => { storage.write('orbita-md:autosave', autoSave); }, [autoSave]);
  useEffect(() => { storage.write('orbita-md:hidden', hidden); }, [hidden]);
  useEffect(() => { storage.write('orbita-md:mode', mode); }, [mode]);

  function activateTab(file: string) {
    activeRef.current = file; setActive(file);
    const buffer = buffersRef.current.find((item) => item.path === file);
    const head = Math.min(views.current[file]?.head || 0, buffer?.content.length || 0);
    const before = buffer?.content.slice(0, head) || '';
    const parts = before.split('\n'); setPosition({line: parts.length, col: (parts.at(-1)?.length || 0) + 1});
  }
  async function openFile(file: string, line?: number, quiet = false) {
    const p = projectRef.current; if (!p) return false;
    let existing = buffersRef.current.find((b) => b.path === file);
    if (!existing) {
      setOpenBusy(file);
      try {
        const loaded = await api<{content: string; version: string}>(`/file?${query({project: p.id, path: file})}`);
        if (projectRef.current?.id !== p.id) return false;
        let draft: {content: string; version: string} | null = null;
        try { draft = JSON.parse(sessionStorage.getItem(`orbita-md:draft:${p.id}:${file}`) || 'null'); } catch {}
        existing = {path: file, ...loaded, savedContent: loaded.content};
        if (draft && draft.content !== loaded.content) {
          existing.content = draft.content; existing.conflict = draft.version !== loaded.version;
          notify(existing.conflict ? t("Восстановлен черновик. Файл на диске тоже изменился — сравните версии.") : t("Восстановлен несохранённый черновик."));
        }
        updateBuffers((prev) => prev.some((b) => b.path === file) ? prev : [...prev, existing!]);
      } catch (e: any) { if (!quiet) notify(e.message, true); return false; }
      finally { setOpenBusy(''); }
    }
    activateTab(file);
    if (line) {
      if (mode === 'read') setMode('source');
      setTimeout(() => editorRefs.current.get(file)?.focusLine(line), 100);
    }
    return true;
  }
  const openFileRef = useRef(openFile); openFileRef.current = openFile;

  useEffect(() => {
    if (!ready) return;
    restoringWorkspace.current = true; setWorkspaceLoading(true);
    const context = project?.id || 'no-project'; workspaceContext.current = context;
    const snapshot = readWorkspace(context); views.current = snapshot.views;
    pendingExternalSnapshot.current = undefined;
    updateBuffers(() => []); setActive(''); activeRef.current = ''; setGit(null); setAutoOperation(null); setGitError(''); setEpoch((n) => n + 1);
    setBrowserDocument(null); browserDocumentRef.current = null; setBrowserDirty(false);
    setPosition({line: 1, col: 1});
    for (const timer of autosaveTimers.current.values()) clearTimeout(timer);
    autosaveTimers.current.clear();
    if (project) void refreshGit();
    let stopped = false;
    void (async () => {
      const skipped: string[] = [];
      try {
        if (project) for (const file of snapshot.tabs) { if (stopped) return; if (!await openFileRef.current(file, undefined, true)) skipped.push(file); }
        if (stopped) return;
        const external = snapshot.external;
        if (external?.kind === 'server') {
          try { await openServerOriginal(external); } catch { skipped.push(external.name); }
        } else if (external?.kind === 'browser') {
          const handle = await restoreHandle(external.key);
          if (stopped) return;
          if (!handle) skipped.push(external.name);
          else if (await handle.queryPermission({mode: 'readwrite'}) === 'granted') {
            try { const file = await handle.getFile(); await openBrowserOriginal({file, handle, ...await readTextFile(file), handleKey: external.key}); } catch { skipped.push(external.name); }
          } else {
            pendingExternalSnapshot.current = external;
            notify(t("Для восстановления внешнего файла нужно разрешение браузера."), false, {label: t("Разрешить доступ"), run: () => {
              if (workspaceContext.current !== context) return;
              void handle.requestPermission({mode: 'readwrite'}).then(async (permission) => {
                if (permission !== 'granted' || workspaceContext.current !== context) return;
                const file = await handle.getFile();
                if (workspaceContext.current !== context) return;
                await openBrowserOriginal({file, handle, ...await readTextFile(file), handleKey: external.key});
              }).catch((e) => notify(e.message, true));
            }});
          }
        }
        if (stopped) return;
        const startup = startupExternal.current; startupExternal.current = null;
        if (startup) { try { await openServerOriginal(startup); } catch { skipped.push(startup.name); } }
        else {
          const desired = snapshot.active;
          const exists = buffersRef.current.some((file) => file.path === desired) || (desired === BROWSER_TAB && !!browserDocumentRef.current);
          activeRef.current = !desired ? '' : exists ? desired : buffersRef.current.at(-1)?.path || (browserDocumentRef.current ? BROWSER_TAB : '');
          setActive(activeRef.current);
        }
        if (skipped.length) notify(t("Недоступные файлы пропущены: {0}{1}", skipped.slice(0, 3).join(', '), skipped.length > 3 ? '…' : ''), true);
      } catch (e: any) { notify(e.message, true); }
      finally {
        if (!stopped) { restoringWorkspace.current = false; setWorkspaceLoading(false); flushWorkspaceRef.current(); }
      }
    })();
    return () => { stopped = true; };
  }, [project?.id, ready]);
  useEffect(() => {
    if (!ready || restoringWorkspace.current) return;
    flushWorkspaceRef.current();
    if (!project) return;
    storage.write(`orbita-md:tabs:${project.id}`, buffers.map((b) => b.path));
    storage.write(`orbita-md:active:${project.id}`, active === BROWSER_TAB ? '' : active);
    for (const b of buffers) {
      const key = `orbita-md:draft:${project.id}:${b.path}`;
      try { if (isDirty(b)) sessionStorage.setItem(key, JSON.stringify({content: b.content, version: b.version})); else sessionStorage.removeItem(key); } catch {}
    }
  }, [buffers, active, browserDocument, project?.id, ready]);

  async function saveFile(file: string): Promise<boolean> {
    const p = projectRef.current;
    if (!file) { saveScratchRef.current(); return false; }
    if (!p) return false;
    if (saving.current.has(file)) {
      if (!await saving.current.get(file)) return false;
      return saveFile(file);
    }
    const b = buffersRef.current.find((item) => item.path === file);
    if (!b || !isDirty(b)) return true;
    if (b.conflict) { notify(t("Сначала разрешите конфликт версий файла."), true); return false; }
    updateBuffers((prev) => prev.map((item) => item.path === file ? {...item, saving: true, error: undefined} : item));
    const request = (async () => {
      try {
        const result = await send<{version: string}>('/file', {project: p.id, path: file, content: b.content, version: b.version}, 'PUT');
        if (projectRef.current?.id === p.id) updateBuffers((prev) => prev.map((item) => item.path === file ? {...item, savedContent: b.content, version: result.version, saving: false, error: undefined} : item));
        return true;
      } catch (e: any) {
        if (projectRef.current?.id === p.id) updateBuffers((prev) => prev.map((item) => item.path === file ? {...item, saving: false, conflict: e instanceof ApiError && e.status === 409, error: e.message} : item));
        notify(e.message, true); return false;
      } finally { saving.current.delete(file); }
    })();
    saving.current.set(file, request);
    return request;
  }
  const saveFileRef = useRef(saveFile); saveFileRef.current = saveFile;
  async function saveAll(skipExternal = false) {
    if (!skipExternal && browserDocumentRef.current && !await browserEditorRef.current?.save()) return false;
    for (const b of [...buffersRef.current]) if (!await saveFile(b.path)) return false;
    // Include input made while an earlier file was being saved.
    if (buffersRef.current.some(isDirty) || (!skipExternal && browserEditorRef.current?.dirty())) { notify(t("Завершите ввод и повторите действие."), true); return false; }
    return true;
  }
  useEffect(() => {
    for (const timer of autosaveTimers.current.values()) clearTimeout(timer);
    autosaveTimers.current.clear();
    if (!autoSave) return;
    for (const b of buffers) if (isDirty(b) && !b.saving && !b.conflict && !b.error) {
      autosaveTimers.current.set(b.path, setTimeout(() => void saveFileRef.current(b.path), 850));
    }
    return () => { for (const timer of autosaveTimers.current.values()) clearTimeout(timer); };
  }, [buffers, autoSave]);
  useEffect(() => {
    const listener = (e: BeforeUnloadEvent) => { if (buffersRef.current.some(isDirty) || scratchRef.current.trim()) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', listener); return () => window.removeEventListener('beforeunload', listener);
  }, []);

  async function syncFile(file: string) {
    const p = projectRef.current; if (!p) return;
    try {
      const data = await api<{content: string; version: string}>(`/file?${query({project: p.id, path: file})}`);
      if (projectRef.current?.id !== p.id) return;
      updateBuffers((prev) => prev.map((b) => {
        if (b.path !== file || b.saving || b.version === data.version) return b;
        if (data.content === b.content) return {...b, version: data.version, savedContent: data.content, conflict: false, error: undefined};
        if (isDirty(b)) return {...b, conflict: true};
        return {...b, content: data.content, savedContent: data.content, version: data.version, conflict: false, error: undefined};
      }));
    } catch (e: any) {
      if (e.status === 404 && projectRef.current?.id === p.id) updateBuffers((prev) => prev.map((b) => b.path === file ? {...b, conflict: true, error: t("Файл удалён или перемещён извне. Скопируйте текст в новый файл.")} : b));
    }
  }
  const syncFileRef = useRef(syncFile); syncFileRef.current = syncFile;
  function applyMove(from: string, to: string) {
    const p = projectRef.current; if (!p) return;
    const mapPath = (value: string) => value === from || value.startsWith(`${from}/`) ? to + value.slice(from.length) : value;
    views.current = Object.fromEntries(Object.entries(views.current).map(([path, state]) => [mapPath(path), state]));
    updateBuffers((prev) => prev.map((file) => {
      const next = mapPath(file.path); if (next === file.path) return file;
      try {
        const oldKey = `orbita-md:draft:${p.id}:${file.path}`; const draft = sessionStorage.getItem(oldKey);
        if (draft) sessionStorage.setItem(`orbita-md:draft:${p.id}:${next}`, draft);
        sessionStorage.removeItem(oldKey);
      } catch {}
      return {...file, path: next, conflict: false, error: undefined};
    }));
    activeRef.current = mapPath(activeRef.current); setActive(activeRef.current);
    setTreeMove({from, to, sequence: ++treeSequence.current});
    setTreeReveal({path: to.split('/').slice(0, -1).join('/'), sequence: ++treeSequence.current});
    setEpoch((value) => value + 1);
  }
  const applyMoveRef = useRef(applyMove); applyMoveRef.current = applyMove;
  async function moveItem(from: string, to: string) {
    const p = projectRef.current; if (!p) throw new Error(t("Сначала откройте проект."));
    if (!await saveAll()) throw new Error(t("Сначала сохраните открытые файлы и разрешите конфликты."));
    const result = await send('/files/move', {project: p.id, from, to});
    if (projectRef.current?.id === p.id) { applyMoveRef.current(result.from, result.to); void refreshGit(); }
    notify(t("Путь обновлён."));
  }
  async function revealItem(path: string, context = projectRef.current) {
    if (!context) return;
    try { await send('/reveal', {project: context.id, path}); }
    catch (e: any) { notify(e.message, true); }
  }
  function revealFolder(path: string) { setSidebar('files'); setTreeReveal({path, sequence: ++treeSequence.current}); }
  useEffect(() => {
    if (!project) return;
    let treeTimer: ReturnType<typeof setTimeout>;
    const unsubscribe = subscribeToProject(project.id, (change) => {
      if (change.kind === 'git-progress') {
        if (['auto-commit', 'auto-pull'].includes(change.action) && projectRef.current?.id === project.id) {
          setAutoOperation(change);
          if (change.error) notify(`${change.action === 'auto-pull' ? t("Автопулл") : t("Автокоммит")}: ${serverMessage(change.error)}`, true);
        }
        return;
      }
      if (change.kind === 'git-settings') { void refreshGit(); return; }
      if (change.kind === 'move') { applyMoveRef.current(change.from, change.to); void refreshGit(); return; }
      if (change.kind === 'watch-error') { notify(t("Не удалось наблюдать за папкой. Обновляйте дерево вручную."), true); return; }
      if (change.path?.includes('.orbita-md-') || change.path?.includes('.folio-')) return;
      if (change.path && buffersRef.current.some((b) => b.path === change.path)) void syncFileRef.current(change.path);
      if (change.kind === 'branch-change') void afterBranchChangeRef.current().catch((error) => notify(error.message, true));
      else if (change.kind === 'git') buffersRef.current.forEach((b) => void syncFileRef.current(b.path));
      clearTimeout(treeTimer); treeTimer = setTimeout(() => { setEpoch((n) => n + 1); void refreshGit(); }, 400);
    });
    const onFocus = () => { void refreshGit(); buffersRef.current.forEach((b) => void syncFileRef.current(b.path)); };
    const poll = setInterval(() => { if (!document.hidden) void refreshGit(); }, 15000);
    window.addEventListener('focus', onFocus);
    return () => { unsubscribe(); clearTimeout(treeTimer); clearInterval(poll); window.removeEventListener('focus', onFocus); };
  }, [project?.id]);

  async function selectProject(p: Project) {
    if (!await saveAll()) return false;
    flushWorkspaceRef.current();
    await send('/projects/activate', {project: p.id});
    history.pushState(null, '', `/?${query({project: p.id})}`);
    setProject(p); setSwitcher(false); setSidebar('files');
    const state = await api('/projects'); setProjects(state.projects);
    return true;
  }
  async function pickFolder(path?: string) {
    if (!await saveAll()) return;
    setOpening(true);
    try {
      const result = await send('/projects/open', path ? {path} : {native: true});
      if (result.cancelled) return;
      await selectProject(result); setFolderPicker(false);
    } catch (e: any) {
      if (e.fallback) setFolderPicker(true);
      else notify(e.message, true);
    } finally { setOpening(false); }
  }
  async function openDemo() {
    try {
      if (!await saveAll()) return;
      const p = await send<Project>('/projects/demo', {});
      storage.write(`orbita-md:tabs:${p.id}`, ['Welcome.md']);
      storage.write(`orbita-md:active:${p.id}`, 'Welcome.md');
      await selectProject(p);
      if (p.id === project?.id) await openFile('Welcome.md');
    } catch (e: any) { notify(e.message, true); }
  }
  useEffect(() => {
    const listener = () => {
      const id = new URL(location.href).searchParams.get('project');
      const p = projects.find((item) => item.id === id);
      if (p && p.id !== projectRef.current?.id) void (async () => { if (await saveAll()) { flushWorkspaceRef.current(); setProject(p); await send('/projects/activate', {project: p.id}); } else history.pushState(null, '', `/?${query({project: projectRef.current!.id})}`); })();
    };
    window.addEventListener('popstate', listener); return () => window.removeEventListener('popstate', listener);
  }, [projects]);
  async function closeFile(file: string) {
    if (!await saveFile(file)) return;
    const remaining = buffersRef.current.filter((b) => b.path !== file);
    updateBuffers(() => remaining);
    if (activeRef.current === file) { const next = remaining.at(-1)?.path || (browserDocumentRef.current ? BROWSER_TAB : ''); activeRef.current = next; setActive(next); }
  }
  async function closeAllTabs() {
    pendingExternalSnapshot.current = undefined;
    await closeTabs([...buffersRef.current.map((file) => file.path), ...(browserDocumentRef.current ? [BROWSER_TAB] : [])]);
  }
  async function closeTabs(paths: string[]) {
    if (closingTabs) return;
    const projectId = projectRef.current?.id;
    setClosingTabs(true);
    try {
      for (const path of paths) {
        if (path === BROWSER_TAB ? !await browserEditorRef.current?.save() : !await saveFile(path)) return;
      }
      if (projectRef.current?.id !== projectId) return;
      for (const path of paths) { try { sessionStorage.removeItem(`orbita-md:draft:${projectId}:${path}`); } catch {} }
      updateBuffers((prev) => prev.filter((file) => !paths.includes(file.path)));
      if (paths.includes(BROWSER_TAB)) { setBrowserDocument(null); browserDocumentRef.current = null; setBrowserDirty(false); }
      if (paths.includes(activeRef.current)) { activeRef.current = buffersRef.current.at(-1)?.path || (browserDocumentRef.current ? BROWSER_TAB : ''); setActive(activeRef.current); }
      setPosition({line: 1, col: 1});
    } finally { setClosingTabs(false); }
  }
  function showFileDialog(kind: 'file' | 'folder' | 'rename', parent?: string) {
    if (kind === 'file' && (!projectRef.current || projectRef.current.singleFile)) { beginSaveAs(scratchRef.current, true); return; }
    setFileDialog(kind); setFileError('');
    setFileInput(parent !== undefined ? (parent ? `${parent}/` : '') : kind === 'rename' ? active : active.includes('/') ? active.slice(0, active.lastIndexOf('/') + 1) : '');
  }
  async function submitFile() {
    if (!project || !fileInput.trim()) return;
    setFileBusy(true); setFileError('');
    try {
      if (fileDialog === 'rename') {
        if (!await saveAll()) return;
        await send('/rename', {project: project.id, from: active, to: fileInput.trim()});
        const old = active;
        updateBuffers((prev) => prev.filter((b) => b.path !== old));
        sessionStorage.removeItem(`orbita-md:draft:${project.id}:${old}`);
        await openFile(fileInput.trim());
      } else {
        let name = fileInput.trim();
        if (fileDialog === 'file' && !fileName(name).includes('.')) name += '.md';
        const draft = !current && fileDialog === 'file' ? scratchRef.current : '';
        await send('/files', {project: project.id, path: name, directory: fileDialog === 'folder', content: draft});
        if (draft && scratchRef.current === draft) updateScratch('');
        if (fileDialog === 'file') await openFile(name);
      }
      setFileDialog(null); setEpoch((n) => n + 1); void refreshGit();
    } catch (e: any) { setFileError(e.message); } finally { setFileBusy(false); }
  }
  function beginSaveAs(content: string, isScratch = false) {
    saveAsExternal.current = !isScratch && activeRef.current === BROWSER_TAB;
    saveAsSource.current = !isScratch && current && project ? {path: current.path, project: project.id} : null;
    setSaveAsContent(content); setSaveAsScratch(isScratch); setAccessPath(project ? t("{0}/Новая заметка.md", project.path.replace(/\\/g, '/')) : ''); setAccessError(''); setAccessDialog('save');
  }
  function saveScratch() {
    if (project && !project.singleFile) showFileDialog('file');
    else beginSaveAs(scratchRef.current, true);
  }
  const saveScratchRef = useRef(saveScratch); saveScratchRef.current = saveScratch;
  async function openStandalone(input?: string, native = true) {
    if (accessBusy || opening) return;
    if (!await saveAll()) return;
    setAccessBusy(true); setAccessError('');
    try {
      const result = await send('/files/open', input ? {path: input} : {native});
      if (result.cancelled) return;
      if (await openServerOriginal(result)) setAccessDialog(null);
    } catch (e: any) { if (e.fallback) { setAccessPath(''); setAccessError(e.message); setAccessDialog('open'); } else { setAccessError(e.message); notify(e.message, true); } }
    finally { setAccessBusy(false); }
  }
  async function submitAccess() {
    if (accessDialog === 'open') { await openStandalone(accessPath, false); return; }
    setAccessBusy(true); setAccessError('');
    try {
      const result = await send<Project>('/files/save-as', {path: accessPath, content: saveAsContent});
      if (saveAsScratch && scratchRef.current === saveAsContent) updateScratch('');
      const source = saveAsSource.current;
      if (source && source.project === projectRef.current?.id) {
        updateBuffers((prev) => prev.filter((b) => b.path !== source.path));
        try { sessionStorage.removeItem(`orbita-md:draft:${source.project}:${source.path}`); } catch {}
      }
      if (saveAsExternal.current) {
        setBrowserDocument(null); browserDocumentRef.current = null; setBrowserDirty(false);
      }
      if (await openServerOriginal(result, saveAsExternal.current)) setAccessDialog(null);
    } catch (e: any) { setAccessError(e.message); }
    finally { setAccessBusy(false); }
  }
  async function trashCurrent() {
    const p = projectRef.current; const relative = deleteFile; if (!p || !relative) return;
    setDeleteBusy(true);
    try {
      if (!await saveFile(relative)) return;
      const file = buffersRef.current.find((b) => b.path === relative) || await api<{version: string}>(`/file/version?${query({project: p.id, path: relative})}`);
      await send('/files/trash', {project: p.id, path: relative, version: file.version});
      updateBuffers((prev) => prev.filter((b) => b.path !== relative));
      try { sessionStorage.removeItem(`orbita-md:draft:${p.id}:${relative}`); } catch {}
      if (activeRef.current === relative) { const next = buffersRef.current.at(-1)?.path || ''; activeRef.current = next; setActive(next); }
      setDeleteFile(null); setEpoch((n) => n + 1); void refreshGit();
      notify(t("Файл перемещён в системную корзину. Восстановить его можно через системный проводник."));
    } catch (e: any) { notify(e.message, true); }
    finally { setDeleteBusy(false); }
  }
  async function afterBranchChange() {
    const p = projectRef.current; if (!p) return;
    for (const file of [...buffersRef.current]) {
      try {
        await api(`/file/version?${query({project: p.id, path: file.path})}`);
        if (projectRef.current?.id !== p.id) return;
        await syncFile(file.path);
      } catch (error: any) {
        if (projectRef.current?.id !== p.id) return;
        if (error.status !== 404) throw error;
        const current = buffersRef.current.find((buffer) => buffer.path === file.path);
        if (current && (isDirty(current) || current.saving)) { await syncFile(file.path); continue; }
        updateBuffers((buffers) => buffers.filter((buffer) => buffer.path !== file.path));
        try { sessionStorage.removeItem(`orbita-md:draft:${p.id}:${file.path}`); } catch {}
      }
    }
    if (!buffersRef.current.some((file) => file.path === activeRef.current) && activeRef.current !== BROWSER_TAB) {
      activeRef.current = buffersRef.current.at(-1)?.path || ''; setActive(activeRef.current);
    }
    setEpoch((value) => value + 1);
  }
  const afterBranchChangeRef = useRef(afterBranchChange); afterBranchChangeRef.current = afterBranchChange;
  async function afterDiscard(paths: string[]) {
    for (const relative of paths) {
      try { await api(`/file?${query({project: projectRef.current!.id, path: relative})}`); await syncFile(relative); }
      catch (e: any) { if (e.status === 404) { updateBuffers((prev) => prev.filter((b) => b.path !== relative)); try { sessionStorage.removeItem(`orbita-md:draft:${projectRef.current!.id}:${relative}`); } catch {} } }
    }
    if (!buffersRef.current.some((b) => b.path === activeRef.current)) { activeRef.current = buffersRef.current.at(-1)?.path || ''; setActive(activeRef.current); }
    setEpoch((n) => n + 1);
  }
  function insertLink(image: boolean) {
    const target = activeRef.current || '__scratch__';
    const selected = editorRefs.current.get(target)?.selectedText() || '';
    setLinkDialog({image, target, selected: !!selected}); setLinkText(selected); setLinkUrl('');
  }
  function applyLink() {
    if (!linkDialog || !linkUrl.trim()) return;
    const url = linkUrl.trim().replace(/[()\s]/g, (char) => encodeURIComponent(char));
    const editor = editorRefs.current.get(linkDialog.target);
    if (linkDialog.selected) editor?.wrap(linkDialog.image ? '![' : '[', `](${url})`);
    else editor?.wrap(`${linkDialog.image ? '!' : ''}[${(linkText || (linkDialog.image ? t("Изображение") : t("Ссылка"))).replace(/[\[\]]/g, '')}](${url})`);
    setLinkDialog(null);
  }
  async function resolveConflict() {
    if (!current || !project) return;
    try {
      const latest = await api(`/file?${query({project: project.id, path: current.path})}`);
      setConflictCompare({path: current.path, disk: latest.content, version: latest.version});
    } catch (e: any) { notify(e.message, true); }
  }
  const [conflictCompare, setConflictCompare] = useState<{path: string; disk: string; version: string} | null>(null);
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (restoringWorkspace.current || event.defaultPrevented || event.altKey || !(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (key === 's' && event.shiftKey) { event.preventDefault(); if (activeRef.current === BROWSER_TAB && browserEditorRef.current) { beginSaveAs(browserEditorRef.current.content()); return; } if (buffersRef.current.find((b) => b.path === activeRef.current)) beginSaveAs(buffersRef.current.find((b) => b.path === activeRef.current)!.content); else saveScratchRef.current(); return; }
      if (key === 'o' && event.shiftKey) { event.preventDefault(); void openStandalone(); return; }
      if (key === 'f' && event.shiftKey) { event.preventDefault(); setSidebar('search'); return; }
      if (event.shiftKey) return;
      if (key === 's') { event.preventDefault(); if (activeRef.current === BROWSER_TAB) { void browserEditorRef.current?.save(); return; } if (activeRef.current) void saveFileRef.current(activeRef.current); else saveScratchRef.current(); }
      if (key === 'k' || key === 'p') { event.preventDefault(); setPalette((v) => !v); setPaletteText(''); }
      if (key === 'o') { event.preventDefault(); void pickFolder(); }
    };
    window.addEventListener('keydown', listener); return () => window.removeEventListener('keydown', listener);
  }, []);
  function downloadDraft() {
    if (!current) return;
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    const url = URL.createObjectURL(new Blob([current.content], {type: 'text/plain;charset=utf-8'}));
    setDownloadUrl(url); const a = document.createElement('a'); a.href = url; a.download = fileName(current.path); a.click();
  }
  const tabPaths = [...buffers.map((file) => file.path), ...(browserDocument ? [BROWSER_TAB] : [])];
  const tabIndex = tabMenu ? tabPaths.indexOf(tabMenu.path) : -1;
  const tabOwner = tabMenu?.path === BROWSER_TAB ? browserDocument?.server : project;
  const tabRelativePath = tabMenu?.path === BROWSER_TAB ? browserDocument?.server?.singleFile : tabMenu?.path;
  const tabFullPath = tabOwner && tabRelativePath ? fullFilePath(tabOwner.path, tabRelativePath) : '';
  async function copyTabPath() {
    try { await navigator.clipboard.writeText(tabFullPath); notify(t("Путь скопирован")); }
    catch { notify(t("Не удалось скопировать путь. Проверьте доступ браузера к буферу обмена."), true); }
  }
  const tabContext: MenuItem[] = tabMenu ? [
    {label: t("Закрыть вкладку"), disabled: closingTabs, action: () => void closeTabs([tabMenu.path])},
    {label: t("Закрыть вкладки справа"), disabled: closingTabs || tabIndex === tabPaths.length - 1, action: () => void closeTabs(tabPaths.slice(tabIndex + 1))},
    {label: t("Закрыть остальные вкладки"), disabled: closingTabs || tabPaths.length < 2, action: () => void closeTabs(tabPaths.filter((path) => path !== tabMenu.path))},
    {label: t("Закрыть все вкладки"), disabled: closingTabs, action: () => void closeAllTabs()},
    {label: t("Скопировать путь"), separator: true, disabled: !tabFullPath, action: () => void copyTabPath()},
    {label: t("Показать в системном проводнике"), disabled: tabMenu.path === BROWSER_TAB && !browserDocument?.server, action: () => {
      if (tabMenu.path === BROWSER_TAB && browserDocument?.server) void revealItem(browserDocument.server.singleFile, {...browserDocument.server, name: browserDocument.file.name});
      else void revealItem(tabMenu.path);
    }},
  ] : [];
  const commands = [
    {label: t("Открыть файл"), hint: `${modKey} ⇧ O`, action: () => void openStandalone(), icon: FileText},
    {label: t("Открыть файл по пути…"), hint: '', action: () => { setAccessPath(''); setAccessError(''); setAccessDialog('open'); }, icon: FileText},
    {label: t("Открыть папку"), hint: `${modKey} O`, action: () => void pickFolder(), icon: FolderOpen},
    {label: t("Новая заметка"), hint: '', action: () => { activeRef.current = ''; setActive(''); }, icon: FilePlus},
    {label: t("Новая папка"), hint: '', action: () => showFileDialog('folder'), icon: FolderPlus},
    {label: t("Найти в файлах"), hint: `${modKey} ⇧ F`, action: () => setSidebar('search'), icon: Magnifier},
    {label: t("Открыть Git"), hint: '', action: () => setSidebar('git'), icon: CodeCommit},
    {label: 'Live Preview', hint: '', action: () => setMode('live'), icon: Pencil},
    {label: t("Markdown и превью"), hint: '', action: () => setMode('split'), icon: LayoutColumns},
    {label: t("Настройки"), hint: '', action: () => setSettings(true), icon: Gear},
  ].filter((c) => c.label.toLocaleLowerCase().includes(paletteText.toLocaleLowerCase()));

  return <ThemeProvider theme={activeTheme.mode} rootClassName={`orbita-md-theme-${activeTheme.id}`} lang={language}><MermaidDark.Provider value={activeTheme.mode === 'dark'}><style>{themeCss}</style><div className={`app ${uiScale > 125 ? 'ui-scale-large' : ''}`} data-theme={activeTheme.id}>
    <input hidden type="file" ref={imageInput} accept=".png,.jpg,.jpeg,.gif,.webp,.avif,.ico" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) { prepareAttachmentRef.current(file, linkDialog?.target); setLinkDialog(null); } event.currentTarget.value = ''; }} />
    <header className="topbar"><button className="brand" onClick={() => setSwitcher(!switcher)} title={t("Проекты OrbitaMD")}><BrandMark /><span>orbita<span className="brand-md">MD</span></span></button><span className="topbar-divider" /><span className="topbar-caption">{t("Ваши файлы. Ваше пространство.")}</span><div className="topbar-spacer" />{releaseOffer && <Button view="flat" size="s" onClick={() => setReleaseDialog(releaseOffer)}>{t("Доступна v")}{releaseOffer.version}</Button>}<button className="command-trigger" onClick={() => { setPaletteText(''); setPalette(true); }}><Icon data={Magnifier} size={15} /><span>{t("Команды")}</span><kbd>{modKey} K</kbd></button><span className="local-badge"><span className="dot green" />{t(" Локально")}</span><IconButton icon={effectiveDark ? Sun : Moon} label={t("Переключить на {0}", getTheme(effectiveDark ? lightTheme : darkTheme).name)} onClick={() => chooseTheme(effectiveDark ? lightTheme : darkTheme)} /><Button view="flat" loading={accessBusy} disabled={!ready || workspaceLoading || !!startupError || opening || accessBusy} onClick={() => void openStandalone()}><Icon data={FileText} size={16} />{t("Открыть файл")}</Button><Button view="outlined" loading={opening} onClick={() => void pickFolder()} disabled={!ready || workspaceLoading || !!startupError || accessBusy}><Icon data={FolderOpen} size={16} />{t("Открыть")}</Button></header>
    {!ready || workspaceLoading ? <div className="startup"><Loader size="m" /><p>{t("Открываем ваше пространство…")}</p></div> : startupError ? <div className="startup"><h2>{t("Не удалось связаться с сервером")}</h2><p>{startupError}</p><Button onClick={() => location.reload()}>{t("Повторить")}</Button></div> : <div className="app-body">
      <nav className="activity-rail" aria-label={t("Разделы")}><IconButton icon={FolderOpen} label={t("Файлы")} active={sidebar === 'files'} onClick={() => setSidebar('files')} /><IconButton icon={Magnifier} label={t("Поиск")} active={sidebar === 'search'} onClick={() => setSidebar('search')} /><div className="rail-git"><IconButton icon={CodeCommit} label="Git" active={sidebar === 'git'} onClick={() => setSidebar('git')} />{!!git?.files.length && <span className="rail-count">{git.files.length}</span>}</div><div className="rail-spacer" /><IconButton icon={Gear} label={t("Настройки")} onClick={() => setSettings(true)} /><div className="rail-footer"><div className="rail-avatar">{t("Я")}</div><div className="rail-version" aria-label={t("Версия OrbitaMD {0}", APP_VERSION)} title={`OrbitaMD ${APP_VERSION}`}><span>v{APP_VERSION}</span></div></div></nav>
      <aside className="sidebar"><div className="project-selector"><button onClick={() => setSwitcher(!switcher)}><span className="project-icon"><Icon data={FolderOpen} size={18} /></span><span><strong>{project?.name || t("Моё пространство")}</strong><small>{project ? (project.singleFile ? t("Отдельный файл") : t("Локальная папка")) : t("Выберите папку для работы")}</small></span><Icon data={ChevronDown} size={14} /></button></div>
        <div className="sidebar-heading"><span>{sidebar === 'files' ? t("ПРОВОДНИК") : sidebar === 'search' ? t("ПОИСК") : t("КОНТРОЛЬ ВЕРСИЙ")}</span>{openBusy && <Loader size="s" />}<div>{sidebar === 'files' && project && !project.singleFile && <><IconButton icon={FilePlus} label={t("Новая заметка")} onClick={() => showFileDialog('file')} /><IconButton icon={FolderPlus} label={t("Новая папка")} onClick={() => showFileDialog('folder')} /><IconButton icon={SquareMinus} label={t("Свернуть все папки")} onClick={() => fileTreeRef.current?.collapseAll()} /><IconButton icon={ArrowsRotateRight} label={t("Обновить файлы")} onClick={() => { setEpoch((n) => n + 1); void refreshGit(); }} /></>}</div></div>
        <div className="sidebar-content">{!project ? <div className="sidebar-empty"><Icon data={FolderOpen} size={30} /><h3>{t("Здесь будут ваши файлы")}</h3><p>{t("Откройте папку или попробуйте пример.")}</p><Button view="flat-action" onClick={() => void openDemo()}>{t("Открыть пример ")}<Icon data={ArrowRight} size={14} /></Button></div> : sidebar === 'files' ? <FileTree ref={fileTreeRef} key={project.id} project={project} active={active} epoch={epoch} hidden={hidden} status={git || undefined} onOpen={(p) => void openFile(p)} onDelete={setDeleteFile} onOperation={(entry, kind) => setFileOperation({entry, kind})} onMove={(from, to) => void moveItem(from, to).catch((e) => notify(e.message, true))} onReveal={(path) => void revealItem(path)} onCreate={showFileDialog} reveal={treeReveal} move={treeMove} /> : sidebar === 'search' && project.singleFile ? <div className="sidebar-note">{t("Для поиска в открытом файле нажмите ")}{modKey}{t(" F. Поиск по папке доступен в проекте.")}</div> : sidebar === 'search' ? <SearchPanel key={project.id} project={project} onOpen={(p, l) => void openFile(p, l)} /> : <>{gitError && <div className="sidebar-note error-text">{gitError}</div>}<GitPanel key={project.id} project={project} status={git} autoOperation={autoOperation} refresh={refreshGit} beforeAction={saveAll} onOpen={(p) => void openFile(p)} onDiscard={afterDiscard} onBranchChange={afterBranchChange} notify={notify} /></>}</div>
        <div className="sidebar-bottom"><span className="dot" /><span title={project?.path}>{project?.path || t("Всё хранится на вашем компьютере")}</span></div>
      </aside>
      <main className="workspace">{(buffers.length > 0 || browserDocument) && <div className="file-tabs"><div className="close-all-tabs"><IconButton icon={SquareXmark} label={t("Закрыть все вкладки")} disabled={closingTabs} loading={closingTabs} onClick={() => void closeAllTabs()} /></div>{buffers.map((b) => <div className={`file-tab ${active === b.path ? 'active' : ''}`} key={b.path} onContextMenu={(event) => { event.preventDefault(); setTabMenu({path: b.path, point: menuPoint(event)}); }}><button className="file-tab-label" onClick={() => activateTab(b.path)} title={b.path}><Icon data={FileText} size={15} /><span>{fileName(b.path)}</span>{(isDirty(b) || b.conflict) && <span className={`dot ${b.conflict ? 'danger' : ''}`} />}</button><button className="close-tab" onClick={() => void closeFile(b.path)} title={t("Сохранить и закрыть")} aria-label={t("Закрыть {0}", fileName(b.path))}><Icon data={Xmark} size={12} /></button></div>)}{browserDocument && <div className={`file-tab external-tab ${active === BROWSER_TAB ? 'active' : ''}`} onContextMenu={(event) => { event.preventDefault(); setTabMenu({path: BROWSER_TAB, point: menuPoint(event)}); }}><button className="file-tab-label" onClick={() => { activeRef.current = BROWSER_TAB; setActive(BROWSER_TAB); }} title={browserDocument.server ? fullFilePath(browserDocument.server.path, browserDocument.server.singleFile) : t("Внешний файл · доступ через браузер")}><Icon data={FileText} size={15} /><span>{browserDocument.file.name}</span><small className="external-label">{t("Внешний")}</small>{browserDirty && <span className="dot" />}</button><button className="close-tab" onClick={() => void closeBrowserDocument()} title={t("Сохранить и закрыть")} aria-label={t("Закрыть оригинал {0}", browserDocument.file.name)}><Icon data={Xmark} size={12} /></button></div>}<IconButton icon={Plus} label={t("Новая заметка")} onClick={() => { activeRef.current = ''; setActive(''); }} /></div>}{browserDocument && <BrowserDocument key={`${browserDocument.server?.id || 'browser'}:${browserDocument.hash}:${browserDocument.file.name}`} ref={browserEditorRef} initialView={views.current[BROWSER_TAB]} onViewChange={(view) => saveView(BROWSER_TAB, view)} document={browserDocument} hidden={active !== BROWSER_TAB} autoSave={autoSave} mode={mode} onMode={setMode} onDirty={setBrowserDirty} onSaveAs={(content) => beginSaveAs(content)} notify={notify} onEditor={(editor) => { if (editor) editorRefs.current.set(BROWSER_TAB, editor); else editorRefs.current.delete(BROWSER_TAB); }} onLink={insertLink} />}{browserDocument && active === BROWSER_TAB ? null : current && project ? <>

        <div className="editor-topline"><div className="breadcrumbs"><Breadcrumbs projectName={project.name} path={active} onFolder={revealFolder} /><IconButton icon={Pencil} label={t("Переименовать файл")} disabled={!!project.singleFile} onClick={() => setFileOperation({entry: {path: active, name: fileName(active), directory: false, text: true}, kind: 'rename'})} /><IconButton icon={FloppyDisk} label={t("Сохранить как")} onClick={() => beginSaveAs(current.content)} /><IconButton icon={TrashBin} label={t("Удалить файл")} onClick={() => setDeleteFile(active)} /></div><div className="editor-save">{current.saving ? <><Loader size="s" /><span>{t("Сохранение…")}</span></> : current.conflict ? <span className="error-text">{t("Конфликт версий")}</span> : current.error ? <span className="error-text">{t("Не сохранено")}</span> : isDirty(current) ? <><span className="dot" /><span>{t("Изменено")}</span></> : <><Icon data={Check} size={14} /><span>{t("Сохранено")}</span></>}</div></div>
        <div className="editor-toolbar"><FormatTools disabled={currentMode === 'read' || !isMarkdown(active)} wrap={(before, after) => editorRefs.current.get(active)?.wrap(before, after)} link={insertLink} /><div className="toolbar-spacer" />{isMarkdown(active) && <EditorModeSwitch mode={currentMode} onChange={setMode} />}</div>
        {(current.conflict || current.error) && <div className="conflict-banner"><span>{current.error || t("Файл изменился извне. Ваш текст остаётся в редакторе.")}</span>{current.conflict ? <Button size="s" onClick={() => void resolveConflict()}>{t("Сравнить версии")}</Button> : <Button size="s" onClick={() => void saveFile(active)}>{t("Повторить")}</Button>}<Button size="s" onClick={downloadDraft}>{t("Скачать мой текст")}</Button></div>}
        <div className={`document-area mode-${currentMode}`}>{buffers.map((b) => <div className={`editor-pane ${active !== b.path || currentMode === 'read' ? 'pane-hidden' : ''}`} key={b.path}>{currentMode === 'split' && active === b.path && <div className="pane-caption">MARKDOWN</div>}<Editor ref={(handle) => { if (handle) editorRefs.current.set(b.path, handle); else editorRefs.current.delete(b.path); }} initialView={views.current[b.path]} onViewChange={(view) => saveView(b.path, view)} value={b.content} live={mode === 'live' && isMarkdown(b.path)} projectId={project.id} filePath={b.path} onChange={(content) => updateBuffers((prev) => prev.map((item) => item.path === b.path ? {...item, content, error: item.conflict ? item.error : undefined} : item))} onSave={() => void saveFile(b.path)} onPosition={(line, col) => { if (activeRef.current === b.path) setPosition({line, col}); }} onScroll={(ratio) => { const el = previewRef.current; if (el && mode === 'split') el.scrollTop = ratio * (el.scrollHeight - el.clientHeight); }} /></div>)}{(currentMode === 'split' || currentMode === 'read') && <div className="preview-pane">{currentMode === 'split' && <div className="pane-caption">{t("ПРЕДПРОСМОТР")}</div>}<div className="preview-scroll" ref={previewRef}><article className="markdown-body"><Markdown content={current.content} projectId={project.id} filePath={active} onNavigate={(p) => void openFile(p)} /></article></div></div>}</div>
        <footer className="statusbar"><span><span className="dot green" />{git?.available ? <><Icon data={CodeCommit} size={13} />{git.branch}</> : t("Локальный файл")}</span><div className="statusbar-spacer" /><span>{current.content.trim() ? current.content.trim().split(/\s+/u).length : 0}{t(" слов")}</span><span>{current.content.length.toLocaleString(language)}{t(" симв.")}</span><span>{t("Стр ")}{position.line}{t(", Кол ")}{position.col}</span><span>UTF-8</span><span>{isMarkdown(active) ? 'Markdown' : t("Текст")}</span><button onClick={() => setSettings(true)}>{autoSave ? t("Автосохранение вкл.") : t("Автосохранение выкл.")}</button></footer>
      </> : <div className="scratch-workspace">
        <div className="scratch-topline"><span><Icon data={FileText} size={16} />{t(" Чистый лист ")}<small>{t("Черновик этой вкладки")}</small></span><Button view="action" onClick={saveScratch}><Icon data={FloppyDisk} size={16} />{t("Сохранить заметку")}</Button></div>
        <div className="editor-toolbar"><FormatTools disabled={mode === 'read'} wrap={(before, after) => editorRefs.current.get('__scratch__')?.wrap(before, after)} link={insertLink} /><div className="toolbar-spacer" /><EditorModeSwitch mode={mode} onChange={setMode} /></div>
        {!scratch && <div className="scratch-intro"><div className="eyebrow">{t("МЕСТО ДЛЯ НОВОЙ МЫСЛИ")}</div><h1>{t("Начните с чистого листа")}<span>.</span></h1><p>{t("Просто пишите. Имя и папку можно выбрать при сохранении.")}</p>{!project && <div><Button view="outlined" onClick={() => void pickFolder()}>{t("Открыть папку")}</Button><Button view="flat" onClick={() => void openDemo()}>{t("Попробовать пример")}</Button></div>}</div>}
        <div className={`scratch-editor document-area mode-${mode}`}>
          <div className={`editor-pane ${mode === 'read' ? 'pane-hidden' : ''}`}>
            {mode === 'split' && <div className="pane-caption">MARKDOWN</div>}
            <Editor key={project?.id || 'no-project'} ref={(handle) => { if (handle) editorRefs.current.set('__scratch__', handle); else editorRefs.current.delete('__scratch__'); }} initialView={views.current.__scratch__} onViewChange={(view) => saveView('__scratch__', view)} value={scratch} placeholder={t("Запишите мысль…")} live={mode === 'live'} projectId={project?.id || ''} filePath={t("Черновик.md")} onChange={updateScratch} onSave={saveScratch} onPosition={() => {}} onScroll={(ratio) => { const el = previewRef.current; if (el && mode === 'split') el.scrollTop = ratio * (el.scrollHeight - el.clientHeight); }} />
          </div>
          {(mode === 'split' || mode === 'read') && <div className="preview-pane">
            {mode === 'split' && <div className="pane-caption">{t("ПРЕДПРОСМОТР")}</div>}
            <div className="preview-scroll" ref={previewRef}><article className="markdown-body"><Markdown content={scratch} projectId={project?.id || ''} filePath={t("Черновик.md")} onNavigate={(path) => { if (project) void openFile(path); }} /></article></div>
          </div>}
        </div>
        <footer className="statusbar"><span><span className="dot" />{t("Черновик · файл ещё не создан")}</span><div className="statusbar-spacer" /><span>{modKey}{t(" S — сохранить")}</span></footer>
      </div>}

      </main>
    </div>}
    {toast && <div className={`toast ${toast.error ? 'toast-error' : ''}`} role={toast.error ? 'alert' : 'status'}><Icon data={toast.error ? Xmark : Check} size={17} /><span>{toast.text}</span>{toast.action && <Button view="flat-action" onClick={toast.action.run}>{toast.action.label}</Button>}<IconButton icon={Xmark} label={t("Скрыть уведомление")} onClick={() => setToast(null)} /></div>}
    {draggingFile && <div className="file-drop-overlay" aria-live="polite"><div><Icon data={FilePlus} size={38} /><h2>{t("Отпустите файл здесь")}</h2><p>{t("Выберите: редактировать оригинал или сохранить копию в проект.")}</p></div></div>}
    {tabMenu && <ContextMenu point={tabMenu.point} items={tabContext} onClose={() => setTabMenu(null)} />}
    {droppedFile && <DropFileDialog drop={droppedFile} project={project} beforeOpen={saveAll} onOriginal={openBrowserOriginal} onNativeOriginal={openServerOriginal} onImport={importDroppedFile} onClose={closeDropDialog} />}
    {settings && <Overlay title={t("Настройки")} onClose={() => setSettings(false)}><p className="modal-description">{t("Устройте пространство по-своему.")}</p>
      <div className="setting-row"><strong>{t("Язык интерфейса")}</strong>
        <Select aria-label={t("Язык интерфейса")} value={[language]} onUpdate={([value]) => setLanguage(value)}
          options={[{value: 'en', content: 'English'}, {value: 'ru', content: 'Русский'}]} />
      </div><div className="setting-row"><div><strong>{t("Оформление")}</strong><p>{t("Тема интерфейса и редактора")}</p></div><Select aria-label={t("Тема оформления")} value={[theme]} onUpdate={(v) => chooseTheme(v[0])} options={[...themes.map((item) => ({value: item.id, content: item.name})), {value: 'system', content: t("Как в системе")}]} /></div><div className="setting-row"><div><strong>{t("Масштаб интерфейса")}</strong><p>{t("Кнопки, панели, текст и редактор.")}<br />{t("Выберите под свой монитор.")}</p></div><Select aria-label={t("Масштаб интерфейса")} value={[String(uiScale)]} onUpdate={(v) => setUiScale(Number(v[0]))} options={[90,100,110,115,125,140,150].map((value) => ({value: String(value), content: `${value}%`}))} /></div><StartupControls notify={notify} /><div className="setting-row"><div><strong>{t("Автосохранение")}</strong><p>{t("Сохранять через паузу во вводе.")}<br />{t("Cmd / Ctrl + S работает всегда.")}</p></div><Switch checked={autoSave} onUpdate={setAutoSave} controlProps={{'aria-label': t("Автосохранение")}} /></div><div className="setting-row"><div><strong>{t("Скрытые файлы")}</strong><p>{t("Показывать файлы с точкой в имени.")}<br />{t("Служебные каталоги скрыты всегда.")}</p></div><Switch checked={hidden} onUpdate={setHidden} controlProps={{'aria-label': t("Показывать скрытые файлы")}} /></div><CheckForUpdates onAvailable={(offer) => { setSettings(false); setReleaseOffer(offer); setReleaseDialog(offer); }} /><div className="settings-about"><BrandMark small /><div><strong>OrbitaMD <span>{APP_VERSION}</span></strong><p>React · Gravity UI · CodeMirror · Node.js · AI</p></div></div></Overlay>}
    {releaseDialog && <ReleaseUpdate offer={releaseDialog} onClose={() => setReleaseDialog(null)}
      onLater={() => { setReleaseOffer(null); setReleaseDialog(null); }}
      beforeRestart={async () => { if (!await saveAll()) return false; flushWorkspaceRef.current(); return true; }} />}
    {accessDialog && <Overlay title={accessDialog === 'open' ? t("Открыть отдельный файл") : t("Сохранить как")} onClose={() => !accessBusy && setAccessDialog(null)}><p className="muted">{accessDialog === 'open' ? t("Файл можно открыть без проекта. Доступ будет только к выбранному файлу.") : t("Укажите полный путь к новому файлу. Существующий файл не будет заменён.")}</p><form onSubmit={(e) => { e.preventDefault(); void submitAccess(); }}><TextInput autoFocus controlProps={{'aria-label': t("Полный путь к файлу")}} value={accessPath} onUpdate={setAccessPath} placeholder={t("Абсолютный путь к файлу")} validationState={accessError ? 'invalid' : undefined} errorMessage={accessError} /><div className="modal-footer">{accessDialog === 'open' && <Button disabled={accessBusy} onClick={() => void openStandalone()}>{t("Выбрать в системе")}</Button>}<Button onClick={() => setAccessDialog(null)} disabled={accessBusy}>{t("Отмена")}</Button><Button view="action" type="submit" loading={accessBusy} disabled={!accessPath.trim()}>{accessDialog === 'open' ? t("Открыть файл") : t("Сохранить")}</Button></div></form></Overlay>}
    {attachment && <AttachmentDialog file={attachment.file} note={attachment.note} onSave={saveAttachment} onClose={() => setAttachment(null)} />}
    {fileOperation && project && <FileOperationDialog project={project} operation={fileOperation} onCommit={moveItem} onClose={() => setFileOperation(null)} />}
    {deleteFile && <Overlay title={t("Переместить файл в корзину?")} onClose={() => !deleteBusy && setDeleteFile(null)}><p>{deleteFile}</p><p className="muted">{t("Изменения сохранятся перед удалением. Файл переместится в системную корзину. Восстановить его можно через Finder или системный проводник.")}</p><div className="modal-footer"><Button disabled={deleteBusy} onClick={() => setDeleteFile(null)}>{t("Отмена")}</Button><Button view="outlined-danger" loading={deleteBusy} onClick={() => void trashCurrent()}>{t("В корзину")}</Button></div></Overlay>}
    {linkDialog && <Overlay title={linkDialog.image ? t("Вставить изображение") : t("Вставить ссылку")} onClose={() => setLinkDialog(null)}><form className="link-form" onSubmit={(e) => { e.preventDefault(); applyLink(); }}><TextInput controlProps={{'aria-label': t("Текст ссылки или описание")}} value={linkText} onUpdate={setLinkText} disabled={linkDialog.selected} placeholder={linkDialog.image ? t("Описание изображения") : t("Текст ссылки")} />{linkDialog.image && <Button view="outlined" onClick={() => imageInput.current?.click()}>{t("Из файла…")}</Button>}<TextInput autoFocus controlProps={{'aria-label': t("Адрес ссылки")}} value={linkUrl} onUpdate={setLinkUrl} placeholder={linkDialog.image ? t("https://… или путь к изображению") : t("https://… или путь к заметке")} /><div className="modal-footer"><Button onClick={() => setLinkDialog(null)}>{t("Отмена")}</Button><Button view="action" type="submit" disabled={!linkUrl.trim()}>{t("Вставить")}</Button></div></form></Overlay>}
    {folderPicker && <FolderPicker onClose={() => setFolderPicker(false)} onSelect={pickFolder} notify={notify} />}
    {switcher && <Overlay title={t("Ваши проекты")} onClose={() => setSwitcher(false)}><div className="project-list">{projects.map((p) => <div key={p.id}><button onClick={() => void selectProject(p).catch((e) => notify(e.message, true))}><Icon data={FolderOpen} size={19} /><span><strong>{p.name}</strong><small>{p.path}</small></span>{project?.id === p.id && <Icon data={Check} size={15} />}</button><a href={`/?${query({project: p.id})}`} target="_blank" rel="noreferrer" title={t("Открыть проект в новой вкладке")} aria-label={t("Открыть {0} в новой вкладке", p.name)}><Icon data={ArrowUpRightFromSquare} size={16} /></a></div>)}</div><div className="modal-footer"><Button view="flat" onClick={() => { setSwitcher(false); setFolderPicker(true); }}>{t("Выбрать путь вручную")}</Button><Button view="action" loading={opening} onClick={() => void pickFolder()}><Icon data={Plus} size={16} />{t("Открыть папку")}</Button></div></Overlay>}
    {fileDialog && <Overlay title={fileDialog === 'rename' ? t("Переименовать файл") : fileDialog === 'folder' ? t("Новая папка") : t("Новая заметка")} onClose={() => setFileDialog(null)}><form onSubmit={(e) => { e.preventDefault(); void submitFile(); }}><p className="muted">{t("Путь относительно папки «")}{project?.name}{t("». Родительская папка должна существовать.")}</p><TextInput autoFocus value={fileInput} onUpdate={setFileInput} placeholder={fileDialog === 'folder' ? t("Заметки") : t("Новая заметка.md")} validationState={fileError ? 'invalid' : undefined} errorMessage={fileError} /><div className="modal-footer"><Button onClick={() => setFileDialog(null)}>{t("Отмена")}</Button><Button view="action" type="submit" loading={fileBusy} disabled={!fileInput.trim()}>{fileDialog === 'rename' ? t("Переименовать") : t("Создать")}</Button></div></form></Overlay>}
    {palette && <Overlay title={t("Команды")} onClose={() => setPalette(false)}><TextInput autoFocus value={paletteText} onUpdate={setPaletteText} placeholder={t("Что хотите сделать?")} startContent={<Icon data={Magnifier} size={16} />} /><div className="command-list">{commands.map((c) => <button key={c.label} disabled={!project && [t("Новая папка"), t("Найти в файлах"), t("Открыть Git")].includes(c.label)} onClick={() => { setPalette(false); c.action(); }}><Icon data={c.icon} size={17} /><span>{c.label}</span>{c.hint && <kbd>{c.hint}</kbd>}</button>)}{buffers.filter((b) => b.path.toLocaleLowerCase().includes(paletteText.toLocaleLowerCase())).map((b) => <button key={b.path} onClick={() => { setActive(b.path); setPalette(false); }}><Icon data={FileText} size={16} /><span>{b.path}</span><small>{t("Открытый файл")}</small></button>)}</div></Overlay>}
    {conflictCompare && <Overlay title={t("Изменения из другой вкладки или программы")} wide onClose={() => setConflictCompare(null)}><p className="muted">{conflictCompare.path}{t(". Скопируйте нужные фрагменты перед выбором версии.")}</p><div className="conflict-compare"><section><h3>{t("На диске")}</h3><pre>{conflictCompare.disk}</pre></section><section><h3>{t("Ваш текст")}</h3><pre>{buffers.find((b) => b.path === conflictCompare.path)?.content}</pre></section></div><div className="modal-footer"><Button onClick={() => setConflictCompare(null)}>{t("Продолжить сравнение")}</Button><Button onClick={() => { const c = conflictCompare; updateBuffers((prev) => prev.map((b) => b.path === c.path ? {...b, content: c.disk, savedContent: c.disk, version: c.version, conflict: false, error: undefined} : b)); setConflictCompare(null); }}>{t("Принять версию с диска")}</Button><Button view="action" onClick={() => { const c = conflictCompare; updateBuffers((prev) => prev.map((b) => b.path === c.path ? {...b, savedContent: c.disk, version: c.version, conflict: false, error: undefined} : b)); setConflictCompare(null); void saveFile(c.path); }}>{t("Сохранить мой текст")}</Button></div></Overlay>}
  </div></MermaidDark.Provider></ThemeProvider>;
}
