import {FileText, FolderPlus, Pencil} from '@gravity-ui/icons';
import {Button, Icon, TextInput} from '@gravity-ui/uikit';
import {useState} from 'react';

import {send} from './api';
import {Overlay} from './components';
import type {DroppedFile} from './dropped-files';
import {t} from './i18n';
import type {Project} from './types';

export function DropFileDialog({drop, project, beforeOpen, onOriginal, onNativeOriginal, onImport, onClose}: {
  drop: DroppedFile; project: Project | null; beforeOpen: () => Promise<boolean>;
  onOriginal: (drop: DroppedFile) => Promise<boolean>; onNativeOriginal: (project: Project) => Promise<boolean>;
  onImport: (name: string, content: string) => Promise<boolean>; onClose: () => void;
}) {
  const [busy, setBusy] = useState<'original' | 'import' | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState(drop.file.name);
  const [manual, setManual] = useState(false);
  const [originalPath, setOriginalPath] = useState('');
  const canImport = !!project && !project.singleFile;
  async function original(native = manual || !drop.handle) {
    if (busy) return;
    setBusy('original'); setError('');
    try {
      if (!native && drop.handle) {
        if (await drop.handle.requestPermission({mode: 'readwrite'}) !== 'granted') throw new Error(t("Нет разрешения на запись. Можно выбрать оригинал в системе или сохранить копию в проект."));
        if (await onOriginal(drop)) onClose();
      } else {
        if (!await beforeOpen()) return;
        const result = await send('/files/open', {native: !manual, ...(manual ? {path: originalPath} : {}), expectedHash: drop.hash});
        if (!result.cancelled && await onNativeOriginal(result)) onClose();
      }
    } catch (e: any) { if (e.fallback) setManual(true); setError(e.message); }
    finally { setBusy(null); }
  }
  async function importFile() {
    if (busy || !canImport) return;
    setBusy('import'); setError('');
    try {
      const target = name.trim();
      if (!target || /[/\\\x00-\x1f]/.test(target) || target === '.' || target === '..') throw new Error(t("Укажите имя файла без папок и управляющих символов."));
      if (await onImport(target, drop.content)) onClose();
    } catch (e: any) { setError(e.status === 409 ? t("Это имя уже занято. Выберите другое имя для копии.") : e.message); }
    finally { setBusy(null); }
  }
  return <Overlay title={t("Как открыть файл?")} onClose={() => !busy && onClose()}>
    <div className="drop-file-name"><Icon data={FileText} size={24} /><div><strong>{drop.file.name}</strong><small>{Math.max(1, Math.ceil(drop.file.size / 1024))}{t(" КБ · текстовый файл")}</small></div></div>
    <section className="drop-choice"><h3><Icon data={Pencil} size={17} />{t("Редактировать оригинал")}</h3><p>{t("Изменения сохранятся в исходный файл. Копия в проекте не появится.")}</p>{!drop.handle && <p className="muted">{t("Этот браузер не передаёт доступ к оригиналу при перетаскивании. Выберите тот же файл в системном окне.")}</p>}{manual && <TextInput controlProps={{'aria-label': t("Путь к оригиналу")}} value={originalPath} onUpdate={setOriginalPath} placeholder={t("Абсолютный путь к оригиналу")} disabled={!!busy} />}<Button view="outlined" disabled={!!busy || (manual && !originalPath.trim())} loading={busy === 'original'} onClick={() => void original()}>{t("Редактировать оригинал")}</Button>{drop.handle && <Button view="flat" disabled={!!busy} onClick={() => void original(true)}>{t("Выбрать оригинал в системе")}</Button>}</section>
    <section className="drop-choice"><h3><Icon data={FolderPlus} size={17} />{t("Сохранить копию в проект")}</h3><p>{canImport ? <>{t("В корень папки «")}{project.name}{t("». Исходный файл останется без изменений.")}</> : t("Сначала откройте папку проекта. Сейчас можно редактировать оригинал.")}</p><form onSubmit={(event) => { event.preventDefault(); void importFile(); }}><TextInput controlProps={{'aria-label': t("Имя копии в проекте")}} value={name} onUpdate={setName} disabled={!!busy || !canImport} placeholder={t("Имя файла.md")} /><Button view="action" type="submit" loading={busy === 'import'} disabled={!!busy || !canImport || !name.trim()}>{t("Сохранить в проект")}</Button></form></section>
    {error && <p role="alert" className="error-text">{error}</p>}<div className="modal-footer"><Button disabled={!!busy} onClick={onClose}>{t("Отмена")}</Button></div>
  </Overlay>;
}
