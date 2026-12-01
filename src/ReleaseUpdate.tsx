import {Button, Loader} from '@gravity-ui/uikit';
import {useEffect, useRef, useState} from 'react';

import {api, send} from './api';
import {Overlay} from './components';
import {t} from './i18n';

export type ReleaseOffer = {version: string; installable: boolean};

async function checkRelease(manual: boolean, signal: AbortSignal): Promise<ReleaseOffer | null> {
  const {version, installable} = await api<{version: string | null; installable: boolean}>(
    manual ? '/update?refresh=1' : '/update', {signal},
  );
  return version ? {version, installable} : null;
}

export function useReleaseOffer(ready: boolean) {
  const [offer, setOffer] = useState<ReleaseOffer | null>(null);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const check = async () => {
      try {
        const result = await checkRelease(false, controller.signal);
        if (!controller.signal.aborted) {
          setOffer(result && sessionStorage.getItem('orbita-md:skip-release') !== result.version ? result : null);
        }
      } catch { /* Offline editing does not depend on the release service. */ }
    };
    void check();
    const timer = setInterval(check, 6 * 3600000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [ready]);
  return [offer, setOffer] as const;
}

export function CheckForUpdates({onAvailable}: {onAvailable: (offer: ReleaseOffer) => void}) {
  const [status, setStatus] = useState<'idle' | 'checking' | 'current' | 'error'>('idle');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function check() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setStatus('checking');
    try {
      const offer = await checkRelease(true, controller.signal);
      if (controller.signal.aborted) return;
      if (offer) onAvailable(offer);
      else setStatus('current');
    } catch { if (!controller.signal.aborted) setStatus('error'); }
    finally { pending.current = null; }
  }
  return <div className="setting-row"><div><strong>{t("Обновления")}</strong>
    <div role="status">{status === 'current' && <p>{t("Доступных обновлений нет.")}</p>}
      {status === 'error' && <p>{t("Не удалось проверить обновления.")}</p>}</div></div>
    <Button loading={status === 'checking'} onClick={() => void check()}>{t("Проверить обновления")}</Button></div>;
}

export function ReleaseUpdate({offer, onClose, onLater, beforeRestart}: {
  offer: ReleaseOffer; onClose: () => void; onLater: () => void; beforeRestart: () => Promise<boolean>;
}) {
  const [phase, setPhase] = useState('');
  const [error, setError] = useState('');
  const {version, installable} = offer;
  async function install() {
    setError(''); setPhase(t("Скачиваем и проверяем обновление…"));
    try {
      await send('/update/prepare', {version});
      if (!await beforeRestart()) return;
      setPhase(t("Перезапускаем OrbitaMD…"));
      await send('/update/apply', {version});
      for (let i = 0; i < 80; i++) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const health = await api('/health', {signal: AbortSignal.timeout(1500)}).catch(() => null);
        if (health?.version === version) {location.reload(); return;}
      }
      throw new Error(t("Новая версия не ответила. Обновите страницу, чтобы подключиться к работающей версии."));
    } catch (e) { setError(e instanceof Error ? e.message : t("Не удалось обновить OrbitaMD.")); }
    finally { setPhase(''); }
  }
  return <Overlay title={`OrbitaMD ${version}`} onClose={() => !phase && onClose()}>
      <p>{installable ? t("Скачать обновление, сохранить открытые файлы и перезапустить редактор?") : t("Новая версия доступна на GitHub. Эту копию вы запускаете из исходников.")}</p>
      {phase && <p role="status"><Loader size="s"/> {phase}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="modal-footer"><Button disabled={!!phase} onClick={() => {sessionStorage.setItem('orbita-md:skip-release',version); onLater();}}>{t("Позже")}</Button>
        {installable ? <Button view="action" disabled={!!phase} onClick={() => void install()}>{t("Обновить и перезапустить")}</Button> : <a href="https://github.com/dimared/orbita-md/releases/latest" target="_blank" rel="noreferrer">{t("Открыть релиз")}</a>}</div>
    </Overlay>;
}
