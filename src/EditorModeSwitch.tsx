import {Code, Eye, LayoutColumns, Pencil} from '@gravity-ui/icons';
import {Icon} from '@gravity-ui/uikit';

import {t} from './i18n';
import type {Mode} from './types';

export function EditorModeSwitch({mode, onChange}: {mode: Mode; onChange: (mode: Mode) => void}) {
  const modes = [
    {id: 'source', label: t("Исходник"), icon: Code},
    {id: 'split', label: t("Раздельно"), icon: LayoutColumns},
    {id: 'live', label: 'Live Preview', icon: Pencil},
    {id: 'read', label: t("Чтение"), icon: Eye},
  ] as const;
  return <div className="mode-switch" role="group" aria-label={t("Режим редактора")}>{modes.map((item) =>
    <button key={item.id} type="button" title={item.label} aria-label={item.label} aria-pressed={mode === item.id} className={mode === item.id ? 'selected' : ''} onClick={() => onChange(item.id)}>
      <Icon data={item.icon} size={14} /><span>{item.label}</span>
    </button>,
  )}</div>;
}
