import {Code, Eye, LayoutColumns, Pencil} from '@gravity-ui/icons';
import {Icon} from '@gravity-ui/uikit';

import type {Mode} from './types';

const modes = [
  {id: 'source', label: 'Исходник', icon: Code},
  {id: 'split', label: 'Раздельно', icon: LayoutColumns},
  {id: 'live', label: 'Live Preview', icon: Pencil},
  {id: 'read', label: 'Чтение', icon: Eye},
] as const;

export function EditorModeSwitch({mode, onChange}: {mode: Mode; onChange: (mode: Mode) => void}) {
  return <div className="mode-switch" role="group" aria-label="Режим редактора">{modes.map((item) =>
    <button key={item.id} type="button" title={item.label} aria-label={item.label} aria-pressed={mode === item.id} className={mode === item.id ? 'selected' : ''} onClick={() => onChange(item.id)}>
      <Icon data={item.icon} size={14} /><span>{item.label}</span>
    </button>,
  )}</div>;
}
