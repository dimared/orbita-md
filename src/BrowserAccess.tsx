import {Button, TextInput, ThemeProvider} from '@gravity-ui/uikit';
import {useEffect, useState} from 'react';
import type {ReactNode} from 'react';

import {BrandMark} from './BrandMark';
import {accessRequired, onBrowserPaired, pair, privateFetch, takeLaunchTicket} from './browser-access';
import {getLanguage, useLanguage} from './i18n';

const initialTicket = takeLaunchTicket();

export function BrowserAccess({children}: {children: ReactNode}) {
  const english = useLanguage() === 'en';
  const [mounted, setMounted] = useState(false);
  const [locked, setLocked] = useState(true);
  const [busy, setBusy] = useState(true);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');
  const [id, setId] = useState('');
  const [code, setCode] = useState('');
  const [opening, setOpening] = useState(false);

  function unlock() { setChecked(true); setMounted(true); setLocked(false); setError(''); }
  async function check() {
    const response = await privateFetch('/api/session');
    if (response.ok) { unlock(); return true; }
    if (response.status === 401) return false;
    throw new Error('connection');
  }
  function report(value: unknown) {
    setError(value instanceof Error ? value.message : 'connection');
  }
  async function openDefault() {
    await pair('open', {}, getLanguage());
    setOpening(true);
  }
  useEffect(() => {
    const lock = () => setLocked(true);
    window.addEventListener(accessRequired, lock);
    const remove = onBrowserPaired(() => { void check().catch(report); });
    void (async () => {
      try {
        if (initialTicket) {
          try { await pair('redeem', {ticket: initialTicket}, getLanguage()); }
          catch (error) { if (await check()) return; throw error; }
        }
        await check();
        setChecked(true);
      } catch (e) { report(e); }
      finally { setBusy(false); }
    })();
    return () => { window.removeEventListener(accessRequired, lock); remove(); };
  }, []);
  // A restart invalidates all server sessions. Reconnect once the tab is visible,
  // keeping the mounted editor and any unsaved buffers in place.
  useEffect(() => {
    if (!locked || !checked) return;
    let requested = false;
    const connect = () => {
      if (!requested && document.visibilityState === 'visible') {
        requested = true;
        void openDefault().catch(report);
      }
    };
    connect();
    document.addEventListener('visibilitychange', connect);
    return () => document.removeEventListener('visibilitychange', connect);
  }, [locked, checked]);
  async function act(action: () => Promise<void>) {
    setBusy(true); setError('');
    try { await action(); } catch (e) { report(e); } finally { setBusy(false); }
  }
  const messages: Record<string, [string, string]> = {
    wait: ['Подождите немного перед новым запросом.', 'Please wait before trying again.'],
    invalid: ['Код или ссылка больше не действуют. Запросите новые.', 'The code or link is invalid or expired. Request a new one.'],
    display: ['Системное окно недоступно. Запустите сервер в терминале или откройте основной браузер.', 'The system dialog is unavailable. Start the server in a terminal or open the default browser.'],
    open: ['Не удалось открыть основной браузер. Подключитесь по коду.', 'Could not open your default browser. Connect with a code.'],
    connection: ['Не удалось подключиться к OrbitaMD.', 'Could not connect to OrbitaMD.'],
  };
  return <>{mounted && children}{locked && <ThemeProvider theme={matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'}>
    <main className="browser-pairing"><section><BrandMark/><h1>{english ? 'Connect to OrbitaMD' : 'Подключение к OrbitaMD'}</h1>
      <p>{id ? (english ? 'Enter the eight-digit code from the OrbitaMD window or terminal.' : 'Введите восемь цифр из окна OrbitaMD или терминала.')
        : opening ? (english ? 'OrbitaMD is opening your default browser. To use this browser instead, connect with a code.' : 'OrbitaMD открывает основной браузер. Чтобы работать в другом браузере, подключите его по коду.')
        : (english ? 'Your projects open in your default browser.' : 'Ваши проекты откроются в основном браузере.')}</p>
      {id && <form onSubmit={(e) => { e.preventDefault(); void act(async () => { await pair('finish', {id, code}, getLanguage()); await check(); }); }}>
        <p>{english ? 'Request' : 'Номер запроса'} <strong>{id.slice(0, 8)}</strong></p>
        <TextInput value={code} onUpdate={setCode} autoFocus controlProps={{inputMode: 'numeric', autoComplete: 'one-time-code', maxLength: 8, 'aria-label': english ? 'One-time code' : 'Одноразовый код'}}/>
        <Button type="submit" view="action" disabled={busy || !/^\d{8}$/.test(code)}>{english ? 'Connect' : 'Подключить'}</Button>
      </form>}
      <div><Button disabled={busy} view={id ? 'normal' : 'action'} onClick={() => void act(openDefault)}>{english ? 'Open default browser' : 'Открыть основной браузер'}</Button>
      <Button disabled={busy} onClick={() => void act(async () => {
        const next = Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) => n.toString(16).padStart(2, '0')).join('');
        await pair('start', {id: next}, getLanguage()); setId(next); setCode('');
      })}>{english ? 'Get a code' : 'Получить код'}</Button></div>
      {error && <p role="alert">{(messages[error] || messages.connection)[english ? 1 : 0]}</p>}
    </section></main></ThemeProvider>}</>;
}
