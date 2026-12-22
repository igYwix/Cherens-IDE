// Explorer (workspace forms), toolbox (control types) and outline (control tree).
import { el, icon, menu, prompt, confirm, toast } from './ui.mjs';
import { call } from './bridge.mjs';
import { t, errorText } from './i18n.mjs';
import { FORM } from './doc.mjs';
import { toolboxGroups } from './catalog.mjs';

// ------------------------------------------------------------------ explorer

const key = p => String(p).toLowerCase().replace(/[\\/]+$/, '');
const parentOf = p => String(p).replace(/[\\/][^\\/]*$/, '');
const baseName = p => String(p).split(/[\\/]/).pop();

/**
 * The workspace as a folder tree (like Visual Studio's Solution Explorer): every folder and file except
 * build output. A form's code file sits under the form. Folders load when opened (ws.list) and refresh on
 * the host's ws.tree event.
 */
export class Explorer {
  constructor(app, host) {
    this.app = app;
    this.host = host;
    this.entries = new Map();   // folder key → [{ name, path, dir }]
    this.loading = new Set();
    this.expanded = new Set();  // folder / form keys
    this.root = null;
    host.tabIndex = 0;
    host.addEventListener('keydown', e => this.key(e));
  }

  /** Workspace opened or rescanned. */
  reset() {
    const ws = this.app.workspace;
    if (!ws) { this.root = null; this.entries.clear(); return; }
    if (this.root !== key(ws.root)) {
      this.root = key(ws.root);
      this.entries.clear();
      this.expanded = new Set([this.root, ...ws.projects.map(p => key(p.dir))]);
    }
  }

  /** A folder changed on disk. */
  async refreshDir(dir) {
    if (!this.entries.has(key(dir))) return;
    await this.load(dir, true);
  }

  async load(dir, force = false) {
    const k = key(dir);
    if ((!force && this.entries.has(k)) || this.loading.has(k)) return;
    this.loading.add(k);
    try { this.entries.set(k, await call('ws.list', { dir })); }
    catch { this.entries.set(k, []); }
    finally { this.loading.delete(k); }
    this.render();
  }

  projectAt(dir) { return this.app.workspace?.projects.find(p => key(p.dir) === key(dir)); }

  /** The project that owns a path (deepest project folder above it). */
  projectFor(path) {
    const k = key(path);
    return (this.app.workspace?.projects || []).filter(p => k === key(p.dir) || k.startsWith(key(p.dir) + '\\') || k.startsWith(key(p.dir) + '/'))
      .sort((a, b) => b.dir.length - a.dir.length)[0];
  }

  render() {
    const h = this.host, ws = this.app.workspace;
    const scroll = h.scrollTop;
    h.textContent = '';
    if (!ws) { h.append(el('div.empty', t('explorer.none'))); return; }
    this.reset();
    this.selected ||= null;
    h.append(this.folderRow({ name: baseName(ws.root) || ws.root, path: ws.root, dir: true }, 0, true));
    if (this.expanded.has(this.root)) this.children(ws.root, 1);
    h.scrollTop = scroll;
  }

  children(dir, depth) {
    const list = this.entries.get(key(dir));
    if (!list) {
      this.load(dir);
      this.host.append(el('div.row', { style: { paddingLeft: 8 + depth * 14 + 'px', color: 'var(--fg3)' } }, el('span.tw'), el('span.n', '…')));
      return;
    }
    // Code files that belong to a form in this folder are shown under the form.
    const forms = this.app.allForms();
    const nested = new Map();
    for (const e of list) {
      if (e.dir || !/\.pui\.json$/i.test(e.name)) continue;
      const f = forms.find(x => key(x.path) === key(e.path));
      if (f?.codePath && key(parentOf(f.codePath)) === key(dir)) nested.set(key(f.codePath), f);
    }
    for (const e of list) {
      if (!e.dir && nested.has(key(e.path))) continue;
      if (e.dir) {
        this.host.append(this.folderRow(e, depth));
        if (this.expanded.has(key(e.path))) this.children(e.path, depth + 1);
      } else if (/\.pui\.json$/i.test(e.name)) {
        const f = forms.find(x => key(x.path) === key(e.path)) || { path: e.path, name: e.name.replace(/\.pui\.json$/i, '') };
        const code = f.codePath && key(parentOf(f.codePath)) === key(dir) ? f.codePath : null;
        this.host.append(this.formRow(f, depth, code));
        if (code && this.expanded.has(key(f.path))) this.host.append(this.fileRow({ name: baseName(code), path: code, dir: false }, depth + 1));
      } else {
        this.host.append(this.fileRow(e, depth));
      }
    }
    if (!list.length && depth === 1) this.host.append(el('div.empty', t('explorer.emptyFolder')));
  }

  rowBase(path, depth, extra = '') {
    const open = [...this.app.editors.values()].find(e => key(e.path) === key(path));
    const active = this.app.active && key(this.app.active.path) === key(path);
    const sel = this.selected ? key(this.selected) === key(path) : active;
    return el('div.row' + (sel ? '.sel' : '') + (open?.doc.dirty ? '.dirty' : '') + extra, {
      style: { paddingLeft: 8 + depth * 14 + 'px' }, title: path, dataset: { path },
    });
  }

  toggle(path) {
    const k = key(path);
    this.expanded.has(k) ? this.expanded.delete(k) : this.expanded.add(k);
    this.render();
  }

  folderRow(e, depth, isRoot = false) {
    const open = this.expanded.has(key(e.path));
    const project = this.projectAt(e.path);
    const row = this.rowBase(e.path, depth, open ? '' : '.collapsed');
    row.append(...[el('span.tw', icon('chevron')), icon(project ? 'project' : open ? 'folderOpen' : 'folder', 'i ic'),
      el('span.n', e.name), project && !isRoot ? el('span.d', project.name + '.csproj') : null].filter(Boolean));
    if (isRoot) row.classList.add('root');
    row.addEventListener('click', () => { this.select(e.path); this.toggle(e.path); });
    row.addEventListener('contextmenu', ev => this.folderMenu(ev, e, isRoot, project));
    return row;
  }

  formRow(f, depth, code) {
    const open = this.expanded.has(key(f.path));
    const row = this.rowBase(f.path, depth, code && !open ? '.collapsed' : '');
    const tw = el('span.tw', code ? icon('chevron') : null);
    tw.addEventListener('click', ev => { ev.stopPropagation(); this.toggle(f.path); });
    row.append(...[tw, icon(f.isUserControl ? 'control' : 'form', 'i ic'), el('span.n', f.name), f.formClass === null ? el('span.d', '!') : null].filter(Boolean));
    row.addEventListener('click', () => { this.select(f.path); this.app.openForm(f); });
    row.addEventListener('contextmenu', ev => {
      ev.preventDefault();
      this.select(f.path);
      menu([
        { label: t('explorer.open'), icon: 'form', run: () => this.app.openForm(f) },
        { label: t('editor.viewCode'), icon: 'code', disabled: !f.codePath, run: () => this.app.openFile(f.codePath, 1) },
        '-',
        ...this.itemActions({ path: f.path, name: baseName(f.path), dir: false }),
      ], { x: ev.clientX, y: ev.clientY });
    });
    return row;
  }

  fileRow(e, depth) {
    const row = this.rowBase(e.path, depth);
    const ic = /\.(cs|csx)$/i.test(e.name) ? 'code' : /\.(csproj|sln|slnx)$/i.test(e.name) ? 'project' : 'file';
    row.append(el('span.tw'), icon(ic, 'i ic'), el('span.n', e.name));
    row.addEventListener('click', () => { this.select(e.path); this.app.openPath(e.path); });
    row.addEventListener('contextmenu', ev => {
      ev.preventDefault();
      this.select(e.path);
      menu([
        { label: t('explorer.open'), run: () => this.app.openPath(e.path) },
        '-',
        ...this.itemActions(e),
      ], { x: ev.clientX, y: ev.clientY });
    });
    return row;
  }

  folderMenu(ev, e, isRoot, project) {
    ev.preventDefault();
    this.select(e.path);
    const owner = project || this.projectFor(e.path);
    menu([
      { label: t('explorer.newForm'), icon: 'plus', disabled: !owner, run: () => this.app.newForm(owner && { ...owner, dir: e.path }) },
      { label: t('explorer.newUserControl'), icon: 'control', disabled: !owner, run: () => this.app.newUserControl(owner && { ...owner, dir: e.path }) },
      { label: t('explorer.newFile'), run: () => this.create(e.path, false) },
      { label: t('explorer.newFolder'), icon: 'folder', run: () => this.create(e.path, true) },
      ...(project ? ['-',
        { label: t('run.run'), icon: 'play', run: () => this.app.run(project.path, 'run') },
        { label: t('run.build'), icon: 'build', run: () => this.app.run(project.path, 'build') }] : []),
      '-',
      ...this.itemActions(e, isRoot),
    ], { x: ev.clientX, y: ev.clientY });
  }

  itemActions(e, isRoot = false) {
    return [
      { label: t('explorer.reveal'), run: () => call('ws.reveal', { path: e.path }).catch(err => toast(errorText(err), 'error')) },
      { label: t('explorer.copyPath'), icon: 'copy', run: () => navigator.clipboard?.writeText(e.path) },
      ...(isRoot ? [] : ['-',
        { label: t('explorer.rename'), key: 'F2', run: () => this.rename(e) },
        { label: t('explorer.delete'), key: 'Del', icon: 'trash', run: () => this.remove(e) }]),
    ];
  }

  select(path) { this.selected = path; }

  /** Editors open on the path (or under the folder). */
  editorsUnder(path) {
    const k = key(path);
    return [...this.app.editors.values()].filter(ed => key(ed.path) === k || key(ed.path).startsWith(k + '\\') || key(ed.path).startsWith(k + '/'));
  }

  /** Renaming or deleting an open file: unsaved tabs block it, saved ones are closed first. */
  async releaseEditors(path) {
    const eds = this.editorsUnder(path);
    if (eds.some(ed => ed.doc.dirty)) { toast(t('explorer.saveFirst'), 'warning', 5000); return false; }
    for (const ed of eds) if (!(await this.app.closeEditor(ed))) return false;
    return true;
  }

  async create(dir, folder) {
    const name = await prompt(t(folder ? 'explorer.newFolder' : 'explorer.newFile'), t('explorer.name'), folder ? '' : '', v => validName(v));
    if (!name) return;
    try {
      const path = await call(folder ? 'ws.newFolder' : 'ws.newFile', { dir, name });
      this.expanded.add(key(dir));
      await this.load(dir, true);
      this.select(path);
      if (folder) this.expanded.add(key(path));
      else await this.app.openPath(path);
      this.render();
    } catch (err) { toast(errorText(err), 'error', 6000); }
  }

  async rename(e) {
    const name = await prompt(t('explorer.rename'), t('explorer.name'), e.name, v => validName(v));
    if (!name || name === e.name) return;
    if (!(await this.releaseEditors(e.path))) return;
    try {
      const path = await call('ws.rename', { path: e.path, name });
      const dir = parentOf(e.path);
      if (this.expanded.delete(key(e.path))) this.expanded.add(key(path));
      this.select(path);
      await this.load(dir, true);
      await this.app.rescan();
    } catch (err) { toast(errorText(err), 'error', 6000); }
  }

  async remove(e) {
    if (!(await confirm(t('explorer.deleteTitle', e.name), t(e.dir ? 'explorer.deleteFolderText' : 'explorer.deleteText'), t('explorer.delete'), 'dng'))) return;
    if (!(await this.releaseEditors(e.path))) return;
    try {
      await call('ws.delete', { path: e.path });
      this.selected = null;
      await this.load(parentOf(e.path), true);
      await this.app.rescan();
    } catch (err) { toast(errorText(err), 'error', 6000); }
  }

  /** F2 / Delete / Enter on the selected row. */
  key(ev) {
    if (!this.selected || ev.target !== this.host) return;
    const path = this.selected;
    const isRoot = key(path) === this.root;
    const isDir = this.entries.has(key(path)) || !!this.projectAt(path) || isRoot;
    const e = { path, name: baseName(path), dir: isDir };
    if (ev.key === 'F2' && !isRoot) { ev.preventDefault(); ev.stopPropagation(); this.rename(e); }
    else if (ev.key === 'Delete' && !isRoot) { ev.preventDefault(); ev.stopPropagation(); this.remove(e); }
  }
}

function validName(v) {
  v = v.trim();
  if (!v || v === '.' || v === '..' || /[\\/:*?"<>|]/.test(v)) return t('explorer.badName');
  return '';
}

// ------------------------------------------------------------------ toolbox

export class Toolbox {
  constructor(app, host) {
    this.app = app;
    this.host = host;
  }

  render() {
    const h = this.host;
    h.textContent = '';
    for (const g of toolboxGroups(this.app.catalog, this.app.active?.doc?.formClass || null)) {
      h.append(el('div.tgrp', t('toolbox.groups.' + g.group)));
      for (const type of g.types) {
        const item = el('div.tool', { dataset: { tipKey: 'toolbox.tip.' + type } }, icon(type, 'i ic'), el('span', type));
        item.addEventListener('pointerdown', e => this.drag(e, type));
        item.addEventListener('dblclick', () => {
          const ed = this.app.active;
          if (ed) ed.addControl(type, ed.insertionParent(type), 16, 16);
        });
        h.append(item);
      }
    }
  }

  /** Drag a control type onto the canvas (pointer events, so it works without HTML5 DnD). */
  drag(e, type) {
    if (e.button !== 0) return;
    const ed = this.app.active;
    if (!ed) return;
    const start = { x: e.clientX, y: e.clientY };
    let ghost = null;
    const move = ev => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
        ghost = document.body.appendChild(el('div.ghost', type));
      }
      ghost.style.left = ev.clientX + 12 + 'px';
      ghost.style.top = ev.clientY + 12 + 'px';
      const ok = ed.canvas.previewDrop(type, ev.clientX, ev.clientY);
      ghost.style.opacity = ok ? '.95' : '.5';
    };
    const up = ev => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      if (!ghost) return;
      ghost.remove();
      ed.canvas.endPreview();
      ed.canvas.dropNew(type, ev.clientX, ev.clientY);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  }
}

// ------------------------------------------------------------------ outline

export class Outline {
  constructor(app, host) {
    this.app = app;
    this.host = host;
    this.collapsed = new Set();
  }

  render() {
    const h = this.host, ed = this.app.active;
    h.textContent = '';
    if (!ed) { h.append(el('div.empty', t('outline.none'))); return; }
    if (ed.isCode) { h.append(el('div.empty', t('outline.codeTab'))); return; }
    const sel = new Set(ed.selection);
    const doc = ed.doc;
    const formName = doc.formClass.split('.').pop() || ed.name;
    h.append(this.row(ed, FORM, formName, 'form', 0, sel.has(FORM), null));

    const walk = (list, depth) => {
      for (const def of list || []) {
        const kids = def.children?.length;
        const closed = this.collapsed.has(def.id);
        h.append(this.row(ed, def.id, def.id, def.type, depth, sel.has(def.id), kids ? closed : null, def));
        if (kids && !closed) walk(def.children, depth + 1);
      }
    };
    walk(doc.schema.controls, 1);
  }

  row(ed, id, name, type, depth, selected, closed, def) {
    const r = el('div.row' + (selected ? '.sel' : '') + (closed ? '.collapsed' : ''), { style: { paddingLeft: 8 + depth * 14 + 'px' }, dataset: { id } },
      el('span.tw', closed != null ? icon('chevron') : null),
      icon(type === 'form' ? 'form' : type, 'i ic'),
      el('span.n', name),
      def && def.text && def.type !== 'TextBox' ? el('span.d', '“' + def.text + '”') : null,
      def?.dock && def.dock !== 'none' ? el('span.d', '⇲ ' + def.dock) : null,
      def?.visible === false ? el('span.d', t('outline.hidden')) : null);
    r.addEventListener('click', e => {
      if (e.target.closest('.tw') && closed != null) {
        closed ? this.collapsed.delete(id) : this.collapsed.add(id);
        this.render();
        return;
      }
      if (e.ctrlKey || e.shiftKey) ed.select(selected ? ed.selection.filter(s => s !== id) : [id, ...ed.selection.filter(s => s !== FORM)]);
      else ed.select([id]);
    });
    r.addEventListener('dblclick', () => { if (id !== FORM) this.app.renameControl(ed, id); });
    r.addEventListener('contextmenu', e => {
      e.preventDefault();
      if (!selected) ed.select([id]);
      ed.contextMenu({ x: e.clientX, y: e.clientY });
    });
    return r;
  }

  revealSelection() {
    this.host.querySelector('.row.sel')?.scrollIntoView({ block: 'nearest' });
  }
}
