import {Button, Loader} from '@gravity-ui/uikit';
import {useEffect, useState} from 'react';

import {api, send} from './api';
import {Overlay} from './components';

type Offer = {version: string; installable: boolean};

export function ReleaseUpdate({beforeRestart}: {beforeRestart: () => Promise<boolean>}) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const check = async () => {
      try {
        const result = await api<Offer>('/update');
        if (active && result.version && sessionStorage.getItem('orbita-md:skip-release') !== result.version) setOffer(result);
      } catch { /* Offline editing does not depend on the release service. */ }
    };
    void check();
    const timer = setInterval(check, 6 * 3600000);
    return () => {active = false; clearInterval(timer);};
  }, []);
  if (!offer) return null;
  const {version, installable} = offer;
  async function install() {
    setError(''); setPhase('Скачиваем и проверяем обновление…');
    try {
      await send('/update/prepare', {version});
      if (!await beforeRestart()) return;
      setPhase('Перезапускаем OrbitaMD…');
      await send('/update/apply', {version});
      for (let i = 0; i < 80; i++) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const health = await api('/health', {signal: AbortSignal.timeout(1500)}).catch(() => null);
        if (health?.version === version) {location.reload(); return;}
      }
      throw new Error('Новая версия не ответила. Обновите страницу, чтобы подключиться к работающей версии.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось обновить OrbitaMD.'); }
    finally { setPhase(''); }
  }
  return <><Button view="flat" size="s" onClick={() => setOpen(true)}>Доступна v{version}</Button>
    {open && <Overlay title={`OrbitaMD ${version}`} onClose={() => !phase && setOpen(false)}>
      <p>{installable ? 'Скачать обновление, сохранить открытые файлы и перезапустить редактор?' : 'Новая версия доступна на GitHub. Эту копию вы запускаете из исходников.'}</p>
      {phase && <p role="status"><Loader size="s"/> {phase}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="modal-footer"><Button disabled={!!phase} onClick={() => {sessionStorage.setItem('orbita-md:skip-release',version); setOffer(null); setOpen(false);}}>Позже</Button>
        {installable ? <Button view="action" disabled={!!phase} onClick={() => void install()}>Обновить и перезапустить</Button> : <a href="https://github.com/dimared/orbita-md/releases/latest" target="_blank" rel="noreferrer">Открыть релиз</a>}</div>
    </Overlay>}</>;
}
