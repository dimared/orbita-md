import {useSyncExternalStore} from 'react';

import english from './locales/en.json';
import serverEnglish from './locales/server-en.json';

type Language = 'en' | 'ru';
const preference = 'orbita-md:language';
const changed = 'orbita-md:language-change';
function readLanguage(): Language {
  try { return localStorage.getItem(preference) === 'en' ? 'en' : 'ru'; }
  catch { return 'ru'; }
}
let current = readLanguage();
export const getLanguage = () => current;

function applyLanguage(value: Language) {
  if (current === value) return;
  current = value;
  window.dispatchEvent(new Event(changed));
}

window.addEventListener('storage', (event) => {
  if (event.key === preference || event.key === null) applyLanguage(readLanguage());
});

export function setLanguage(value: string) {
  if (value !== 'en' && value !== 'ru') return;
  try { localStorage.setItem(preference, value); } catch { /* Keep the selection for this tab. */ }
  applyLanguage(value);
}

function subscribe(listener: () => void) {
  window.addEventListener(changed, listener);
  return () => window.removeEventListener(changed, listener);
}

export function useLanguage() {
  return useSyncExternalStore(subscribe, getLanguage);
}

function format(message: string, values: unknown[]) {
  return message.replace(/\{(\d+)\}/g, (_, index) => String(values[Number(index)]));
}

export function t(message: keyof typeof english, ...values: unknown[]): string {
  const localized = current === 'en' ? english[message] : message;
  return values.length ? format(localized, values) : localized;
}

// The server and older saved Git journals use the original Russian messages.
// Only match app-authored messages. Keep paths, user content and Git output verbatim.
const serverMessages: Record<string, string> = serverEnglish;
const templates = Object.entries(serverMessages).filter(([key]) => key.includes('{0}')).map(([key, translation]) => {
  const [before, after] = key.split('{0}');
  return {before, after, translation};
});
export function serverMessage(message: string): string {
  if (current !== 'en' || !message) return message;
  if (Object.hasOwn(serverMessages, message)) return serverMessages[message];
  for (const {before, after, translation} of templates) {
    if (message.startsWith(before) && message.endsWith(after)) {
      const value = message.slice(before.length, message.length - after.length);
      return format(translation, [Object.hasOwn(serverMessages, value) ? serverMessages[value] : value]);
    }
  }
  // Some operations attach the raw Git diagnostics after an application message.
  const split = message.indexOf('\n');
  if (split > 0 && Object.hasOwn(serverMessages, message.slice(0, split))) {
    return serverMessages[message.slice(0, split)] + message.slice(split);
  }
  return message;
}
