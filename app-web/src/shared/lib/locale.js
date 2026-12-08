import { useSyncExternalStore } from 'react';
import { zh } from './locale-zh.js';

export const LOCALE_STORAGE_KEY = 'haish.ui.locale';
const listeners = new Set();
let locale = 'en';
try {
  const saved = globalThis.localStorage?.getItem(LOCALE_STORAGE_KEY);
  locale = saved === 'zh' || saved === 'en' ? saved : 'en';
} catch { /* Storage can be unavailable in private sessions. */ }
function updateDocument() {
  if (typeof document !== 'undefined') document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
}
updateDocument();
export function setLocale(next) {
  if (!['en', 'zh'].includes(next) || next === locale) return;
  locale = next;
  try { globalThis.localStorage?.setItem(LOCALE_STORAGE_KEY, next); } catch { /* Keep the session preference. */ }
  updateDocument();
  listeners.forEach(listener => listener());
}
export function getLocale() { return locale; }
export function translate(text, language = locale, values = {}) {
  const translated = language === 'zh' ? (zh[text] ?? text) : text;
  return typeof translated === 'string' ? translated.replace(/\{(\w+)\}/g, (match, key) => Object.hasOwn(values, key) ? String(values[key]) : match) : translated;
}
export function uiFormat(text, values = {}) { return translate(text, locale, values); }
function subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
export function useLocale() {
  const language = useSyncExternalStore(subscribe, getLocale, () => 'en');
  return { locale: language, setLocale, t: text => translate(text, language) };
}
if (typeof window !== 'undefined') window.addEventListener('storage', event => {
  if (event.key === LOCALE_STORAGE_KEY && ['zh', 'en'].includes(event.newValue)) setLocale(event.newValue);
});
