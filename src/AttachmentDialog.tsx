import {Button, TextInput} from '@gravity-ui/uikit';
import {useState} from 'react';

import {Overlay} from './components';

export function AttachmentDialog({file, note, onSave, onClose}: {file: File; note: string; onSave: (name: string, description: string) => Promise<void>; onClose: () => void}) {
  const [name, setName] = useState(file.name);
  const [description, setDescription] = useState(file.name.replace(/\.[^.]+$/, ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    if (!name.trim() || /[/\\\x00-\x1f]/.test(name)) { setError('Укажите имя файла без папок.'); return; }
    setBusy(true); setError('');
    try { await onSave(name.trim(), description); onClose(); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <Overlay title="Прикрепить изображение" onClose={() => !busy && onClose()}><p className="muted">Изображение сохранится рядом с заметкой <strong>{note}</strong>. При совпадении имён будет создано новое имя.</p><form className="link-form" onSubmit={(event) => { event.preventDefault(); void save(); }}><TextInput autoFocus controlProps={{'aria-label': 'Имя изображения'}} value={name} onUpdate={setName} disabled={busy} /><TextInput controlProps={{'aria-label': 'Описание изображения'}} value={description} onUpdate={setDescription} disabled={busy} placeholder="Описание изображения" />{error && <p role="alert" className="error-text">{error}</p>}<div className="modal-footer"><Button disabled={busy} onClick={onClose}>Отмена</Button><Button type="submit" view="action" disabled={busy || !name.trim()} loading={busy}>Сохранить и вставить</Button></div></form></Overlay>;
}
