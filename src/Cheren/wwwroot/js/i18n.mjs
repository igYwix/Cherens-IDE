// Turkish / English UI text. Keys are dotted paths into i18n/<lang>.json; {0}, {1} are arguments.
// Markup: data-i18n="key" (text), data-i18n-title, data-i18n-placeholder, data-i18n-aria.

export const LANGUAGES = [
  { code: 'tr', name: 'Türkçe' },
  { code: 'en', name: 'English' },
];

let table = {};
let fallback = {};
let current = 'en';
const listeners = new Set();

function lookup(obj, key) {
  let v = obj;
  for (const part of key.split('.')) {
    if (v == null || typeof v !== 'object') return undefined;
    v = v[part];
  }
  return typeof v === 'string' ? v : undefined;
}

export function format(s, args) {
  return s.replace(/\{(\d+)\}/g, (m, i) => (args[i] !== undefined ? String(args[i]) : m));
}

/** Text for a key; the English text, then the key itself, if missing. */
export function t(key, ...args) {
  const s = lookup(table, key) ?? lookup(fallback, key);
  return s === undefined ? key : format(s, args);
}

export function has(key) {
  return lookup(table, key) !== undefined || lookup(fallback, key) !== undefined;
}

export function language() { return current; }

/** Loads tables (fetch in the IDE; tests pass them in). */
export async function setLanguage(code, load = defaultLoad) {
  if (!LANGUAGES.some(l => l.code === code)) code = 'en';
  if (!Object.keys(fallback).length) fallback = await load('en');
  table = code === 'en' ? fallback : await load(code);
  current = code;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = code;
    apply(document);
  }
  for (const fn of listeners) fn(code);
}

export function onLanguage(fn) { listeners.add(fn); return () => listeners.delete(fn); }

async function defaultLoad(code) {
  const r = await fetch(`i18n/${code}.json`);
  if (!r.ok) throw new Error('i18n ' + code + ': ' + r.status);
  return r.json();
}

/** Translates marked elements under root. */
export function apply(root) {
  root.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-title]').forEach(el => { el.title = t(el.dataset.i18nTitle); });
  root.querySelectorAll('[data-i18n-placeholder]').forEach(el => { el.placeholder = t(el.dataset.i18nPlaceholder); });
  root.querySelectorAll('[data-i18n-aria]').forEach(el => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
}

/** An error from the C# side ({ code, msg, args }) in the current language. */
export function errorText(err) {
  if (!err) return '';
  if (err.code && has(err.code)) return t(err.code, ...(err.args || []));
  return err.msg || err.message || String(err);
}

/** All keys of a table (for the completeness test). */
export function keys(obj, prefix = '') {
  return Object.entries(obj).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, prefix + k + '.') : [prefix + k]));
}
