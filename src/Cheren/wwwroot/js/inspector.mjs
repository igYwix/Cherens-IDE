// Properties and events of the selection (WinForms' property grid with its ⚡ tab).
import { el, icon, menu, toast } from './ui.mjs';
import { t, has } from './i18n.mjs';
import { FORM, isIdentifier } from './doc.mjs';
import { rowsFor, STYLE_KEYS, styleWith } from './props.mjs';
import { anchors, anchorString } from './layout.mjs';

export class Inspector {
  constructor(app, host) {
    this.app = app;
    this.tab = 'props';
    this.host = host;
    this.tabs = el('div.itabs',
      this.btnProps = el('button', { onclick: () => this.show('props') }, icon('list'), el('span', { dataset: { i18n: 'insp.properties' } })),
      this.btnEvents = el('button', { onclick: () => this.show('events') }, icon('bolt'), el('span', { dataset: { i18n: 'insp.events' } })));
    this.body = el('div.sb');
    host.append(this.tabs, this.body);
    this.editor = null;
    // A change made while typing waits (refresh) until focus leaves our fields; then the grid catches up.
    // (pending used to be set and never read: the grid kept showing, and editing from, the old values.)
    // A field's change fires as the user clicks (or tabs) into the next field: re-rendering right then
    // destroyed the field being clicked, focus fell to the page and the next keys went to the canvas.
    this.body.addEventListener('change', () => { this.changing = true; setTimeout(() => { this.changing = false; this.flush(); }); }, true);
    this.body.addEventListener('focusout', () => setTimeout(() => this.flush()));
  }

  /** Focus is in one of our text fields / lists. */
  typing() {
    const a = document.activeElement;
    return !!a && this.body.contains(a) && a.matches('input,textarea,select');
  }

  /** Draws what waited for the user to leave a field. */
  flush() { if (this.pending && !this.changing && !this.typing()) this.render(); }

  show(tab) { this.tab = tab; this.render(); }

  bind(editor) { this.editor = editor; this.render(); }

  /** Re-renders unless the user is typing in one of our fields (it would lose focus). */
  refresh() {
    if (this.changing || this.typing()) {
      this.pending = true;
      return;
    }
    this.render();
  }

  render() {
    this.pending = false;
    this.btnProps.classList.toggle('on', this.tab === 'props');
    this.btnEvents.classList.toggle('on', this.tab === 'events');
    const b = this.body;
    const scroll = b.scrollTop;
    // Keyboard focus stays on the same place in the grid (Tab after a change landed on the page).
    const focusables = () => [...b.querySelectorAll('input,textarea,select,button')];
    const fi = b.contains(document.activeElement) ? focusables().indexOf(document.activeElement) : -1;
    const restore = () => { if (fi >= 0 && !b.contains(document.activeElement)) focusables()[fi]?.focus({ preventScroll: true }); };
    b.textContent = '';
    const ed = this.editor;
    if (!ed) { b.append(el('div.empty', t('insp.nothing'))); return; }
    if (ed.isCode) { b.append(el('div.empty', t('insp.codeTab'))); return; }

    const ids = ed.selection.length ? ed.selection : [FORM];
    if (ids.length > 1) return this.renderMany(ids);
    const id = ids[0];
    const def = ed.doc.get(id);
    if (!def) return;
    const type = id === FORM ? 'Form' : def.type;

    // Header: name (rename) + type.
    const name = el('input.in.num', { value: id === FORM ? ed.doc.formClass.split('.').pop() : id, spellcheck: false, disabled: id === FORM, 'aria-label': t('insp.name') });
    if (id !== FORM) {
      const commit = () => {
        const v = name.value.trim();
        if (v === id) return;
        try { ed.doc.rename(id, v); }
        catch (e) { toast(t(e.code || 'errors.badIdentifier', ...(e.args || [v])), 'error'); name.value = id; }
      };
      name.addEventListener('change', commit);
      name.addEventListener('keydown', e => { if (e.key === 'Enter') name.blur(); if (e.key === 'Escape') { name.value = id; name.blur(); } });
    }
    b.append(el('div.ihead', name, el('span.ty', type)));

    if (this.tab === 'events') this.renderEvents(id, type);
    else this.renderProps(id, type, def);
    b.scrollTop = scroll;
    restore();
  }

  renderMany(ids) {
    const ed = this.editor;
    const types = [...new Set(ids.map(i => (i === FORM ? 'Form' : ed.doc.get(i)?.type)))];
    this.body.append(el('div.ihead', el('b', t('insp.many', ids.length)), el('span.ty', types.join(', '))));
    // Shared, simple properties can be set on all at once.
    const shared = ['text', 'enabled', 'visible', 'anchor', 'width', 'height'];
    for (const name of shared) {
      if (ids.includes(FORM)) break;
      const vals = ids.map(i => ed.doc.get(i)[name]);
      const same = vals.every(v => JSON.stringify(v) === JSON.stringify(vals[0]));
      this.body.append(this.row({ name, ...(name === 'text' ? { type: 'text' } : name === 'anchor' ? { type: 'anchor' } : name === 'width' || name === 'height' ? { type: 'number' } : { type: 'bool', def: true }) },
        same ? vals[0] : undefined, v => {
          const patches = {};
          for (const i of ids) patches[i] = { [name]: v };
          ed.doc.setMany(patches, 'props');
        }, !same));
    }
    this.body.append(el('div.hint', t('insp.manyHint')));
  }

  renderProps(id, type, def) {
    const ed = this.editor;
    const set = (name, v, key) => ed.doc.setProps(id, { [name]: v }, 'props', key ?? null);
    const parent = type === 'Form' ? undefined : ed.doc.parentOf(id);
    const parentType = parent === undefined ? undefined : parent === ed.doc.schema ? 'Form' : parent.type;
    for (const g of rowsFor(this.app.catalog, type === 'Form' && ed.doc.isUserControl ? 'UserControlRoot' : type, parentType, def)) {
      this.body.append(el('div.grp', t('insp.groups.' + g.group)));
      const rows = [...g.rows];
      while (rows.length) {
        const r = rows.shift();
        // Pairs: x/y, width/height, minWidth/minHeight.
        const pairOf = { x: 'y', width: 'height', minWidth: 'minHeight' }[r.name];
        const p2 = pairOf && rows.find(x => x.name === pairOf);
        if (p2) {
          rows.splice(rows.indexOf(p2), 1);
          this.body.append(this.pairRow(r, p2, def, id, set));
          continue;
        }
        // get = the value now: multi-value editors (style, animations) build on it, not on what was rendered,
        // or editing a second style value put the first one back (the grid does not re-render while typing).
        this.body.append(this.row(r, def[r.name], v => set(r.name, v, `${id}.${r.name}`), false, def, () => ed.doc.get(id)?.[r.name]));
      }
    }
    if (id === FORM) {
      this.body.append(el('div.grp', t('insp.groups.size')));
      this.body.append(this.pairRow({ name: 'width', type: 'number' }, { name: 'height', type: 'number' }, def, id, (n, v) => {
        // Form size changes move anchored controls, as dragging the frame does.
        ed.app.resizeForm(ed, n === 'width' ? v : def.width, n === 'height' ? v : def.height);
      }));
    }
  }

  pairRow(a, b, def, id, set) {
    const auto = this.editor.canvas?.rect(id);
    const mk = (r, measured) => {
      const v = def[r.name];
      const input = el('input.in.num', { value: v ?? '', placeholder: v == null && r.auto ? (measured != null ? String(Math.round(measured)) : t('insp.auto')) : '', spellcheck: false, 'aria-label': r.name });
      input.addEventListener('change', () => {
        const s = input.value.trim();
        if (s === '' && r.auto) return set(r.name, undefined);
        const n = Number(s);
        if (!Number.isFinite(n)) { input.value = v ?? ''; return; }
        set(r.name, Math.round(n));
      });
      input.addEventListener('keydown', e => numberKeys(e, input));
      return input;
    };
    const label = el('label', a.name + ' / ' + b.name);
    const row = el('div.prop' + (def[a.name] != null || def[b.name] != null ? '.set' : ''), label,
      el('div.pair', mk(a, a.name === 'width' ? auto?.w : null), mk(b, b.name === 'height' ? auto?.h : null)));
    tipFor(label, a.name);
    return row;
  }

  /** One property row. mixed = several controls with different values. */
  row(r, value, set, mixed = false, def = null, get = () => value) {
    const label = el('label', r.name);
    tipFor(label, r.name);
    let ctl;
    switch (r.type) {
      case 'bool': {
        const on = value ?? r.def ?? false;
        ctl = el('button.sw' + (on && !mixed ? '.on' : '') + (mixed ? '.mixed' : ''), { role: 'switch', 'aria-checked': String(on), 'aria-label': r.name, onclick: () => set(mixed ? true : !on) });
        break;
      }
      case 'number': {
        ctl = el('input.in.num', { value: mixed ? '' : value ?? '', placeholder: mixed ? '—' : '', spellcheck: false, 'aria-label': r.name });
        ctl.addEventListener('change', () => {
          const s = ctl.value.trim();
          if (s === '') return set(undefined);
          const n = Number(s);
          if (!Number.isFinite(n) || (r.min != null && n < r.min) || (r.max != null && n > r.max)) { ctl.value = get() ?? ''; return; }
          // Fractional rows (opacity) keep two decimals; the rest are whole pixels. (Opacity 0.5 used to become 1.)
          set(r.step && r.step < 1 ? Math.round(n * 100) / 100 : Math.round(n));
        });
        ctl.addEventListener('keydown', e => numberKeys(e, ctl, r.step));
        break;
      }
      case 'enum': {
        const opts = r.options(def?.type, this.editor?.doc) || [];
        ctl = el('select.dd', { 'aria-label': r.name },
          el('option', { value: '' }, mixed ? '—' : (r.def ? `(${r.def})` : '')),
          opts.map(o => el('option', { value: o, selected: o === value }, o)));
        ctl.addEventListener('change', () => set(ctl.value || undefined));
        break;
      }
      case 'color': {
        // Swatch (the system colour dialog) + text: any CSS colour ("#1e1e1e", "rgb(...)", "transparent"); empty = the theme's.
        const hex = v => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : /^#[0-9a-f]{3}$/i.test(v || '') ? '#' + [...v.slice(1)].map(c => c + c).join('') : null);
        const text = el('input.in.num', { value: mixed ? '' : value ?? '', placeholder: mixed ? '—' : r.placeholder || t('insp.themeColor'), spellcheck: false, 'aria-label': r.name });
        const pick = el('input', { type: 'color', value: hex(value) || '#6f5fd0', 'aria-label': r.name });
        pick.classList.toggle('none', !hex(value) && !value);
        pick.addEventListener('input', () => { text.value = pick.value; pick.classList.remove('none'); set(pick.value); });
        text.addEventListener('change', () => { const v = text.value.trim(); if (hex(v)) pick.value = hex(v); pick.classList.toggle('none', !v); set(v || undefined); });
        text.addEventListener('keydown', e => { if (e.key === 'Enter') text.blur(); });
        ctl = el('div.clr', pick, text);
        break;
      }
      case 'image': {
        // Path relative to the project ("assets/logo.png"); "…" copies a picked file into assets/.
        const text = el('input.in.num', { value: mixed ? '' : value ?? '', placeholder: mixed ? '—' : r.placeholder || 'assets/picture.png', spellcheck: false, 'aria-label': r.name });
        text.addEventListener('change', () => set(text.value.trim() || undefined));
        text.addEventListener('keydown', e => { if (e.key === 'Enter') text.blur(); });
        const browse = el('button.tb', { dataset: { tipKey: 'insp.pickImage' }, 'aria-label': t('insp.pickImage'), onclick: async () => {
          const rel = await this.app.pickImage(this.editor);
          if (rel) { text.value = rel; set(rel); }
        } }, icon('folder'));
        ctl = el('div.clr', text, browse);
        break;
      }
      case 'font': ctl = fontEditor(this.app, mixed ? {} : value || {}, set, () => get() || {}); break;
      case 'anchor': ctl = anchorPicker(mixed ? null : value, set); break;
      case 'lines': {
        // One item per line (ComboBox / ListBox items).
        ctl = el('textarea.in', { spellcheck: false, rows: 4, placeholder: t('insp.onePerLine') }, Array.isArray(value) ? value.join('\n') : '');
        ctl.addEventListener('change', () => {
          const lines = ctl.value.split('\n').map(x => x.trimEnd()).filter(x => x.length);
          set(lines.length ? lines : undefined);
        });
        break;
      }
      case 'columns': {
        // "Header" or "Header | width" per line.
        const text = (value || []).map(c => (typeof c === 'string' ? c : (c.header ?? c.name ?? '') + (c.width ? ' | ' + c.width : ''))).join('\n');
        ctl = el('textarea.in', { spellcheck: false, rows: 4, placeholder: 'Name | 160' }, text);
        ctl.addEventListener('change', () => {
          const cols = ctl.value.split('\n').map(x => x.trim()).filter(Boolean).map(line => {
            const [h, w] = line.split('|').map(x => x.trim());
            const n = Number(w);
            return w && Number.isFinite(n) ? { header: h, width: Math.round(n) } : { header: h };
          });
          set(cols.length ? cols : undefined);
        });
        break;
      }
      case 'style': ctl = styleEditor(value || {}, set, () => get() || {}); break;
      case 'animations': ctl = animEditor(this.app.catalog, value || [], set, () => get() || []); break;
      case 'code': {
        ctl = el('textarea.in', { spellcheck: false, rows: 5 }, value ?? '');
        ctl.addEventListener('change', () => set(ctl.value === '' ? undefined : ctl.value));
        break;
      }
      case 'json': {
        ctl = el('textarea.in', { spellcheck: false, rows: 3 }, value === undefined ? '' : JSON.stringify(value, null, 1));
        ctl.addEventListener('change', () => {
          const s = ctl.value.trim();
          if (!s) return set(undefined);
          try { set(JSON.parse(s)); ctl.parentElement.classList.remove('err'); }
          catch { ctl.parentElement.classList.add('err'); }
        });
        break;
      }
      default: {
        if (r.placeholder && !mixed) {
          const inp = el('input.in' + (r.mono ? '.num' : ''), { value: value ?? '', placeholder: r.placeholder, spellcheck: false, 'aria-label': r.name });
          inp.addEventListener('input', () => set(inp.value === '' ? undefined : inp.value, `${this.editor?.primary}.${r.name}`));
          inp.addEventListener('keydown', e => { if (e.key === 'Enter') inp.blur(); });
          ctl = inp;
          break;
        }
        ctl = r.multiline
          ? el('input.in', { value: mixed ? '' : value ?? '', placeholder: mixed ? '—' : '', spellcheck: false, 'aria-label': r.name })
          : el('input.in' + (r.mono ? '.num' : ''), { value: mixed ? '' : value ?? '', placeholder: mixed ? '—' : '', spellcheck: false, 'aria-label': r.name });
        // Live while typing (one undo step per field), committed on change.
        ctl.addEventListener('input', () => set(ctl.value === '' ? undefined : ctl.value));
        ctl.addEventListener('keydown', e => { if (e.key === 'Enter') ctl.blur(); });
      }
    }
    const wide = ['style', 'animations', 'json', 'lines', 'columns', 'code', 'font'].includes(r.type);
    const row = wide
      ? el('div', el('div.prop' + (value !== undefined ? '.set' : ''), label, el('span')), el('div', { style: { padding: '0 12px 6px' } }, ctl))
      : el('div.prop' + (value !== undefined ? '.set' : ''), label, ctl);
    return row;
  }

  renderEvents(id, type) {
    const ed = this.editor;
    const events = type === 'Form' ? (ed.doc.isUserControl ? this.app.catalog.userControlEvents || ['Load'] : this.app.catalog.formEvents) : this.app.catalog.controls.find(c => c.name === type)?.events || [];
    const common = new Set(this.app.catalog.commonEvents || []);
    let shownCommon = false;
    for (const evt of events) {
      // The control's own events first; the mouse/keyboard events every control has under their own heading.
      if (common.has(evt) && !shownCommon) { shownCommon = true; this.body.append(el('div.grp', t('insp.commonEvents'))); }
      const handler = ed.doc.getHandler(id, evt);
      const raw = ed.doc.get(id).events?.[evt];
      const input = el('input.in', { value: handler || '', placeholder: '', spellcheck: false, 'aria-label': evt });
      input.addEventListener('dblclick', () => ed.bindEvent(id, evt, input.value.trim() || null));
      // One place applies what was typed. Enter used to bind (re-adding the old handler when the box was
      // emptied) and the blur that followed applied the box again (removing it): the event vanished and came back.
      const apply = bind => {
        const v = input.value.trim();
        if (v && !isIdentifier(v)) { toast(t('errors.badIdentifier', v), 'error'); input.value = ed.doc.getHandler(id, evt) || ''; return; }
        if (!v) { if (ed.doc.getHandler(id, evt)) ed.doc.setEvent(id, evt, null); return; }   // emptied = unbind
        if (bind) ed.bindEvent(id, evt, v);
        else if (ed.doc.getHandler(id, evt) !== v) ed.doc.setEvent(id, evt, v);
      };
      let applied = false;
      input.addEventListener('change', () => { if (applied) { applied = false; return; } apply(false); });
      input.addEventListener('focus', () => { applied = false; });
      input.addEventListener('input', () => { applied = false; });   // typed again after Enter: the blur applies it
      input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); applied = true; apply(true); } });
      const go = el('button.tb', { dataset: { tipKey: handler ? 'insp.gotoHandler' : 'insp.createHandler' }, onclick: () => ed.gotoHandler(id, evt) }, icon(handler ? 'goto' : 'plus'));
      const label = el('label', evt);
      tipFor(label, 'event.' + evt);
      this.body.append(el('div.evt' + (handler ? '.bound' : ''), label, input, go));
      if (handler && evt !== 'TextChanged' && !(type === 'Form')) {
        const busy = typeof raw === 'object' && raw?.busy === true;
        const sw = el('button.sw' + (busy ? '.on' : ''), { role: 'switch', 'aria-checked': String(busy), onclick: () => ed.doc.setBusy(id, evt, !busy) });
        this.body.append(el('div.evt-opts', sw, el('span', { dataset: { tipKey: 'insp.busyTip' } }, t('insp.busy'))));
      }
    }
    this.body.append(el('div.hint', t('insp.eventsHint')));
  }
}

function tipFor(label, key) {
  const k = 'propsHelp.' + key;
  if (has(k)) label.dataset.tipKey = k;
}

function numberKeys(e, input, step = 1) {
  if (e.key === 'Enter') { input.blur(); return; }
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
  e.preventDefault();
  let n = Number(input.value || input.placeholder || 0);
  if (!Number.isFinite(n)) n = Number(input.value) || 0;   // a word as placeholder ("Size px")
  const d = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 8 : 1) * step;
  input.value = String(step < 1 ? Math.round((n + d) * 100) / 100 : Math.round(n + d));
  input.dispatchEvent(new Event('change'));
}

function anchorPicker(value, set) {
  const a = value == null ? { L: true, T: true } : anchors({ anchor: value });
  const box = el('div.anchor', el('div.core'));
  for (const [k, cls] of [['T', 't'], ['B', 'b'], ['L', 'l'], ['R', 'r']]) {
    box.append(el('button.' + cls + (a[k] ? '.on' : ''), {
      'aria-label': { T: 'top', B: 'bottom', L: 'left', R: 'right' }[k],
      'aria-pressed': String(!!a[k]),
      onclick: () => { const n = { ...a, [k]: !a[k] }; const s = anchorString(n); set(s === 'top,left' ? undefined : s || 'none'); },
    }));
  }
  return el('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } }, box, el('span', { style: { color: 'var(--fg3)', fontSize: '12px' } }, value || 'top,left'));
}

function styleEditor(style, set, get) {
  const wrap = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } });
  const emit = next => set(Object.keys(next).length ? next : undefined);
  for (const k of Object.keys(style)) {
    let cur = k;   // this row's key as it is now (renaming it and then editing its value is one row)
    const key = el('input.in.num', { value: k, spellcheck: false });
    const val = el('input.in.num', { value: String(style[k]), spellcheck: false });
    const rm = el('button.tb', { 'aria-label': t('common.remove'), onclick: () => { const n = { ...get() }; delete n[cur]; emit(n); } }, icon('close'));
    const commit = () => {
      const nk = key.value.trim();
      emit(styleWith(get(), cur, nk, parseValue(val.value)));
      cur = nk || cur;
    };
    key.addEventListener('change', commit);
    val.addEventListener('change', commit);
    for (const i of [key, val]) i.addEventListener('keydown', e => { if (e.key === 'Enter') i.blur(); });
    wrap.append(el('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: '4px' } }, key, val, rm));
  }
  const add = el('button.btn', { style: { height: '28px', alignSelf: 'flex-start' }, onclick: () => {
    const now = get();
    menu(STYLE_KEYS.filter(k => !(k in now)).map(k => ({ label: k, run: () => emit({ ...get(), [k]: k === 'fontSize' ? 14 : k === 'opacity' ? 1 : '' }) })), add);
  } }, t('insp.addStyle'));
  wrap.append(add);
  return wrap;
}

/** WinForms' Font: family, size (px), bold / italic / underline / strikeout. Off = not set (the theme's). */
function fontEditor(app, font, set, get) {
  const emit = patch => {
    const n = { ...get(), ...patch };
    for (const k of Object.keys(n)) if (n[k] === undefined || n[k] === '' || n[k] === false) delete n[k];
    set(Object.keys(n).length ? n : undefined);
  };
  const listId = 'insp-fonts';
  const family = el('input.in', { value: font.family ?? '', placeholder: t('insp.fontFamily'), spellcheck: false, 'aria-label': t('insp.fontFamily'), list: listId });
  family.addEventListener('change', () => emit({ family: family.value.trim() || undefined }));
  family.addEventListener('keydown', e => { if (e.key === 'Enter') family.blur(); });
  // Installed families as suggestions (one shared datalist).
  if (!document.getElementById(listId)) {
    const dl = el('datalist', { id: listId });
    document.body.append(dl);
    app.fontFamilies().then(list => dl.append(...(list || []).map(f => el('option', { value: f }))));
  }
  const size = el('input.in.num', { value: font.size ?? '', placeholder: t('insp.fontSize'), spellcheck: false, 'aria-label': t('insp.fontSize') });
  size.addEventListener('change', () => {
    const s = size.value.trim(), n = Number(s);
    if (s && !(Number.isFinite(n) && n > 0)) { size.value = get().size ?? ''; return; }
    emit({ size: s ? Math.round(n * 2) / 2 : undefined });
  });
  size.addEventListener('keydown', e => numberKeys(e, size));
  const flag = (k, label, glyph) => {
    const b = el('button.tb.fflag' + (font[k] ? '.on' : ''), { 'aria-label': t(label), 'aria-pressed': String(!!font[k]), dataset: { tipKey: label }, onclick: () => emit({ [k]: !get()[k] }) }, glyph);
    b.classList.add('f-' + k);
    return b;
  };
  return el('div.fnt', family, el('div.fnt-row', size,
    flag('bold', 'insp.bold', 'B'), flag('italic', 'insp.italic', 'I'), flag('underline', 'insp.underline', 'U'), flag('strikeout', 'insp.strikeout', 'S')));
}

function animEditor(catalog, list, set, get) {
  const wrap = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } });
  const emit = next => set(next.length ? next : undefined);
  list.forEach((a, i) => {
    const upd = patch => { const n = get().map(x => ({ ...x })); if (!n[i]) return; Object.assign(n[i], patch); for (const k in n[i]) if (n[i][k] === '' || n[i][k] == null) delete n[i][k]; emit(n); };
    const on = el('select.dd', {}, catalog.animationTriggers.map(x => el('option', { value: x, selected: x === a.on }, x)));
    on.addEventListener('change', () => upd({ on: on.value }));
    const pr = el('select.dd', {}, catalog.animationPresets.map(x => el('option', { value: x, selected: x === a.preset }, x)));
    pr.addEventListener('change', () => upd({ preset: pr.value }));
    const dur = el('input.in.num', { value: a.duration ?? '', placeholder: 'ms', spellcheck: false });
    dur.addEventListener('change', () => upd({ duration: dur.value ? Number(dur.value) : '' }));
    const del = el('input.in.num', { value: a.delay ?? '', placeholder: t('insp.delay'), spellcheck: false });
    del.addEventListener('change', () => upd({ delay: del.value ? Number(del.value) : '' }));
    const rm = el('button.tb', { 'aria-label': t('common.remove'), onclick: () => emit(get().filter((_, j) => j !== i)) }, icon('close'));
    wrap.append(el('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr 54px 54px auto', gap: '4px' } }, on, pr, dur, del, rm));
  });
  wrap.append(el('button.btn', { style: { height: '28px', alignSelf: 'flex-start' }, onclick: () => emit([...get(), { on: 'mount', preset: 'fadeUp' }]) }, t('insp.addAnimation')));
  return wrap;
}

function parseValue(s) {
  const n = Number(s);
  return s.trim() !== '' && Number.isFinite(n) && !/px|%|em/.test(s) ? n : s;
}
