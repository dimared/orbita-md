import {getLanguage, serverMessage, t} from './i18n';

let csrfToken = '';
export class ApiError extends Error {
  status: number;
  fallback?: boolean;
  constructor(message: string, status: number, fallback?: boolean) { super(message); this.status = status; this.fallback = fallback; }
}
export async function initialize() {
  const result = await api<{token: string; platform: string}>('/session');
  csrfToken = result.token;
  return result;
}
export async function api<T = any>(route: string, options: RequestInit = {}, renew = true): Promise<T> {
  const res = await fetch(`/api${route}`, {
    ...options,
    headers: {'Content-Type': 'application/json', 'X-Orbita-MD-Token': csrfToken, 'Accept-Language': getLanguage(), ...options.headers},
  });
  let data: any;
  try { data = await res.json(); }
  catch (error: any) {
    // Aborting a request can also interrupt its response body after fetch resolved.
    // Propagate cancellation so consumers never mistake an error object for data.
    if (error.name === 'AbortError' || options.signal?.aborted) throw error;
    throw new ApiError(t("Сервер вернул неожиданный ответ. Обновите страницу."), 502);
  }
  if (renew && res.status === 403 && data.error === 'Обновите страницу и повторите действие.') {
    await initialize();
    return api<T>(route, options, false);
  }
  if (!res.ok) throw new ApiError(serverMessage(data.error || '') || t("Не удалось выполнить запрос."), res.status, data.fallback);
  return data;
}
export function send<T = any>(route: string, body: unknown, method = 'POST') {
  return api<T>(route, {method, body: JSON.stringify(body)});
}
export const query = (values: Record<string, string | number | boolean>) => new URLSearchParams(Object.entries(values).map(([k, v]) => [k, String(v)])).toString();
export function assetUrl(src: string, projectId: string, filePath: string) {
  if (/^https?:\/\//i.test(src)) return src;
  if (/^[a-z][a-z\d+.-]*:/i.test(src) || src.startsWith('//')) return '';
  let decoded: string;
  try { decoded = decodeURIComponent(src); } catch { return ''; }
  const parts = (decoded.startsWith('/') ? [] : filePath.split('/').slice(0, -1));
  for (const p of decoded.split('/')) { if (p === '..') parts.pop(); else if (p && p !== '.') parts.push(p); }
  return `/api/assets?${query({project: projectId, path: parts.join('/')})}`;
}
