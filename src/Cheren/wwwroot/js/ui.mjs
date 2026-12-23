// Small UI toolkit: elements, icons, menus, dialogs, toasts, tooltips.
import { t, apply as applyI18n } from './i18n.mjs';
import { call } from './bridge.mjs';

// ------------------------------------------------------------------ elements

/** el('div.a.b', { title, onclick, dataset... }, children...) */
export function el(spec, attrs, ...kids) {
  const [head, ...classes] = spec.split('.');
  const [tag, id] = head.split('#');   // "pre#output.cls"
  const n = document.createElement(tag || 'div');
  if (id) n.id = id;
  if (classes.length) n.className = classes.join(' ');
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  for (const k in attrs || {}) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(n.dataset, v);
    else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
    else if (k in n && k !== 'list' && typeof v !== 'string') n[k] = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k instanceof Node ? k : document.createTextNode(String(k)));
  // Icon-only buttons get their tooltip as an accessible name.
  if (n.dataset.tipKey && !n.hasAttribute('aria-label')) n.setAttribute('aria-label', t(n.dataset.tipKey));
  return n;
}

export const $ = (sel, root = document) => root.querySelector(sel);

// ------------------------------------------------------------------ icons (16px, 1.4 stroke)

const P = {
  logo: '<path d="M8 1.8 13.4 5v6L8 14.2 2.6 11V5z"/><path d="M8 5.2 10.6 6.7v2.6L8 10.8 5.4 9.3V6.7z"/>',
  folder: '<path d="M2 4.5c0-.6.4-1 1-1h3l1.5 1.5H13c.6 0 1 .4 1 1V12c0 .6-.4 1-1 1H3c-.6 0-1-.4-1-1z"/>',
  folderOpen: '<path d="M2 12V4.5c0-.6.4-1 1-1h3l1.5 1.5H12c.6 0 1 .4 1 1V7"/><path d="M2 12l1.6-4.4c.1-.4.5-.6.9-.6H14l-1.7 4.6c-.1.3-.5.4-.8.4z"/>',
  file: '<path d="M4 2h5l3 3v8.5c0 .3-.2.5-.5.5h-7.5c-.3 0-.5-.2-.5-.5v-11c0-.3.2-.5.5-.5z"/><path d="M9 2v3h3"/>',
  form: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2 5.8h12"/>',
  project: '<path d="M8 2 14 5 8 8 2 5z"/><path d="M2 8l6 3 6-3"/><path d="M2 11l6 3 6-3"/>',
  chevron: '<path d="M4 6l4 4 4-4"/>',
  close: '<path d="M4 4l8 8M12 4l-8 8"/>',
  save: '<path d="M3 3.5c0-.3.2-.5.5-.5h7.8L13 4.7v7.8c0 .3-.2.5-.5.5h-9a.5.5 0 0 1-.5-.5z"/><path d="M5.5 3v3h5V3M5 13V9.5h6V13"/>',
  undo: '<path d="M5.5 4 2.5 7l3 3"/><path d="M2.8 7H10a3.5 3.5 0 0 1 0 7H7"/>',
  redo: '<path d="M10.5 4l3 3-3 3"/><path d="M13.2 7H6a3.5 3.5 0 0 0 0 7h3"/>',
  play: '<path d="M5 3.2v9.6L12.6 8z" fill="currentColor"/>',
  stop: '<rect x="4" y="4" width="8" height="8" rx="1" fill="currentColor"/>',
  build: '<path d="M9.8 2.5a3.2 3.2 0 0 0-3.6 4.2L2.6 10.3a1.3 1.3 0 0 0 1.9 1.9L8 8.7a3.2 3.2 0 0 0 4.3-3.6l-2 2-1.8-.5-.5-1.8z"/>',
  plus: '<path d="M8 3v10M3 8h10"/>',
  minus: '<path d="M3 8h10"/>',
  refresh: '<path d="M13 8a5 5 0 1 1-1.5-3.6"/><path d="M13 2.5v3h-3"/>',
  bolt: '<path d="M9 1.8 3.5 9H8l-1 5.2L12.5 7H8z"/>',
  list: '<path d="M2.5 4h11M2.5 8h11M2.5 12h11"/>',
  tree: '<path d="M3 3h4M5 3v9h3M5 7.5h3"/><rect x="8" y="6" width="5" height="3" rx="1"/><rect x="8" y="10.5" width="5" height="3" rx="1"/>',
  code: '<path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5"/>',
  goto: '<path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5"/>',
  error: '<circle cx="8" cy="8" r="6"/><path d="M8 4.8v3.6M8 10.9v.1"/>',
  warning: '<path d="M8 2.2 14.3 13H1.7z"/><path d="M8 6.2v3.3M8 11.2v.1"/>',
  info: '<circle cx="8" cy="8" r="6"/><path d="M8 7.3v4M8 4.9v.1"/>',
  ok: '<circle cx="8" cy="8" r="6"/><path d="M5.3 8.2 7.2 10l3.5-3.8"/>',
  check: '<path d="M3.5 8.3 6.6 11l6-6.5"/>',
  globe: '<circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c1.7 1.7 2.5 3.7 2.5 6S9.7 12.3 8 14M8 2C6.3 3.7 5.5 5.7 5.5 8S6.3 12.3 8 14"/>',
  gear: '<circle cx="8" cy="8" r="2"/><path d="M8 1.8v1.8M8 12.4v1.8M1.8 8h1.8M12.4 8h1.8M3.6 3.6l1.3 1.3M11.1 11.1l1.3 1.3M3.6 12.4l1.3-1.3M11.1 4.9l1.3-1.3"/>',
  spinner: '<path d="M8 2a6 6 0 1 1-6 6"/>',
  copy: '<rect x="5" y="5" width="8.5" height="8.5" rx="1.2"/><path d="M3 10.5V3.6c0-.4.3-.6.6-.6h6.9"/>',
  trash: '<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/>',
  layers: '<path d="M8 2.5 14 6 8 9.5 2 6z"/><path d="M2 10l6 3.5 6-3.5"/>',
  alignL: '<path d="M2.5 2v12"/><rect x="4.5" y="4" width="7" height="3" rx=".8"/><rect x="4.5" y="9" width="4.5" height="3" rx=".8"/>',
  alignR: '<path d="M13.5 2v12"/><rect x="4.5" y="4" width="7" height="3" rx=".8"/><rect x="7" y="9" width="4.5" height="3" rx=".8"/>',
  alignT: '<path d="M2 2.5h12"/><rect x="4" y="4.5" width="3" height="7" rx=".8"/><rect x="9" y="4.5" width="3" height="4.5" rx=".8"/>',
  alignB: '<path d="M2 13.5h12"/><rect x="4" y="4.5" width="3" height="7" rx=".8"/><rect x="9" y="7" width="3" height="4.5" rx=".8"/>',
  alignCH: '<path d="M8 2v12"/><rect x="4" y="4" width="8" height="3" rx=".8"/><rect x="5.5" y="9" width="5" height="3" rx=".8"/>',
  alignCV: '<path d="M2 8h12"/><rect x="4" y="4" width="3" height="8" rx=".8"/><rect x="9" y="5.5" width="3" height="5" rx=".8"/>',
  sameW: '<path d="M2.5 4h11M2.5 12h11"/><path d="M2.5 2.5v3M13.5 2.5v3M2.5 10.5v3M13.5 10.5v3"/>',
  grid: '<path d="M2 5.5h12M2 10.5h12M5.5 2v12M10.5 2v12"/>',
  panelL: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M6 3v10"/>',
  panelR: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M10 3v10"/>',
  panelB: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2 9.5h12"/>',
  // toolbox
  Panel: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><rect x="4.5" y="5.5" width="7" height="5" rx=".8" stroke-dasharray="1.5 1.5"/>',
  Label: '<path d="M4 12.5 7.5 3.5h1l3.5 9M5.3 9.5h5.4"/>',
  Button: '<rect x="1.8" y="4.5" width="12.4" height="7" rx="2"/><path d="M5.5 8h5"/>',
  TextBox: '<rect x="1.8" y="4.5" width="12.4" height="7" rx="1.5"/><path d="M4.5 6.5v3"/>',
  CheckBox: '<rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M5 8.2l2 2 4-4.4"/>',
  control: '<rect x="2.5" y="2.5" width="11" height="11" rx="2"/>',
  LinkLabel: '<path d="M6.5 9.5 9.5 6.5"/><path d="M7.2 4.6 8.4 3.4a2.6 2.6 0 0 1 3.7 3.7L10.9 8.3M8.8 11.4 7.6 12.6a2.6 2.6 0 0 1-3.7-3.7l1.2-1.2"/>',
  RadioButton: '<circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="2.2" fill="currentColor"/>',
  ComboBox: '<rect x="1.8" y="4.5" width="12.4" height="7" rx="1.5"/><path d="M9.8 7.2 11 8.6l1.2-1.4"/>',
  ListBox: '<rect x="2.5" y="2" width="11" height="12" rx="1.5"/><path d="M5 5.5h6M5 8h6M5 10.5h4"/>',
  NumericUpDown: '<rect x="1.8" y="4" width="12.4" height="8" rx="1.5"/><path d="M10.5 4v8M11.5 6.3l.8-.8.8.8M11.5 9.7l.8.8.8-.8"/>',
  TrackBar: '<path d="M2 8h12"/><circle cx="6" cy="8" r="2" fill="currentColor"/>',
  DateTimePicker: '<rect x="2.5" y="3" width="11" height="10.5" rx="1.5"/><path d="M2.5 6.3h11M5.5 1.8v2.4M10.5 1.8v2.4"/>',
  ProgressBar: '<rect x="1.8" y="6" width="12.4" height="4" rx="2"/><path d="M3.5 8h5" stroke-width="2.2"/>',
  PictureBox: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><circle cx="6" cy="6.3" r="1.3"/><path d="m2.5 12 3.8-3.8 2.4 2.4 1.8-1.8 3 3"/>',
  DataGrid: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M2 6h12M2 9.5h12M6.5 2.5v11"/>',
  GroupBox: '<path d="M5 3.5H3.5a1.5 1.5 0 0 0-1.5 1.5v7a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5V5a1.5 1.5 0 0 0-1.5-1.5H10"/><path d="M6.3 3.5h2.4"/>',
  TabControl: '<path d="M2 5.5h12v7a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12.5z"/><path d="M2 5.5V4a1.5 1.5 0 0 1 1.5-1.5h3l1 3"/>',
  TabPage: '<path d="M3 3.5h10v9H3z"/><path d="M3 6h10"/>',
  MenuStrip: '<rect x="1.8" y="3" width="12.4" height="3.5" rx="1"/><path d="M4 9.5h6M4 12h4"/>',
  MenuItem: '<path d="M3 5h10M3 8h10M3 11h6"/>',
  MenuSeparator: '<path d="M2.5 8h11" stroke-dasharray="2 1.5"/>',
  TreeView: '<path d="M3 3h4M5 3v9.5M5 7.5h3M5 12.5h3"/><rect x="9" y="6" width="5" height="3" rx=".8"/><rect x="9" y="11" width="5" height="3" rx=".8"/>',
  ListView: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M2 5.5h12M5 8h7M5 10.5h7"/><path d="M3.5 8h.1M3.5 10.5h.1"/>',
  SplitContainer: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M7 2.5v11"/>',
  SplitterPanel: '<rect x="3" y="3" width="10" height="10" rx="1.5"/>',
  ToolStrip: '<rect x="1.8" y="4" width="12.4" height="8" rx="1.5"/><path d="M4.5 8h2M9.5 8h2M8 6v4"/>',
  StatusStrip: '<rect x="1.8" y="2.5" width="12.4" height="11" rx="1.5"/><path d="M1.8 10.5h12.4M4 12h4"/>',
  ToolStripButton: '<rect x="3" y="4" width="10" height="8" rx="1.5"/><path d="M8 6v4M6 8h4"/>',
  ToolStripSeparator: '<path d="M8 3v10"/>',
  StatusLabel: '<path d="M3 8h10M3 11h6"/><rect x="1.8" y="2.5" width="12.4" height="11" rx="1.5"/>',
  CheckedListBox: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><rect x="4" y="5" width="2.4" height="2.4" rx=".5"/><path d="M8 6.2h4M8 10h4"/><rect x="4" y="8.8" width="2.4" height="2.4" rx=".5"/>',
  MaskedTextBox: '<rect x="1.8" y="4.5" width="12.4" height="7" rx="1.5"/><path d="M4 9.5h1.5M7.2 9.5h1.5M10.4 9.5h1.5"/>',
  MonthCalendar: '<rect x="2" y="3" width="12" height="11" rx="1.5"/><path d="M2 6h12M5 2v2M11 2v2M5 9h1M8 9h1M11 9h1M5 11.5h1M8 11.5h1"/>',
  RichTextBox: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M4.5 5.5h7M4.5 8h5M4.5 10.5h6"/>',
  ErrorProvider: '<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.5M8 10.8v.2"/>',
  NotifyIcon: '<rect x="1.8" y="9" width="12.4" height="4.5" rx="1"/><circle cx="11.5" cy="11.2" r="1"/><path d="M5 6.5 8 3.5l3 3"/>',
  Expander: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M2 6.5h12M10 4.2l1.2 1.1 1.2-1.1"/>',
  Flyout: '<rect x="2" y="5" width="12" height="9" rx="1.5"/><path d="M5 5l2-2.5L9 5"/>',
  Timer: '<circle cx="8" cy="9" r="5"/><path d="M8 6.5V9l1.8 1.2M6.5 2h3"/>',
  StackPanel: '<rect x="3" y="2" width="10" height="3" rx=".8"/><rect x="3" y="6.5" width="10" height="3" rx=".8"/><rect x="3" y="11" width="10" height="3" rx=".8"/>',
  FlowLayoutPanel: '<rect x="2" y="3" width="4" height="4" rx=".8"/><rect x="7.5" y="3" width="6.5" height="4" rx=".8"/><rect x="2" y="9" width="7" height="4" rx=".8"/>',
  TableLayoutPanel: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M8 2.5v11M2 8h12"/>',
  SettingsCard: '<rect x="1.8" y="4" width="12.4" height="8" rx="1.5"/><path d="M4 7h4M4 9.2h2.5"/><circle cx="11.2" cy="8" r="1.2"/>',
  ToggleSwitch: '<rect x="1.8" y="5" width="12.4" height="6" rx="3"/><circle cx="11" cy="8" r="1.6" fill="currentColor"/>',
  ProgressRing: '<path d="M8 2.5a5.5 5.5 0 1 1-5.5 5.5"/>',
  InfoBar: '<rect x="1.8" y="4" width="12.4" height="8" rx="1.5"/><path d="M5 7v3M5 5.8v.1M7.5 8h4.5"/>',
  HtmlView: '<rect x="1.8" y="3" width="12.4" height="10" rx="1.5"/><path d="M6 6.5 4.5 8 6 9.5M10 6.5l1.5 1.5L10 9.5M8.6 6 7.4 10"/>',
  WindowButtons: '<rect x="1.8" y="3" width="12.4" height="10" rx="1.5"/><path d="M2 6h12M8.5 4.5h1.2M11 4.5h1.2"/>',
  NavigationView: '<rect x="1.8" y="2.5" width="12.4" height="11" rx="1.5"/><path d="M5.5 2.5v11M3.2 5.5h1M3.2 8h1"/>',
  NavigationItem: '<path d="M3 8h10"/><circle cx="4.5" cy="8" r="1.5"/>',
  ContextMenu: '<rect x="4" y="2.5" width="9.5" height="11" rx="1.5"/><path d="M6 5.5h5.5M6 8h5.5M6 10.5h3.5M2 4.5l1.5 1.5"/>',
};

export function icon(name, cls = 'i') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 16 16');
  s.setAttribute('class', cls);
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = P[name] || P.control;
  return s;
}

// ------------------------------------------------------------------ menus

let openMenu = null;

export function closeMenu() {
  if (!openMenu) return;
  openMenu.node.remove();
  openMenu.onClose?.();
  openMenu = null;
}

/**
 * items: [{ label, key, icon, checked, disabled, run }, '-' ...]
 * at: element (opens below it) or { x, y }.
 */
export function menu(items, at, onClose) {
  closeMenu();
  const node = el('div.menu', { role: 'menu' });
  const rows = [];
  for (const it of items) {
    if (it === '-') { node.append(el('div.ms')); continue; }
    if (!it) continue;
    const row = el('div.mi' + (it.disabled ? '.dis' : ''), { role: 'menuitem', tabindex: -1 },
      el('span.ck', it.checked ? icon('check') : it.icon ? icon(it.icon) : null),
      el('span', it.label),
      it.key ? el('span.k', it.key) : null);
    if (!it.disabled) row.addEventListener('click', () => { closeMenu(); it.run?.(); });
    rows.push(row);
    node.append(row);
  }
  document.body.append(node);
  let x, y;
  if (at instanceof Element) { const r = at.getBoundingClientRect(); x = r.left; y = r.bottom + 4; }
  else { x = at.x; y = at.y; }
  const mr = node.getBoundingClientRect();
  node.style.left = Math.max(4, Math.min(x, innerWidth - mr.width - 4)) + 'px';
  node.style.top = Math.max(4, Math.min(y, innerHeight - mr.height - 4)) + 'px';
  openMenu = { node, onClose };

  let idx = -1;
  node.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      idx = (idx + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length;
      rows.forEach((r, i) => r.classList.toggle('act', i === idx));
      rows[idx].focus();
    } else if (e.key === 'Enter' && idx >= 0) rows[idx].click();
  });
  node.tabIndex = -1;
  node.focus();
  return node;
}

document.addEventListener('pointerdown', e => { if (openMenu && !openMenu.node.contains(e.target)) closeMenu(); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && openMenu) { e.stopPropagation(); closeMenu(); } }, true);
window.addEventListener('blur', closeMenu);
window.addEventListener('resize', closeMenu);

// ------------------------------------------------------------------ dialogs

/**
 * Content dialog. buttons: [{ label, kind: 'pri'|'dng'|'', value }]. Esc = cancel (value null).
 * content: an element under the text. wide: a wider dialog.
 * field: { label, value, placeholder, validate(v) -> error text or '' } returns { button, value }.
 */
export function dialog({ title, text, buttons, field, focus = 0, content = null, wide = false }) {
  return new Promise(resolve => {
    const scrim = el('div.scrim');
    let input = null, errEl = null;
    const done = (button) => {
      if (button != null && field && input && field.validate) {
        const err = field.validate(input.value.trim());
        if (err && button.kind === 'pri') { errEl.textContent = err; input.focus(); return; }
      }
      scrim.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve({ button: button ? button.value : null, value: input ? input.value.trim() : null });
    };
    const body = el('div.db', el('h3', title), text ? el('p', text) : null, content);
    if (field) {
      input = el('input.in', { value: field.value || '', placeholder: field.placeholder || '', spellcheck: false });
      errEl = el('div.err');
      input.addEventListener('input', () => { errEl.textContent = field.validate ? field.validate(input.value.trim()) || '' : ''; });
      body.append(el('div.fld', field.label ? el('label', field.label) : null, input, errEl));
    }
    const btns = buttons.map(b => el('button.btn' + (b.kind ? '.' + b.kind : ''), { onclick: () => done(b) }, b.label));
    const dlg = el('div.dlg' + (wide ? '.wide' : ''), { role: 'dialog', 'aria-modal': 'true' }, body, el('div.df', btns));
    scrim.append(dlg);
    document.body.append(scrim);
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); }
      else if (e.key === 'Enter' && input && document.activeElement === input) { e.preventDefault(); done(buttons.find(b => b.kind === 'pri') || buttons[0]); }
    };
    document.addEventListener('keydown', onKey, true);
    (input || btns[focus] || btns[0]).focus();
    if (input) input.select();
  });
}

export async function confirm(title, text, ok, okKind = 'pri') {
  const r = await dialog({ title, text, buttons: [{ label: ok, kind: okKind, value: true }, { label: t('common.cancel'), value: false }], focus: okKind === 'dng' ? 1 : 0 });
  return r.button === true;
}

export async function prompt(title, label, value, validate) {
  const r = await dialog({ title, field: { label, value, validate }, buttons: [{ label: t('common.ok'), kind: 'pri', value: true }, { label: t('common.cancel'), value: false }] });
  return r.button === true ? r.value : null;
}

// ------------------------------------------------------------------ toasts

let toastHost = null;

export function toast(text, kind = 'info', ms = 4000) {
  toastHost ||= document.body.appendChild(el('div.toasts'));
  const n = el('div.toast.' + kind, icon(kind === 'ok' ? 'ok' : kind), el('div', text));
  toastHost.append(n);
  n.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 167, easing: 'cubic-bezier(0,0,0,1)' });
  setTimeout(() => n.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120 }).onfinish = () => n.remove(), ms);
}

// ------------------------------------------------------------------ tooltips (data-tip, data-tip-key for i18n)

let tipNode = null, tipTimer = 0;
document.addEventListener('pointerover', e => {
  const target = e.target.closest?.('[data-tip],[data-tip-key]');
  clearTimeout(tipTimer);
  tipNode?.remove(); tipNode = null;
  if (!target) return;
  tipTimer = setTimeout(() => {
    const text = target.dataset.tipKey ? t(target.dataset.tipKey) : target.dataset.tip;
    if (!text) return;
    const r = target.getBoundingClientRect();
    tipNode = document.body.appendChild(el('div.tip', text));
    const tr = tipNode.getBoundingClientRect();
    tipNode.style.left = Math.max(4, Math.min(r.left + r.width / 2 - tr.width / 2, innerWidth - tr.width - 4)) + 'px';
    tipNode.style.top = (r.bottom + 6 + tr.height > innerHeight ? r.top - tr.height - 6 : r.bottom + 6) + 'px';
  }, 550);
});
document.addEventListener('pointerdown', () => { clearTimeout(tipTimer); tipNode?.remove(); tipNode = null; }, true);

// ------------------------------------------------------------------ right click
// The browser's own menu is off (it would be in the OS language). Panels add their own menus;
// text fields get this one; everywhere else right click does nothing.

function editable(n) {
  return n && ((n.tagName === 'INPUT' && /^(text|search|number|email|url|password|)$/i.test(n.type)) || n.tagName === 'TEXTAREA');
}

async function pasteInto(input) {
  let text = null;
  try { text = await call('clip.read'); } catch { }
  if (text == null) { try { text = await navigator.clipboard.readText(); } catch { return; } }
  input.focus();
  // insertText keeps the field's own undo and raises 'input' like typing.
  if (!document.execCommand('insertText', false, text)) {
    const a = input.selectionStart, b = input.selectionEnd;
    input.setRangeText(text, a, b, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

export function textMenu(input, at) {
  input.focus();
  const ro = input.readOnly || input.disabled;
  const sel = input.selectionStart !== input.selectionEnd;
  const pw = input.type === 'password';
  const exec = cmd => () => { input.focus(); document.execCommand(cmd); };
  menu([
    { label: t('edit.undo'), key: 'Ctrl+Z', disabled: ro, run: exec('undo') },
    '-',
    { label: t('edit.cut'), key: 'Ctrl+X', disabled: ro || !sel || pw, run: exec('cut') },
    { label: t('edit.copy'), key: 'Ctrl+C', disabled: !sel || pw, run: exec('copy') },
    { label: t('edit.paste'), key: 'Ctrl+V', disabled: ro, run: () => pasteInto(input) },
    { label: t('edit.delete'), key: 'Del', disabled: ro || !sel, run: exec('delete') },
    '-',
    { label: t('edit.selectAll'), key: 'Ctrl+A', disabled: !input.value, run: () => { input.focus(); input.select(); } },
  ], at);
}

document.addEventListener('contextmenu', e => {
  if (e.defaultPrevented) return;          // a panel showed its own menu
  e.preventDefault();
  if (editable(e.target)) textMenu(e.target, { x: e.clientX, y: e.clientY });
});

export { applyI18n };
