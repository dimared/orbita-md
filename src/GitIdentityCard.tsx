import {Pencil} from '@gravity-ui/icons';
import {Button, TextInput} from '@gravity-ui/uikit';
import {useState} from 'react';

import {send} from './api';
import {IconButton, Overlay} from './components';
import type {GitIdentity, GitIdentityValue, Project} from './types';

const scopes: Record<string, string> = {local: 'Проект', global: 'Глобально', system: 'Системно', worktree: 'Рабочее дерево', command: 'Параметр Git', environment: 'Окружение', auto: 'Авто', none: 'Не задано'};
function IdentityValue({field, label}: {field: GitIdentityValue; label: string}) {
  return <div className="git-identity-value"><span title={field.value}>{field.value || `${label} не задан${label === 'Имя' ? 'о' : ''}`}</span><small title={[field.key, field.origin].filter(Boolean).join(' · ')}>{scopes[field.scope] || field.scope}</small></div>;
}

export function GitIdentityCard({project, identity, disabled, onSaved, notify}: {
  project: Project; identity: GitIdentity; disabled: boolean; onSaved: () => Promise<void>; notify: (text: string, error?: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const differentCommitter = identity.committer && (identity.committer.name !== identity.name.value || identity.committer.email !== identity.email.value);
  function edit() { setName(identity.name.value); setEmail(identity.email.value); setError(''); setOpen(true); }
  async function save(reset = false) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      await send('/git/identity', {project: project.id, name, email, reset});
      await onSaved(); setOpen(false);
      notify(reset ? 'Автор снова наследуется из настроек Git.' : 'Автор коммитов сохранён для этого проекта.');
    } catch (error: any) { setError(error.message); }
    finally { setBusy(false); }
  }
  return <>
      <div className="git-identity-heading"><span>Имя и email</span><IconButton icon={Pencil} label="Изменить автора коммитов" disabled={disabled || !identity.editable} onClick={edit} /></div>
      <IdentityValue field={identity.name} label="Имя" /><IdentityValue field={identity.email} label="Email" />
      {differentCommitter && <small className="git-committer" title="Git использует отдельные настройки коммиттера">Коммиттер: {identity.committer!.name} &lt;{identity.committer!.email}&gt;</small>}
      {!identity.ready && <p className="error-text">{identity.error}</p>}
      {identity.reason && <p className="muted">{identity.reason}</p>}
    {open && <Overlay title="Автор коммитов" onClose={() => !busy && setOpen(false)}>
      <p className="muted">Настройки для проекта «{project.name}». Применяются к новым коммитам; существующая история сохраняется.</p>
      <form className="git-identity-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <label>Имя<TextInput autoFocus controlProps={{'aria-label': 'Имя автора коммитов', maxLength: 200}} value={name} onUpdate={setName} disabled={busy} placeholder="Имя автора" /></label>
        <label>Email<TextInput controlProps={{'aria-label': 'Email автора коммитов', maxLength: 320}} value={email} onUpdate={setEmail} disabled={busy} placeholder="you@example.com" /></label>
        <p className="muted">Текущий источник имени: {scopes[identity.name.scope] || identity.name.scope}; email: {scopes[identity.email.scope] || identity.email.scope}. Глобальные настройки Git не изменяются.</p>
        {error && <p className="error-text" role="alert">{error}</p>}
        <div className="modal-footer"><Button view="flat" disabled={busy || !identity.hasOverrides} onClick={() => void save(true)}>Наследовать настройки Git</Button><Button disabled={busy} onClick={() => setOpen(false)}>Отмена</Button><Button type="submit" view="action" loading={busy} disabled={busy || !name.trim() || !email.trim()}>Сохранить</Button></div>
      </form>
    </Overlay>}
  </>;
}
