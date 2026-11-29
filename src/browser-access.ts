const proofKey = 'orbita-md:browser-proof';
export const accessRequired = 'orbita-md:access-required';
let memoryProof = '';
function proof() {
  try { return localStorage.getItem(proofKey) || memoryProof; }
  catch { return memoryProof; }
}

export async function privateFetch(route: string, options: RequestInit = {}) {
  if (!route.startsWith('/api/')) throw new Error('Expected a local API route');
  const headers = new Headers(options.headers);
  const sentProof = proof();
  headers.set('X-Orbita-Browser', sentProof);
  const response = await fetch(route, {...options, headers, mode: 'same-origin', credentials: 'same-origin', redirect: 'error'});
  if (response.status === 401 && sentProof === proof()) window.dispatchEvent(new Event(accessRequired));
  return response;
}

export async function pair(action: 'open' | 'start' | 'finish' | 'redeem', body: object, language: string) {
  const response = await fetch('/api/pair/' + action, {
    method: 'POST', credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
    headers: {'Content-Type': 'application/json', 'X-Orbita-Pairing': '1', 'X-Orbita-Browser': proof(), 'Accept-Language': language},
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'connection');
  if (result.proof) {
    memoryProof = result.proof;
    try { localStorage.setItem(proofKey, memoryProof); } catch { /* The current tab still works. */ }
  }
}
export function takeLaunchTicket() {
  if (!location.hash.startsWith('#orbita-ticket=')) return '';
  const ticket = location.hash.slice('#orbita-ticket='.length);
  history.replaceState(history.state, '', location.pathname + location.search);
  return /^[0-9a-f]{64}$/.test(ticket) ? ticket : '';
}
export function onBrowserPaired(listener: () => void) {
  const changed = (event: StorageEvent) => { if (event.key === proofKey && event.newValue) listener(); };
  window.addEventListener('storage', changed);
  return () => window.removeEventListener('storage', changed);
}
