import {Select, Switch} from '@gravity-ui/uikit';
import {useState} from 'react';

import {send} from './api';
import {t} from './i18n';
import type {GitAutomation, Project} from './types';

export function GitAutomationSettings({project, value, disabled, refresh, notify}: {
  project: Project; value: GitAutomation; disabled: boolean; refresh: () => Promise<void>; notify: (text: string, error?: boolean) => void;
}) {
  const scopes = [
    {value: 'off', content: t("Выключен")},
    {value: 'staged', content: t("Только stage")},
    {value: 'all', content: t("Все изменения")},
  ] as const;
  const [saving, setSaving] = useState(false);
  async function save(next: Partial<GitAutomation>) {
    setSaving(true);
    try {
      await send('/git/automation', {project: project.id, ...next});
      await refresh();
    } catch (error) { notify(error instanceof Error ? error.message : t("Не удалось сохранить настройки Git."), true); }
    finally { setSaving(false); }
  }
  return <div className="git-automation">
    <label>{t("Автокоммит")}<Select aria-label={t("Автокоммит")} width="max" value={[value.scope]} options={[...scopes]} disabled={disabled || saving}
      onUpdate={([scope]) => { const option = scopes.find((item) => item.value === scope); if (option) void save({scope: option.value}); }} /></label>
    <small>{t("Раз в 5 минут, пока проект открыт. ")}{value.scope === 'all' ? t("Включает новые файлы и удаления с учётом .gitignore.") : value.scope === 'staged' ? t("В коммит войдут только изменения в stage.") : ''}</small>
    <Switch checked={value.push} disabled={disabled || saving || value.scope === 'off'} onUpdate={(push) => void save({push})}>{t("Автопуш после автокоммита")}</Switch>
    {value.push && <small>{t("Отправляет все локальные коммиты текущей ветки в её upstream.")}</small>}
    <Switch checked={value.pull} disabled={disabled || saving} onUpdate={(pull) => void save({pull})}>{t("Автопулл")}</Switch>
    <small>{t("Получать изменения из upstream раз в 5 минут, когда рабочая папка чиста.")}</small>
  </div>;
}
