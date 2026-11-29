import {Code, Link, ListCheck, ListUl, Minus, Picture, QuoteOpen} from '@gravity-ui/icons';
import {Button, Icon, Loader, Switch, Tooltip} from '@gravity-ui/uikit';
import {useEffect, useState} from 'react';

import {api, send} from './api';

export function FormatTools({wrap, link, disabled = false}: {wrap: (before: string, after?: string) => void; link: (image: boolean) => void; disabled?: boolean}) {
  return <div className="format-tools">
    <Tooltip content="Заголовок" openDelay={350}><Button view="flat" aria-label="Добавить заголовок" disabled={disabled} onClick={() => wrap('## ')}>H₂</Button></Tooltip>
    <Tooltip content="Жирный" openDelay={350}><Button view="flat" aria-label="Жирный текст" disabled={disabled} onClick={() => wrap('**','**')}><b>B</b></Button></Tooltip>
    <Tooltip content="Курсив" openDelay={350}><Button view="flat" aria-label="Курсив" disabled={disabled} onClick={() => wrap('*','*')}><i>I</i></Button></Tooltip>
    <Tooltip content="Зачёркнутый текст" openDelay={350}><Button view="flat" aria-label="Зачёркнутый текст" disabled={disabled} onClick={() => wrap('~~','~~')}><s>S</s></Button></Tooltip>
    <Tooltip content="Вставить ссылку" openDelay={350}><Button view="flat" aria-label="Вставить ссылку" disabled={disabled} onClick={() => link(false)}><Icon data={Link} size={16} /></Button></Tooltip>
    <Tooltip content="Вставить изображение" openDelay={350}><Button view="flat" aria-label="Вставить изображение" disabled={disabled} onClick={() => link(true)}><Icon data={Picture} size={16} /></Button></Tooltip>
    <Tooltip content="Встроенный код" openDelay={350}><Button view="flat" aria-label="Вставить код" disabled={disabled} onClick={() => wrap('`','`')}><Icon data={Code} size={16} /></Button></Tooltip>
    <Tooltip content="Блок кода" openDelay={350}><Button view="flat" aria-label="Вставить блок кода" disabled={disabled} onClick={() => wrap('\n```\n','\n```\n')}>```</Button></Tooltip>
    <Tooltip content="Список" openDelay={350}><Button view="flat" aria-label="Добавить пункт списка" disabled={disabled} onClick={() => wrap('- ')}><Icon data={ListUl} size={16} /></Button></Tooltip>
    <Tooltip content="Задача" openDelay={350}><Button view="flat" aria-label="Добавить задачу" disabled={disabled} onClick={() => wrap('- [ ] ')}><Icon data={ListCheck} size={16} /></Button></Tooltip>
    <Tooltip content="Цитата" openDelay={350}><Button view="flat" aria-label="Добавить цитату" disabled={disabled} onClick={() => wrap('> ')}><Icon data={QuoteOpen} size={16} /></Button></Tooltip>
    <Tooltip content="Горизонтальный разделитель" openDelay={350}><Button view="flat" aria-label="Добавить разделитель" disabled={disabled} onClick={() => wrap('\n\n---\n\n')}><Icon data={Minus} size={16} /></Button></Tooltip>
    <Tooltip content="Вставить таблицу" openDelay={350}><Button view="flat" aria-label="Вставить таблицу" disabled={disabled} onClick={() => wrap('\n\n| Столбец 1 | Столбец 2 |\n| --- | --- |\n|  |  |\n\n')}>⊞</Button></Tooltip>
  </div>;
}

type Startup = {autostart: boolean; openBrowser: boolean; supported: boolean; platform: string};
export function StartupControls({notify}: {notify: (text: string, error?: boolean) => void}) {
  const [value, setValue] = useState<Startup | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { let stopped = false; void api<Startup>('/settings/startup').then((result) => { if (!stopped) setValue(result); }).catch((e) => { if (!stopped) setError(e.message); }); return () => { stopped = true; }; }, []);
  async function update(patch: Partial<Startup>) {
    if (!value) return;
    setBusy(true);
    try { const result = await send<Startup>('/settings/startup', {...value, ...patch}, 'PUT'); setValue(result); notify('Настройки запуска сохранены'); }
    catch (e: any) { notify(e.message, true); }
    finally { setBusy(false); }
  }
  if (error) return <p className="error-text">{error}</p>;
  if (!value) return <p className="muted"><Loader size="s" /> Настройки запуска…</p>;
  return <>
    <div className="setting-row"><div><strong>Запускать при входе в систему</strong><p>Локальный сервер в фоне.<br />Изменение применяется при следующем входе.</p></div><Switch controlProps={{'aria-label': 'Запускать при входе в систему'}} checked={value.autostart} disabled={busy || !value.supported} onUpdate={(autostart) => void update({autostart})} /></div>
    <div className="setting-row"><div><strong>Открывать браузер при запуске</strong><p>Для автозапуска и файлов start.<br />По умолчанию сервер запускается тихо.</p></div><Switch controlProps={{'aria-label': 'Открывать браузер при запуске'}} checked={value.openBrowser} disabled={busy} onUpdate={(openBrowser) => void update({openBrowser})} /></div>
  </>;
}
