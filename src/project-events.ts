import {privateFetch} from './browser-access';

// Our server emits a single JSON data line per event and sends heartbeat comments.
export function subscribeToProject(id: string, receive: (change: any) => void) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  async function connect() {
    try {
      const response = await privateFetch('/api/events?project=' + encodeURIComponent(id), {signal: controller.signal});
      if (!response.ok || !response.body) return;
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let pending = '';
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        pending += value;
        const lines = pending.split('\n');
        pending = lines.pop()!;
        for (const line of lines) if (line.startsWith('data: ')) receive(JSON.parse(line.slice(6)));
      }
    } catch { /* Reconnect after interruptions, including server restarts. */ }
    finally { if (!controller.signal.aborted) timer = setTimeout(connect, 3000); }
  }
  void connect();
  return () => { controller.abort(); clearTimeout(timer); };
}
