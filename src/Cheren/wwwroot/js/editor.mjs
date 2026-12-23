// One open form: document + canvas + selection + commands.
import { el, menu, toast } from './ui.mjs';
import { t, errorText } from './i18n.mjs';
import { call } from './bridge.mjs';
import { FormDocument, FORM } from './doc.mjs';
import { Canvas } from './canvas.mjs';
import { union } from './layout.mjs';
import { rulesFor, newControl, itemTypeOf, separatorOf, kind, LAYOUT_TYPES } from './catalog.mjs';

export class FormEditor {
  /**
   * @param app   the App (catalog, settings, clipboard, panels)
   * @param entry { path, name, formClass, codePath }
   * @param text  schema text
   */
  constructor(app, entry, text) {
    this.app = app;
    this.entry = entry;
    this.doc = new FormDocument(text, entry.path);
    this.doc.rules = rulesFor(app.catalog);
    this.selection = [FORM];
    this.issues = [];
    this.listeners = new Set();
    this.host = el('div', { style: { position: 'absolute', inset: 0 } });
    this.canvas = null;
    this.pasteCount = 0;
    this.doc.onChange(c => this.changed(c));
  }

  get name() { return this.entry.name; }
  get path() { return this.entry.path; }
  get settings() { return this.app.design; }

  mount(stage) {
    // Moving an element that holds an iframe reloads the iframe: the canvas would show the form as it was
    // when it was opened (its srcdoc), not the current document. Attach once.
    if (this.host.parentNode !== stage) stage.append(this.host);
    if (!this.canvas) this.canvas = new Canvas(this.host, this);
    this.host.classList.remove('hidden');
    // A form loaded while its tab was hidden (restored behind a code tab) measured its auto-sized controls as 0 px:
    // bottom/right-anchored ones sat their own height too far up. Measure again now that it is visible.
    if (this.canvas.ready) requestAnimationFrame(() => { this.canvas.remeasureAll(); this.canvas.draw(); });
    this.check();
  }

  hide() { this.host.classList.add('hidden'); }

  dispose() { this.canvas?.dispose(); this.host.remove(); }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  emit(what) { for (const fn of this.listeners) fn(what, this); }

  changed(c) {
    // Ids that no longer exist leave the selection.
    if (c.kind === 'reset' || c.kind === 'structure') {
      const ids = this.doc.ids();
      if (c.renamed) this.selection = this.selection.map(s => (s === c.renamed[0] ? c.renamed[1] : s));
      const keep = this.selection.filter(s => s === FORM || ids.has(s));
      if (keep.length !== this.selection.length) this.selection = keep.length ? keep : [FORM];
    }
    this.canvas?.refresh(c);
    if (c.kind !== 'props' || !this.doc.inTransaction) this.emit('doc');
    if (c.kind === 'commit' || c.kind === 'reset') this.check();
  }

  // ---------------------------------------------------------------- selection

  select(ids, quiet = false) {
    const norm = ids.length ? ids : [FORM];
    if (norm.join() === this.selection.join()) return;
    this.selection = norm;
    this.canvas?.draw();
    this.emit('selection');
    for (const id of norm) if (id !== FORM) { this.canvas?.revealTabsFor(id); break; }
    if (!quiet) for (const id of norm) if (id !== FORM) { this.canvas?.reveal(id); break; }
  }

  get primary() { return this.selection[0] || FORM; }

  /** Selected controls (not the form). */
  get controls() { return this.selection.filter(s => s !== FORM && this.doc.get(s)); }

  // ---------------------------------------------------------------- commands

  isVisual(type) { return kind(this.app.catalog, type)?.visual !== false; }

  addControl(type, parent = FORM, x = 16, y = 16) {
    const taken = this.doc.ids();
    const next = t => { const id = this.doc.uniqueId(t, taken); taken.add(id); return id; };
    const def = newControl(type, next(type), next);
    // Menus dock to the top and components have no place: both go to the form itself.
    if (!this.isVisual(type) || type === 'MenuStrip') parent = FORM;
    else { def.x = x; def.y = y; }
    const target = parent === FORM ? this.doc.schema : this.doc.get(parent);
    if (!target || !this.doc.canContain(target, type)) parent = FORM;
    // A layout panel places its children; a docked control has no position either.
    const host = parent === FORM ? null : this.doc.get(parent);
    if ((host && LAYOUT_TYPES.includes(host.type)) || def.dock) { delete def.x; delete def.y; }
    let real;
    try { real = this.doc.add(def, parent); }
    catch (e) { toast(e.message, 'error'); return null; }
    this.select([real]);
    this.canvas?.surface.focus();
    return real;
  }

  /** "Add tab page" / "Add menu item" on a TabControl, MenuStrip or MenuItem. */
  addItem(containerId, separator = false) {
    const c = this.doc.get(containerId);
    const type = separator ? separatorOf(c?.type) : itemTypeOf(c?.type);
    if (!type) return null;
    const taken = this.doc.ids();
    const id = this.doc.uniqueId(type, taken);
    const real = this.doc.add(newControl(type, id, t => this.doc.uniqueId(t, taken)), containerId);
    if (type === 'TabPage') this.canvas?.showTabPage(real);
    this.select([real]);
    return real;
  }

  /** Where new controls go: into the selected container (a TabControl's shown page), else next to the selection. */
  insertionParent(type = 'Button') {
    const p = this.primary;
    const def = p !== FORM ? this.doc.get(p) : null;
    if (def?.type === 'TabControl') { const page = this.canvas?.visiblePage(p); if (page) return page; }
    if (def && this.doc.canContain(def, type)) return p;
    if (def) { const parent = this.doc.parentOf(p); return parent === this.doc.schema ? FORM : parent.id; }
    return FORM;
  }

  remove() {
    const ids = this.controls;
    if (!ids.length) return;
    const parent = this.doc.parentOf(ids[0]);
    this.doc.remove(ids);
    this.select([parent && parent !== this.doc.schema ? parent.id : FORM]);
  }

  copy() {
    const ids = this.controls.filter(id => !this.controls.some(o => o !== id && this.canvas?.isInside(id, o)));
    if (!ids.length) return false;
    const defs = ids.map(id => structuredClone(this.doc.get(id)));
    this.app.clipboard = defs;
    this.pasteCount = 0;
    try { navigator.clipboard?.writeText(JSON.stringify(defs, null, 2)); } catch { }
    return true;
  }

  cut() { if (this.copy()) this.remove(); }

  paste() {
    const defs = this.app.clipboard;
    if (!defs?.length) return;
    const parent = this.insertionParent(defs[0].type);
    const host = parent === FORM ? null : this.doc.get(parent);
    const placed = !(host && LAYOUT_TYPES.includes(host.type));
    const step = (++this.pasteCount) * 16;
    // One undo step. A control the target cannot hold (a TabPage pasted on the form) used to throw
    // between begin and commit: the transaction stayed open and undo stopped working for the form.
    const own = this.doc.begin('paste');
    const ids = [];
    try {
      for (const d of defs) {
        const copy = structuredClone(d);
        if (placed && !copy.dock) { copy.x = (d.x || 0) + step; copy.y = (d.y || 0) + step; }
        else { delete copy.x; delete copy.y; }
        ids.push(this.doc.add(copy, parent));
      }
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      if (own) this.doc.commit();
    }
    if (ids.length) this.select(ids);
  }

  duplicate() { if (this.copy()) this.paste(); }

  nudge(dx, dy, resize) {
    const ids = this.controls;
    if (!ids.length) return;
    const patches = {};
    for (const id of ids) {
      const d = this.doc.get(id);
      if (resize) {
        const r = this.canvas?.rect(id);
        patches[id] = { width: Math.max(4, (d.width ?? r?.w ?? 0) + dx), height: Math.max(4, (d.height ?? r?.h ?? 0) + dy) };
        if (!dx) delete patches[id].width;
        if (!dy) delete patches[id].height;
      } else patches[id] = { x: (d.x || 0) + dx, y: (d.y || 0) + dy };
    }
    this.doc.begin(resize ? 'resize' : 'move', 'nudge:' + ids.join());
    this.doc.setMany(patches, resize ? 'resize' : 'move');
    this.doc.commit();
  }

  /** Align / same size for 2+ controls with the same parent, relative to the primary one. */
  align(kind) {
    const ids = this.controls;
    if (ids.length < 2) return;
    const parent = this.doc.parentOf(ids[0]);
    const same = ids.filter(id => this.doc.parentOf(id) === parent);
    const ref = this.canvas.rect(same[0]);
    const rects = new Map(same.map(id => [id, this.canvas.rect(id)]));
    const patches = {};
    for (const id of same.slice(1)) {
      const d = this.doc.get(id), r = rects.get(id);
      const x = d.x || 0, y = d.y || 0;
      switch (kind) {
        case 'left': patches[id] = { x: x + ref.x - r.x }; break;
        case 'right': patches[id] = { x: x + (ref.x + ref.w) - (r.x + r.w) }; break;
        case 'top': patches[id] = { y: y + ref.y - r.y }; break;
        case 'bottom': patches[id] = { y: y + (ref.y + ref.h) - (r.y + r.h) }; break;
        case 'centerH': patches[id] = { x: x + (ref.x + ref.w / 2) - (r.x + r.w / 2) }; break;
        case 'centerV': patches[id] = { y: y + (ref.y + ref.h / 2) - (r.y + r.h / 2) }; break;
        case 'sameWidth': patches[id] = { width: Math.round(ref.w) }; break;
        case 'sameHeight': patches[id] = { height: Math.round(ref.h) }; break;
        case 'sameSize': patches[id] = { width: Math.round(ref.w), height: Math.round(ref.h) }; break;
      }
    }
    this.doc.setMany(patches, 'align');
  }

  /** Centres the selection in its container. */
  center(horizontal) {
    const ids = this.controls;
    if (!ids.length) return;
    const parentId = this.canvas.parentIdOf(ids[0]);
    const pr = parentId === FORM ? this.canvas.rect(FORM) : this.canvas.rect(parentId);
    const b = union(ids.map(id => this.canvas.rect(id)).filter(Boolean));
    const d = horizontal ? Math.round(pr.x + pr.w / 2 - (b.x + b.w / 2)) : Math.round(pr.y + pr.h / 2 - (b.y + b.h / 2));
    const patches = {};
    for (const id of ids) { const def = this.doc.get(id); patches[id] = horizontal ? { x: (def.x || 0) + d } : { y: (def.y || 0) + d }; }
    this.doc.setMany(patches, 'align');
  }

  /** Z order = order in the parent's list. */
  order(front) {
    const ids = this.controls;
    if (!ids.length) return;
    const own = this.doc.begin('order');
    try {
      for (const id of front ? ids : [...ids].reverse()) {
        const parent = this.doc.parentOf(id);
        this.doc.move(id, parent === this.doc.schema ? FORM : parent.id, front ? -1 : 0);
      }
    } finally { if (own) this.doc.commit(); }
  }

  selectAll() {
    const parent = this.insertionParent();
    const list = parent === FORM ? this.doc.schema.controls : this.doc.get(parent).children || [];
    const p = this.primary !== FORM && this.doc.get(this.primary);
    const scope = p && p.type !== 'Panel' ? list : (parent === FORM ? this.doc.schema.controls : list);
    this.select(scope.map(c => c.id));
  }

  // ---------------------------------------------------------------- events -> code

  defaultEvent(id) {
    if (id === FORM) return 'Load';
    const type = this.doc.get(id)?.type;
    return kind(this.app.catalog, type)?.defaultEvent ?? 'Click';
  }

  bindDefault(id) {
    const evt = this.defaultEvent(id);
    if (!evt) return null;   // ProgressBar, MenuStrip...
    return this.bindEvent(id, evt);
  }

  /**
   * WinForms' double-click: name the handler (keep an existing one), save the schema,
   * let C# add the stub to the partial class and open the editor on it.
   */
  async bindEvent(id, evt, name = null) {
    try {
      let handler = name || this.doc.getHandler(id, evt);
      if (!handler) handler = await call('form.suggestHandler', { text: this.doc.serialize(), control: id, event: evt });
      if (this.doc.getHandler(id, evt) !== handler) this.doc.setEvent(id, evt, handler, 'event');
      if (!(await this.save())) return;
      // The stub goes into the file on disk: unsaved edits in its code tab are saved first.
      if (!(await this.saveCodeTab())) return;
      const internal = this.app.useInternalEditor(this.entry.codePath || this.path.replace(/\.pui\.json$/i, '.cs'));
      const r = await call('form.stub', { schema: this.path, control: id, event: evt, handler, code: this.entry.codePath || null, open: !internal });
      this.entry.codePath = r.codePath;
      this.check();
      if (r.stubCreated) toast(t('editor.stubAdded', handler, fileName(r.codePath)), 'ok', 2500);
      if (internal) await this.app.openFile(r.codePath, r.line, r.column, { reload: true });
      else if (!r.editor) toast(t('editor.noEditor', fileName(r.codePath), r.line), 'warning', 6000);
      this.app.statusNote(t('editor.boundTo', id === FORM ? 'Form' : id, evt, handler));
    } catch (e) {
      toast(errorText(e), 'error', 6000);
    }
  }

  async gotoHandler(id, evt) {
    const handler = this.doc.getHandler(id, evt);
    if (!handler) return this.bindEvent(id, evt);
    try {
      const code = this.entry.codePath;
      if (!(await this.saveCodeTab())) return;   // line numbers come from the file on disk
      const r = code && await call('form.findHandler', { code, formClass: this.doc.formClass, handler });
      if (!r) return this.bindEvent(id, evt, handler);
      await this.app.openFile(r.path, r.line, r.column);
    } catch (e) {
      toast(errorText(e), 'error', 6000);
    }
  }

  /** Saves the form's code file if it is open in a code tab with unsaved edits. */
  async saveCodeTab() {
    const code = this.entry.codePath;
    if (!code) return true;
    const tab = [...this.app.editors.values()].find(e => e.isCode && e.path.toLowerCase() === code.toLowerCase());
    return !tab || !tab.doc.dirty || await tab.save();
  }

  // ---------------------------------------------------------------- save / check

  async save() {
    if (!this.doc.dirty) return true;
    try {
      const state = this.doc.snapshot();
      await call('ws.write', { path: this.path, text: this.doc.serialize() });
      this.doc.markSaved(state);
      this.emit('saved');
      return true;
    } catch (e) {
      toast(t('editor.saveFailed', this.name, errorText(e)), 'error', 8000);
      return false;
    }
  }

  check() {
    clearTimeout(this.checkTimer);
    this.checkTimer = setTimeout(async () => {
      const text = this.doc.serialize();
      try {
        const r = await call('form.check', { text, userControls: this.app.userControlNames?.() || {} });
        if (text !== this.doc.serialize()) return;
        const lines = text.split('\n');
        const issues = r.issues.map(i => ({ ...i, control: controlOnLine(lines, i.line) }));
        issues.push(...await this.handlerIssues(lines));
        if (text !== this.doc.serialize()) return;
        this.issues = issues;
        this.emit('issues');
      } catch { }
    }, 250);
  }

  /**
   * NUI002 (bound handler missing in code) and NUI003 (handler-shaped method nothing uses), live from the
   * code's syntax. The build repeats the exact check; these appear while designing.
   */
  async handlerIssues(lines) {
    if (!this.doc.formClass) return [];
    let methods;
    try { methods = await call('form.codeInfo', { schema: this.path, formClass: this.doc.formClass }); }
    catch { return []; }
    this.methods = methods;
    const names = new Set(methods.map(m => m.name));
    const out = [];
    const bound = new Set();
    const each = (id, events) => {
      for (const evt in events || {}) {
        const h = events[evt];
        const name = typeof h === 'string' ? h : h?.handler;
        if (!name) continue;
        bound.add(name);
        if (!names.has(name)) {
          const line = findLine(lines, id === FORM ? '"events"' : `"id": "${id}"`);
          out.push({ id: 'NUI002', severity: 'warning', message: t('problems.handlerMissing', (id === FORM ? 'Form' : id) + '.' + evt, name), line, column: 1, control: id, handler: name, event: evt });
        }
      }
    };
    each(FORM, this.doc.schema.events);
    for (const { def } of this.doc.all()) each(def.id, def.events);
    for (const m of methods)
      if (!bound.has(m.name) && !m.isStatic && m.parameterTypes.length === 1 && /EventArgs$/.test(m.parameterTypes[0]))
        out.push({ id: 'NUI003', severity: 'warning', message: t('problems.orphan', m.name), line: m.line, column: m.column, control: null, codeLine: m.line, codeColumn: m.column });
    return out;
  }

  // ---------------------------------------------------------------- menus & keys

  contextMenu(at) {
    const has = this.controls.length > 0, many = this.controls.length > 1;
    const id = this.primary;
    const def = id !== FORM ? this.doc.get(id) : null;
    const item = def && itemTypeOf(def.type);
    const evt = this.defaultEvent(id);
    menu([
      { label: t('editor.viewCode'), key: 'F7', icon: 'code', run: () => this.app.viewCode(this) },
      evt ? { label: t('editor.bindDefault', evt), icon: 'bolt', run: () => this.bindDefault(id) } : null,
      item ? '-' : null,
      item ? { label: t(item === 'TabPage' ? 'edit.addTabPage' : item === 'NavigationItem' ? 'edit.addNavItem' : item === 'ToolStripButton' ? 'edit.addToolButton' : item === 'StatusLabel' ? 'edit.addStatusLabel' : 'edit.addMenuItem'), icon: 'plus', run: () => this.addItem(id) } : null,
      def && separatorOf(def.type) ? { label: t('edit.addSeparator'), run: () => this.addItem(id, true) } : null,
      '-',
      { label: t('edit.cut'), key: 'Ctrl+X', disabled: !has, run: () => this.cut() },
      { label: t('edit.copy'), key: 'Ctrl+C', disabled: !has, run: () => this.copy() },
      { label: t('edit.paste'), key: 'Ctrl+V', disabled: !this.app.clipboard?.length, run: () => this.paste() },
      { label: t('edit.duplicate'), key: 'Ctrl+D', disabled: !has, run: () => this.duplicate() },
      { label: t('edit.delete'), key: 'Del', disabled: !has, run: () => this.remove() },
      '-',
      { label: t('edit.bringToFront'), disabled: !has, run: () => this.order(true) },
      { label: t('edit.sendToBack'), disabled: !has, run: () => this.order(false) },
      many ? '-' : null,
      many ? { label: t('align.left'), icon: 'alignL', run: () => this.align('left') } : null,
      many ? { label: t('align.top'), icon: 'alignT', run: () => this.align('top') } : null,
      many ? { label: t('align.sameSize'), icon: 'sameW', run: () => this.align('sameSize') } : null,
      '-',
      { label: t('edit.rename'), key: 'F2', disabled: !has || many, run: () => this.app.renameControl(this, id) },
    ].filter(Boolean), at);
  }

  /** Canvas keyboard (the app routes keys here when the canvas has focus). */
  key(e) {
    const ctrl = e.ctrlKey || e.metaKey;
    const step = e.shiftKey ? (this.settings.grid || 8) : 1;
    const arrows = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (arrows[e.key] && !ctrl) { this.nudge(...arrows[e.key], e.altKey); return true; }
    if (e.key === 'Delete' || e.key === 'Backspace') { this.remove(); return true; }
    if (e.key === 'Escape') {
      const p = this.primary;
      const parent = p !== FORM && this.doc.parentOf(p);
      this.select(parent && parent !== this.doc.schema ? [parent.id] : [FORM]);
      return true;
    }
    if (e.key === 'Enter' && this.controls.length === 1) { this.bindDefault(this.primary); return true; }
    if (ctrl && e.key.toLowerCase() === 'c') return this.copy() || true;
    if (ctrl && e.key.toLowerCase() === 'x') { this.cut(); return true; }
    if (ctrl && e.key.toLowerCase() === 'v') { this.paste(); return true; }
    if (ctrl && e.key.toLowerCase() === 'd') { this.duplicate(); return true; }
    if (ctrl && e.key.toLowerCase() === 'a') { this.selectAll(); return true; }
    if (ctrl && (e.key === '0')) { this.canvas.setZoom(1); return true; }
    if (ctrl && (e.key === '+' || e.key === '=')) { this.canvas.setZoom(this.canvas.zoom * 1.25); return true; }
    if (ctrl && e.key === '-') { this.canvas.setZoom(this.canvas.zoom / 1.25); return true; }
    return false;
  }
}

function findLine(lines, needle) {
  const i = lines.findIndex(l => l.includes(needle));
  return i < 0 ? 1 : i + 1;
}

/** Canonical output has one control per line: find the id on (or above) a line. */
function controlOnLine(lines, line) {
  for (let i = Math.min(line, lines.length) - 1; i >= 0; i--) {
    const m = lines[i].match(/^\s*\{ "id": "([^"]+)"/);
    if (m) return m[1];
    if (/^\s*"controls"/.test(lines[i])) break;
  }
  return FORM;
}

export function fileName(p) { return String(p || '').split(/[\\/]/).pop(); }
