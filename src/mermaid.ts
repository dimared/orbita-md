import libraryUrl from 'mermaid/dist/mermaid.min.js?url&no-inline';
import {createContext} from 'react';

import {t} from './i18n';
import frameScriptUrl from './mermaid-frame.js?url&no-inline';

export const MermaidDark = createContext(false);
let renderer: Promise<MessagePort> | undefined;

function connectRenderer(): Promise<MessagePort> {
  const frame = document.createElement('iframe');
  frame.className = 'mermaid-renderer';
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('sandbox', 'allow-scripts');
  // Load only our two local scripts. Diagram content goes over a private port.
  const scripts = [libraryUrl, frameScriptUrl].map((url) => new URL(url, location.href));
  const scriptPaths = scripts.map((url) => url.origin + url.pathname).join(' ');
  const policy = `default-src 'none'; script-src ${scriptPaths}; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'`;
  frame.srcdoc = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><body>` +
    scripts.map((url) => `<script src="${url}"></script>`).join('');
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timeout = window.setTimeout(() => {
      frame.remove();
      channel.port1.close();
      renderer = undefined;
      reject(new Error(t('Не удалось загрузить Mermaid.')));
    }, 20000);
    channel.port1.onmessage = () => {
      clearTimeout(timeout);
      channel.port1.onmessage = null;
      resolve(channel.port1);
    };
    frame.addEventListener('load', () => frame.contentWindow?.postMessage(null, '*', [channel.port2]), {once: true});
    document.body.append(frame);
  });
}

type DiagramResult = {svg: string; width?: number} | {error: string};

export function showMermaid(host: HTMLElement, source: string, dark: boolean, measured?: () => void) {
  const original = document.createElement('pre');
  original.textContent = source;
  host.replaceChildren(original);
  let disposed = false;
  let url: string | undefined;
  let reply: MessagePort | undefined;
  function showError(reason: string) {
    const message = document.createElement('div');
    message.className = 'mermaid-error';
    message.textContent = t('Не удалось построить диаграмму Mermaid.');
    message.title = reason;
    host.replaceChildren(message, original);
    measured?.();
  }
  // Coalesce keystrokes in split view before asking Mermaid to lay out the graph.
  const timer = window.setTimeout(async () => {
    try {
      const rendererPort = await (renderer ??= connectRenderer());
      if (disposed) return;
      const channel = new MessageChannel();
      reply = channel.port1;
      reply.onmessage = ({data}: MessageEvent<DiagramResult>) => {
        reply?.close();
        if (disposed) return;
        if ('error' in data) { showError(data.error); return; }
        const img = document.createElement('img');
        img.alt = t('Диаграмма Mermaid');
        if (data.width && data.width > 0) img.width = Math.ceil(data.width);
        img.addEventListener('load', () => { if (!disposed) measured?.(); }, {once: true});
        img.addEventListener('error', () => { if (!disposed) showError(img.alt); }, {once: true});
        url = URL.createObjectURL(new Blob([data.svg], {type: 'image/svg+xml'}));
        img.src = url;
        host.replaceChildren(img);
      };
      rendererPort.postMessage({source, dark}, [channel.port2]);
    } catch (error) {
      if (!disposed) showError(String(error));
    }
  }, 120);
  return () => {
    disposed = true;
    clearTimeout(timer);
    reply?.close();
    if (url) URL.revokeObjectURL(url);
  };
}
