// Cheren IDE front end: wires the workspace, editors, panels, menus and shortcuts together.
import { el, icon, $, menu, dialog, confirm, prompt, toast } from './ui.mjs';
import { t, setLanguage, language, LANGUAGES, errorText, apply as applyI18n } from './i18n.mjs';
import { call, on } from './bridge.mjs';
import { FORM, isIdentifier, parseJsonc } from './doc.mjs';
import { withUserControls, expandUserControls } from './catalog.mjs';
import { FormEditor, fileName } from './editor.mjs';
import { CodeEditor, monacoLanguage } from './codeeditor.mjs';
import { Inspector } from './inspector.mjs';
import { Explorer, Toolbox, Outline } from './sidebar.mjs';
import { BottomPanel, samePath } from './panels.mjs';
import { anchorPatches } from './layout.mjs';
import { NavHistory } from './nav.mjs';
import { parseNotes, inline, unseen } from './notes.mjs';

const BINARY = /\.(png|jpe?g|gif|bmp|ico|icns|webp|tiff?|mp4|webm|mov|mp3|wav|ogg|ttf|otf|woff2?|exe|dll|pdb|so|dylib|zip|7z|rar|gz|tar|nupkg|snupkg|pdf|db|sqlite|bin)$/i;

class App {
  constructor() {
    this.editors = new Map();    // path -> FormEditor
    this.order = [];             // tab order (paths)
    this.active = null;
    this.workspace = null;
    this.clipboard = null;
    this.running = null;         // 'running' | 'building' | null
    this.design = { grid: 8, margin: 12 };
    this.nav = new NavHistory();
  }

  // ---------------------------------------------------------------- boot

  async boot() {
    const info = await call('app.info');
    this.info = info;
    this.catalog = info.catalog;
    this.settings = info.settings || {};
    Object.assign(this.design, this.settings.design || {});
    await setLanguage(this.settings.language || 'en');
    const usedBefore = !!(this.settings.recent?.length || this.settings.layout);   // before this start adds to them

    this.inspector = new Inspector(this, $('#insp'));
    this.explorer = new Explorer(this, $('#explorer'));
    this.toolbox = new Toolbox(this, $('#toolbox'));
    this.outline = new Outline(this, $('#outline'));
    this.panel = new BottomPanel(this, $('#bottom'));
    $('#explorerTools').append(
      el('button.tb', { dataset: { tipKey: 'explorer.refresh' }, onclick: () => { this.explorer.entries.clear(); this.rescan(); } }, icon('refresh')),
      el('button.tb', { dataset: { tipKey: 'menu.openFolder' }, onclick: () => this.pickWorkspace() }, icon('folderOpen')));

    this.buildChrome();
    this.restoreLayout();
    this.wireSplitters();
    this.wireKeys();
    this.wireHost();
    this.renderAll();

    const open = new URLSearchParams(location.search).get('open') || this.settings.lastWorkspace;
    if (open) await this.openWorkspace(open, true);
    else this.renderStart();
    await this.whatsNew(usedBefore);
    // Installed copies: a newer version on the updates branch is offered once per start.
    if (this.settings.autoUpdate !== false) setTimeout(() => this.checkUpdates(false), 4000);
  }

  renderAll() {
    applyI18n(document);
    this.buildChrome();
    this.toolbox.render();
    this.explorer.render();
    this.outline.render();
    this.inspector.render();
    this.panel.render();
    this.renderTabs();
    this.renderStatus();
    if (!this.active) this.renderStart();
  }

  // ---------------------------------------------------------------- top bar

  buildChrome() {
    const mb = $('#menubar');
    mb.textContent = '';
    for (const [key, items] of [['file', () => this.fileMenu()], ['edit', () => this.editMenu()], ['view', () => this.viewMenu()], ['run', () => this.runMenu()], ['help', () => this.helpMenu()]]) {
      const b = el('button.mb', { 'aria-haspopup': 'menu' }, t('menu.' + key));
      b.addEventListener('click', () => { b.classList.add('open'); menu(items(), b, () => b.classList.remove('open')); });
      mb.append(b);
    }

    const ed = this.active;
    const tb = $('#toolbar');
    tb.textContent = '';
    tb.append(
      el('button.tb', { dataset: { tipKey: 'tip.save' }, disabled: !ed?.doc.dirty, onclick: () => this.save() }, icon('save')),
      el('button.tb', { dataset: { tipKey: 'tip.undo' }, disabled: !ed?.doc.canUndo, onclick: () => ed?.doc.undo() }, icon('undo')),
      el('button.tb', { dataset: { tipKey: 'tip.redo' }, disabled: !ed?.doc.canRedo, onclick: () => ed?.doc.redo() }, icon('redo')),
      el('div.sep'));
    const many = (ed?.controls.length || 0) > 1;
    for (const [kind, ic] of [['left', 'alignL'], ['centerH', 'alignCH'], ['right', 'alignR'], ['top', 'alignT'], ['centerV', 'alignCV'], ['bottom', 'alignB'], ['sameSize', 'sameW']])
      tb.append(el('button.tb', { dataset: { tipKey: 'align.' + kind }, disabled: !many, onclick: () => ed.align(kind) }, icon(ic)));
    tb.append(el('div.sep'),
      el('button.tb' + (this.design.grid ? '.on' : ''), { dataset: { tipKey: 'tip.grid' }, onclick: () => this.setDesign({ grid: this.design.grid ? 0 : 8 }) }, icon('grid')));

    const rb = $('#runbar');
    rb.textContent = '';
    const busy = !!this.running;
    rb.append(
      el('button.tb', { dataset: { tipKey: 'run.buildTip' }, disabled: busy || !this.workspace, onclick: () => this.runActive('build') }, icon('build')),
      busy
        ? el('button.tb.stop', { dataset: { tipKey: 'run.stopTip' }, onclick: () => this.stop() }, icon('stop'), el('span', t('run.stop')))
        : el('button.tb.run', { dataset: { tipKey: 'run.runTip' }, disabled: !this.workspace, onclick: () => this.runActive('run') }, icon('play'), el('span', t('run.run'))),
      el('div.sep'),
      el('button.tb' + (this.leftHidden ? '' : '.on'), { dataset: { tipKey: 'view.toggleLeft' }, onclick: () => this.toggleSide('left') }, icon('panelL')),
      el('button.tb' + (this.bottomOpen ? '.on' : ''), { dataset: { tipKey: 'view.togglePanel' }, onclick: () => this.togglePanel() }, icon('panelB')),
      el('button.tb' + (this.rightHidden ? '' : '.on'), { dataset: { tipKey: 'view.toggleRight' }, onclick: () => this.toggleSide('right') }, icon('panelR')));
  }

  fileMenu() {
    const recent = (this.settings.recent || []).filter(r => r !== this.workspace?.root).slice(0, 6);
    return [
      { label: t('menu.newProject'), key: 'Ctrl+Shift+N', icon: 'project', run: () => this.newProject() },
      { label: t('menu.openFolder'), key: 'Ctrl+O', icon: 'folderOpen', run: () => this.pickWorkspace() },
      ...recent.map(r => ({ label: shortPath(r), run: () => this.openWorkspace(r) })),
      '-',
      { label: t('menu.newForm'), key: 'Ctrl+N', icon: 'plus', disabled: !this.workspace?.projects.length, run: () => this.newForm() },
      { label: t('menu.newUserControl'), icon: 'control', disabled: !this.workspace?.projects.length, run: () => this.newUserControl() },
      '-',
      { label: t('common.save'), key: 'Ctrl+S', icon: 'save', disabled: !this.active?.doc.dirty, run: () => this.save() },
      { label: t('menu.saveAll'), key: 'Ctrl+Shift+S', disabled: ![...this.editors.values()].some(e => e.doc.dirty), run: () => this.saveAll() },
      '-',
      { label: t('menu.closeTab'), key: 'Ctrl+W', disabled: !this.active, run: () => this.closeEditor(this.active) },
      { label: t('menu.settings'), icon: 'gear', run: () => this.settingsDialog() },
    ];
  }

  editMenu() {
    const ed = this.active, d = ed?.doc, has = (ed?.controls.length || 0) > 0;
    return [
      { label: t('edit.undo') + (d?.canUndo && d.undoLabel ? ' ' + t('history.' + d.undoLabel) : ''), key: 'Ctrl+Z', disabled: !d?.canUndo, run: () => d.undo() },
      { label: t('edit.redo') + (d?.canRedo && d.redoLabel ? ' ' + t('history.' + d.redoLabel) : ''), key: 'Ctrl+Y', disabled: !d?.canRedo, run: () => d.redo() },
      '-',
      { label: t('edit.cut'), key: 'Ctrl+X', disabled: !has, run: () => ed.cut() },
      { label: t('edit.copy'), key: 'Ctrl+C', disabled: !has, run: () => ed.copy() },
      { label: t('edit.paste'), key: 'Ctrl+V', disabled: !ed || !this.clipboard?.length, run: () => ed.paste() },
      { label: t('edit.duplicate'), key: 'Ctrl+D', disabled: !has, run: () => ed.duplicate() },
      { label: t('edit.delete'), key: 'Del', disabled: !has, run: () => ed.remove() },
      { label: t('edit.selectAll'), key: 'Ctrl+A', disabled: !ed, run: () => ed.selectAll() },
      '-',
      { label: t('edit.rename'), key: 'F2', disabled: ed?.controls.length !== 1, run: () => this.renameControl(ed, ed.primary) },
      { label: t('edit.centerH'), disabled: !has, run: () => ed.center(true) },
      { label: t('edit.centerV'), disabled: !has, run: () => ed.center(false) },
      { label: t('edit.bringToFront'), disabled: !has, run: () => ed.order(true) },
      { label: t('edit.sendToBack'), disabled: !has, run: () => ed.order(false) },
    ];
  }

  viewMenu() {
    const ed = this.active;
    return [
      { label: t('view.toggleLeft'), checked: !this.leftHidden, run: () => this.toggleSide('left') },
      { label: t('view.toggleRight'), checked: !this.rightHidden, run: () => this.toggleSide('right') },
      { label: t('view.togglePanel'), key: 'Ctrl+J', checked: this.bottomOpen, run: () => this.togglePanel() },
      '-',
      { label: t('view.zoomIn'), key: 'Ctrl++', disabled: !ed?.canvas, run: () => ed.canvas.setZoom(ed.canvas.zoom * 1.25) },
      { label: t('view.zoomOut'), key: 'Ctrl+-', disabled: !ed?.canvas, run: () => ed.canvas.setZoom(ed.canvas.zoom / 1.25) },
      { label: t('view.zoomReset'), key: 'Ctrl+0', disabled: !ed?.canvas, run: () => ed.canvas.setZoom(1) },
      '-',
      ...[0, 4, 8, 16].map(g => ({ label: g ? t('view.grid', g) : t('view.gridOff'), checked: this.design.grid === g, run: () => this.setDesign({ grid: g }) })),
      '-',
      { label: t('editor.viewCode'), key: 'F7', icon: 'code', disabled: !ed, run: () => this.viewCode(ed) },
    ];
  }

  runMenu() {
    const busy = !!this.running;
    return [
      { label: t('run.run'), key: 'F5', icon: 'play', disabled: busy || !this.workspace, run: () => this.runActive('run') },
      { label: t('run.build'), key: 'Ctrl+Shift+B', icon: 'build', disabled: busy || !this.workspace, run: () => this.runActive('build') },
      { label: t('run.stop'), key: 'Shift+F5', icon: 'stop', disabled: !busy, run: () => this.stop() },
    ];
  }

  helpMenu() {
    return [
      { label: t('help.shortcuts'), run: () => this.shortcutsDialog() },
      { label: t('update.whatsNew'), run: () => this.whatsNew(true, true) },
      { label: t('update.check'), run: () => this.checkUpdates(true) },
      { label: t('help.about'), run: () => dialog({ title: 'Cheren ' + (this.info.version || ''), text: t('help.aboutText'), buttons: [{ label: t('common.ok'), kind: 'pri', value: true }] }) },
    ];
  }

  // ---------------------------------------------------------------- layout

  restoreLayout() {
    const l = this.settings.layout || {};
    const root = document.documentElement.style;
    if (l.left) root.setProperty('--left', l.left + 'px');
    if (l.right) root.setProperty('--right', l.right + 'px');
    if (l.bottom) root.setProperty('--bottom', l.bottom + 'px');
    this.leftHidden = !!l.leftHidden;
    this.rightHidden = !!l.rightHidden;
    this.bottomOpen = !!l.bottomOpen;
    this.applySides();
  }

  saveLayout() {
    const cs = getComputedStyle(document.documentElement);
    const n = v => parseInt(cs.getPropertyValue(v)) || undefined;
    this.persist('layout', { left: n('--left'), right: n('--right'), bottom: n('--bottom'), leftHidden: this.leftHidden, rightHidden: this.rightHidden, bottomOpen: this.bottomOpen });
  }

  applySides() {
    $('#main').classList.toggle('noleft', !!this.leftHidden);
    $('#main').classList.toggle('noright', !!this.rightHidden);
    $('#bottom').classList.toggle('closed', !this.bottomOpen);
  }

  toggleSide(which) {
    if (which === 'left') this.leftHidden = !this.leftHidden; else this.rightHidden = !this.rightHidden;
    this.applySides();
    this.buildChrome();
    this.saveLayout();
  }

  togglePanel(open) {
    this.bottomOpen = open ?? !this.bottomOpen;
    this.applySides();
    this.buildChrome();
    this.saveLayout();
  }

  wireSplitters() {
    const drag = (split, varName, axis, sign, min, max) => {
      split.addEventListener('pointerdown', e => {
        e.preventDefault();
        split.setPointerCapture(e.pointerId);
        split.classList.add('drag');
        const start = axis === 'x' ? e.clientX : e.clientY;
        const size0 = parseInt(getComputedStyle(document.documentElement).getPropertyValue(varName));
        const move = ev => {
          const d = ((axis === 'x' ? ev.clientX : ev.clientY) - start) * sign;
          document.documentElement.style.setProperty(varName, Math.max(min, Math.min(max(), size0 + d)) + 'px');
        };
        const up = () => {
          split.classList.remove('drag');
          split.removeEventListener('pointermove', move);
          split.removeEventListener('pointerup', up);
          this.saveLayout();
        };
        split.addEventListener('pointermove', move);
        split.addEventListener('pointerup', up);
      });
    };
    drag($('#splitLeft'), '--left', 'x', 1, 180, () => innerWidth * 0.4);
    drag($('#splitRight'), '--right', 'x', -1, 240, () => innerWidth * 0.45);
    // Inside the panel (a sibling would add a row to the body grid).
    const hs = el('div.split.h', { style: { position: 'absolute', left: 0, right: 0, top: '-1px', height: '1px' } });
    $('#bottom').prepend(hs);
    drag(hs, '--bottom', 'y', -1, 80, () => innerHeight * 0.6);
  }

  // ---------------------------------------------------------------- settings

  persist(key, value) {
    this.settings[key] = value;
    call('settings.set', { key, value }).catch(() => { });
  }

  setDesign(patch) {
    Object.assign(this.design, patch);
    this.persist('design', this.design);
    this.buildChrome();
    this.active?.canvas?.draw();
  }

  /** strings.json in the project root: what "@key" texts show in the designer (the IDE's language, else English). */
  async loadDesignStrings(reload = true) {
    try { this.designAll = await call('ws.strings'); } catch { this.designAll = null; }
    if (reload) for (const ed of this.editors.values()) if (!ed.isCode && ed.canvas) ed.canvas.load();
  }

  designStrings() {
    const all = this.designAll;
    if (!all || typeof all !== 'object') return null;
    return all[language()] || all.en || null;
  }

  async setLang(code) {
    this.persist('language', code);
    await setLanguage(code);
    if (this.designAll) for (const ed of this.editors.values()) if (!ed.isCode && ed.canvas) ed.canvas.load();
    this.renderAll();
    if (monacoLanguage() && monacoLanguage() !== code) toast(t('code.languageRestart'), 'info', 6000);
    for (const ed of this.editors.values()) ed.check();   // live problem texts are translated
  }

  async settingsDialog() {
    const lang = el('select.dd', {}, LANGUAGES.map(l => el('option', { value: l.code, selected: l.code === language() }, l.name)));
    const editors = ['internal', 'auto', ...(this.info.editors || [])];
    const cur = this.settings.editor || 'internal';
    const editorLabel = e => (e === 'internal' ? t('settings.editorInternal') : e === 'auto' ? t('settings.editorAuto') : e);
    const editor = el('select.dd', {}, [...editors, ...(editors.includes(cur) ? [] : [cur])].map(e => el('option', { value: e, selected: e === cur }, editorLabel(e))));
    const custom = el('input.in.num', { placeholder: 'subl {file}:{line}:{col}', value: editors.includes(cur) ? '' : cur, spellcheck: false });
    const grid = el('select.dd', {}, [0, 4, 8, 16].map(g => el('option', { value: g, selected: g === this.design.grid }, g ? g + ' px' : t('view.gridOff'))));
    const body = el('div',
      field(t('settings.language'), lang),
      field(t('settings.editor'), editor),
      field(t('settings.editorCustom'), custom),
      field(t('settings.grid'), grid));
    const scrim = el('div.scrim');
    const close = async ok => {
      scrim.remove();
      if (!ok) return;
      const ed = custom.value.trim() || editor.value;
      this.persist('editor', ed === 'internal' ? null : ed);
      this.setDesign({ grid: Number(grid.value) });
      if (lang.value !== language()) await this.setLang(lang.value);
    };
    scrim.append(el('div.dlg', el('div.db', el('h3', t('menu.settings')), body),
      el('div.df', el('button.btn.pri', { onclick: () => close(true) }, t('common.save')), el('button.btn', { onclick: () => close(false) }, t('common.cancel')))));
    scrim.addEventListener('keydown', e => { if (e.key === 'Escape') close(false); });
    document.body.append(scrim);
    lang.focus();
  }

  shortcutsDialog() {
    const rows = [['Ctrl+S', 'common.save'], ['Ctrl+Z / Ctrl+Y', 'help.k.undo'], ['Ctrl+C / X / V / D', 'help.k.clipboard'], ['Del', 'edit.delete'],
      ['← → ↑ ↓', 'help.k.nudge'], ['Shift + ← → ↑ ↓', 'help.k.nudgeGrid'], ['Alt + ← → ↑ ↓', 'help.k.resize'], ['Alt + ' + t('help.k.drag'), 'help.k.noSnap'],
      ['Enter / ' + t('help.k.dblclick'), 'help.k.bind'], ['F2', 'edit.rename'], ['F5 / Shift+F5', 'help.k.run'], ['F7', 'editor.viewCode'],
      ['Ctrl + ' + t('help.k.click') + ' / F12', 'help.k.definition'], ['Ctrl+1 … 9', 'help.k.tab'], [t('help.k.mouse45'), 'help.k.backForward'], ['Ctrl+J', 'view.togglePanel'], ['Ctrl + ' + t('help.k.wheel'), 'help.k.zoom'], ['Esc', 'help.k.parent']];
    const scrim = el('div.scrim', { onclick: e => { if (e.target === scrim) scrim.remove(); } });
    scrim.append(el('div.dlg', { style: { width: '520px' } }, el('div.db', el('h3', t('help.shortcuts')),
      el('div', rows.map(([k, d]) => el('div.prop', el('label', { style: { fontFamily: 'var(--mono)', color: 'var(--fg)' } }, k), el('span', t(d)))))),
      el('div.df', el('button.btn.pri', { onclick: () => scrim.remove() }, t('common.close')))));
    document.body.append(scrim);
    scrim.querySelector('.btn').focus();
    scrim.addEventListener('keydown', e => { if (e.key === 'Escape') scrim.remove(); });
  }

  // ---------------------------------------------------------------- workspace

  async pickWorkspace() {
    const path = await call('ws.pick', { title: t('menu.openFolder') });
    if (path) await this.openWorkspace(path);
  }

  async openWorkspace(path, quiet = false) {
    if (!(await this.closeAll())) return;
    // the last build's messages belong to the project being closed
    this.panel.setBuild([]);
    try {
      this.workspace = await call('ws.open', { path });
      await this.loadDesignStrings(false);
      this.persist('lastWorkspace', this.workspace.root);
      this.settings.recent = [this.workspace.root, ...(this.settings.recent || []).filter(r => !samePath(r, this.workspace.root))].slice(0, 10);
      await this.loadUserControls();
      this.renderAll();
      const reopen = (this.settings.openForms || {})[this.workspace.root.toLowerCase()] || [];
      for (const p of reopen) {
        if (/\.(cs|csx)$/i.test(p)) { await this.openCode(p, 1, 1, true); continue; }
        const f = this.findForm(p);
        if (f) await this.openForm(f, true);
      }
      if (!this.active) {
        const first = this.allForms()[0];
        if (first) await this.openForm(first);
      }
    } catch (e) {
      if (!quiet) toast(errorText(e), 'error', 6000);
      this.workspace = null;
      this.renderAll();
    }
  }

  async rescan() {
    if (!this.workspace) return;
    try { this.workspace = await call('ws.scan'); } catch { }
    this.explorer.render();
    await this.refreshUserControls();
  }

  // ---------------------------------------------------------------- user controls

  /** The project's user controls: [{ name, fullName, path }]. */
  userControls() {
    return this.allForms().filter(f => f.isUserControl && f.formClass).map(f => ({ name: f.formClass.split('.').pop(), fullName: f.formClass, path: f.path }));
  }

  /** Type name -> full name, as the generator resolves "type": "ProfileCard" (a name used twice needs the full name). */
  userControlNames() {
    const m = {}, dup = new Set();
    for (const u of this.userControls()) {
      m[u.fullName] = u.fullName;
      if (m[u.name] && m[u.name] !== u.fullName) dup.add(u.name); else m[u.name] = u.fullName;
    }
    for (const d of dup) delete m[d];
    return m;
  }

  /** Reads the user control schemas (an open one: its unsaved state) and adds them to the toolbox catalog. */
  async loadUserControls() {
    const map = new Map();
    for (const u of this.userControls()) {
      const open = [...this.editors.values()].find(e => !e.isCode && samePath(e.path, u.path));
      let s = open ? open.doc.schema : null;
      if (!s) { try { s = parseJsonc(await call('ws.read', { path: u.path })).value; } catch { } }
      if (s) map.set(u.fullName, s);
    }
    this.ucSchemas = map;
    if (this.catalog) withUserControls(this.catalog, this.userControls());
  }

  expandForPage(schema) { return expandUserControls(schema, this.ucSchemas, this.userControlNames()); }

  /** After a user control changed: toolbox, every form drawing it, and the checks. */
  async refreshUserControls() {
    await this.loadUserControls();
    this.toolbox?.render();
    for (const e of this.editors.values()) if (!e.isCode) { e.canvas?.refresh(); e.check(); }
  }

  async newUserControl(project) {
    project ||= this.projectOf(this.active?.path) || this.workspace?.projects[0];
    if (!project) return;
    const taken = new Set(this.allForms().map(f => f.name.toLowerCase()));
    let n = 1;
    while (taken.has('usercontrol' + n)) n++;
    const ns = this.active?.doc.formClass?.split('.').slice(0, -1).join('.') || project.name.replace(/[^\p{L}\p{Nd}_.]/gu, '');
    const name = await prompt(t('newUserControl.title'), t('newUserControl.label'), (ns ? ns + '.' : '') + 'UserControl' + n, v => {
      const parts = v.split('.');
      if (!parts.every(isIdentifier)) return t('errors.badIdentifier', v);
      if (taken.has(parts.at(-1).toLowerCase())) return t('errors.exists', parts.at(-1));
      return '';
    });
    if (!name) return;
    try {
      const entry = await call('ws.newUserControl', { dir: project.dir, className: name });
      await this.rescan();
      await this.openForm(this.findForm(entry.path) || entry);
    } catch (e) { toast(errorText(e), 'error', 6000); }
  }

  allForms() {
    if (!this.workspace) return [];
    return [...this.workspace.projects.flatMap(p => p.forms), ...this.workspace.looseForms];
  }

  findForm(path) { return this.allForms().find(f => samePath(f.path, path)); }

  projectOf(formPath) {
    return this.workspace?.projects.find(p => p.forms.some(f => samePath(f.path, formPath)));
  }

  /** "…" of an image property: picks a picture, copies it into the project's assets folder; its path or null. */
  async pickImage(ed) {
    const project = this.projectOf(ed?.path) || this.workspace?.projects[0];
    const dir = project?.dir || (ed?.path ? String(ed.path).replace(/[\\/][^\\/]*$/, '') : this.workspace?.root);
    if (!dir) return null;
    try {
      return (await call('asset.pickImage', { dir, title: t('insp.pickImage') })) || null;
    } catch (e) { toast(errorText(e), 'error', 6000); return null; }
  }

  /** Installed font families (once). */
  async fontFamilies() {
    if (!this.fonts) this.fonts = call('fonts.list').catch(() => []);
    return this.fonts;
  }

  /** File → New Project: name, location, package source; creates it and opens the folder. */
  async newProject() {
    const parentOf = p => String(p || '').replace(/[\\/][^\\/]*[\\/]?$/, '');
    let location = this.settings.projectsDir || (this.workspace ? parentOf(this.workspace.root) : this.info.documents) || '';
    const name = el('input.in', { value: uniqueName(), spellcheck: false });
    const loc = el('input.in.num', { value: location, spellcheck: false });
    const browse = el('button.btn', { type: 'button' }, t('newProject.browse'));
    const source = el('input.in.num', { value: this.settings.packageSource || this.info.defaultSource || '', spellcheck: false });
    const folder = el('div', { style: { color: 'var(--fg3)', fontSize: '12px', marginTop: '10px', wordBreak: 'break-all' } });
    const err = el('div', { style: { color: 'var(--danger)', fontSize: '12px', marginTop: '6px', minHeight: '16px' } });
    const create = el('button.btn.pri', {}, t('newProject.create'));
    const cancel = el('button.btn', {}, t('common.cancel'));

    function uniqueName() { return 'Uygulama' + (Math.floor(Math.random() * 900) + 100); }
    const problem = () => {
      const v = name.value.trim();
      if (!v) return t('errors.projectName', v);
      if (!v.split('.').every(isIdentifier) || /[\\/:*?"<>|]/.test(v)) return t('errors.projectName', v);
      if (!loc.value.trim()) return t('newProject.noLocation');
      // Nelian.Forms is not on nuget.org yet: without a package folder the project can't restore (NU1101).
      if (!source.value.trim()) return t('newProject.noSource');
      return '';
    };
    const update = () => {
      const sep = loc.value.includes('/') && !loc.value.includes('\\') ? '/' : '\\';
      folder.textContent = t('newProject.folder', loc.value.replace(/[\\/]$/, '') + sep + name.value.trim());
      err.textContent = problem();
      create.disabled = !!err.textContent;
    };
    name.addEventListener('input', update);
    loc.addEventListener('input', update);
    source.addEventListener('input', update);
    browse.addEventListener('click', async () => {
      const p = await call('ws.pick', { title: t('newProject.location') });
      if (p) { loc.value = p; update(); }
    });

    const scrim = el('div.scrim');
    const close = () => { scrim.remove(); document.removeEventListener('keydown', onKey, true); };
    const go = async () => {
      if (problem()) { update(); return; }
      create.disabled = true;
      try {
        const r = await call('ws.newProject', { parent: loc.value.trim(), name: name.value.trim(), source: source.value.trim() || null });
        this.persist('projectsDir', loc.value.trim());
        if (source.value.trim()) this.persist('packageSource', source.value.trim());
        close();
        for (const w of r.warnings || []) toast(w, 'warning', 8000);
        await this.openWorkspace(r.dir);
        toast(t('newProject.done', name.value.trim()), 'ok', 4000);
      } catch (e) {
        err.textContent = errorText(e);
        create.disabled = false;
      }
    };
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); go(); }
    };
    create.addEventListener('click', go);
    cancel.addEventListener('click', close);
    document.addEventListener('keydown', onKey, true);

    scrim.append(el('div.dlg', { style: { width: '520px' }, role: 'dialog', 'aria-modal': 'true' },
      el('div.db',
        el('h3', t('newProject.title')),
        el('p', t('newProject.text', this.info.formsVersion)),
        el('div.fld', el('label', t('newProject.name')), name),
        el('div.fld', el('label', t('newProject.location')), el('div', { style: { display: 'flex', gap: '6px' } }, loc, browse)),
        el('div.fld', el('label', t('newProject.source')), source, el('div', { style: { color: 'var(--fg3)', fontSize: '12px', marginTop: '6px' } }, t('newProject.sourceHint'))),
        folder, err),
      el('div.df', create, cancel)));
    document.body.append(scrim);
    update();
    name.focus();
    name.select();
  }

  async newForm(project) {
    project ||= this.projectOf(this.active?.path) || this.workspace?.projects[0];
    if (!project) return;
    const taken = new Set(this.allForms().map(f => f.name.toLowerCase()));
    let n = 1;
    while (taken.has('form' + n)) n++;
    const ns = this.active?.doc.formClass.split('.').slice(0, -1).join('.') || project.name.replace(/[^\p{L}\p{Nd}_.]/gu, '');
    const name = await prompt(t('newForm.title'), t('newForm.label'), (ns ? ns + '.' : '') + 'Form' + n, v => {
      const parts = v.split('.');
      if (!parts.every(isIdentifier)) return t('errors.badIdentifier', v);
      if (taken.has(parts.at(-1).toLowerCase())) return t('errors.exists', parts.at(-1));
      return '';
    });
    if (!name) return;
    try {
      const entry = await call('ws.newForm', { dir: project.dir, formClass: name, title: name.split('.').pop() });
      await this.rescan();
      await this.openForm(this.findForm(entry.path) || entry);
    } catch (e) { toast(errorText(e), 'error', 6000); }
  }

  // ---------------------------------------------------------------- editors / tabs

  async openForm(entry, quiet = false) {
    const existing = [...this.editors.values()].find(e => samePath(e.path, entry.path));
    if (existing) { this.activate(existing); return existing; }
    let text;
    try { text = await call('ws.read', { path: entry.path }); }
    catch (e) { if (!quiet) toast(errorText(e), 'error'); return null; }
    let ed;
    try { ed = new FormEditor(this, { ...entry }, text); }
    catch (e) { if (!quiet) toast(t('editor.cannotOpen', entry.name, e.message), 'error', 8000); return null; }
    if (ed.doc.hadComments) toast(t('editor.commentsDropped', entry.name), 'warning', 8000);
    ed.on((what, editor) => this.onEditor(what, editor));
    this.editors.set(entry.path, ed);
    this.order.push(entry.path);
    this.activate(ed);
    this.rememberTabs();
    return ed;
  }

  activate(ed) {
    if (this.active === ed) return;
    if (ed && this.active && !this.navigating) this.recordPlace();
    this.active?.hide();
    this.active = ed;
    $('#start').classList.toggle('hidden', !!ed);
    if (ed) {
      ed.mount($('#stage'));
      requestAnimationFrame(() => ed.canvas?.surface.focus());
    }
    this.inspector.bind(ed);
    this.outline.render();
    this.explorer.render();
    this.renderTabs();
    this.buildChrome();
    this.renderStatus();
    this.panel.render();
  }

  // ---------------------------------------------------------------- back / forward

  /** Where the user is: the active tab and, in code, the caret. */
  place() {
    const ed = this.active;
    return ed ? { path: ed.path, ...(ed.isCode ? ed.cursor : null) } : null;
  }

  /** Call before a jump, so Back returns here. */
  recordPlace() { this.nav.record(this.place()); }

  /** Back (-1) or forward (1), through tabs that are still open. */
  navigate(dir) {
    const place = this.nav.go(dir, this.place(), p => this.editors.has(p.path));
    if (!place) return;
    const ed = this.editors.get(place.path);
    this.navigating = true;
    try { this.activate(ed); } finally { this.navigating = false; }
    if (ed.isCode && place.line) ed.goto(place.line, place.column);
  }

  /** Go to definition, in another file: code at its line, a control selected in the designer. */
  async openDefinition(path, line, column, control) {
    if (!control) { await this.openCode(path, line, column); return; }
    const ed = await this.openForm(this.findForm(path) || { path, name: fileName(path).replace(/\.pui\.json$/i, '') });
    if (ed?.doc.get(control)) ed.select([control]);
  }

  onEditor(what, ed) {
    if (ed.isCode) return this.onCode(what, ed);
    if (what === 'selection') {
      if (ed === this.active) { this.inspector.render(); this.outline.render(); this.outline.revealSelection(); this.buildChrome(); this.renderStatus(); }
      return;
    }
    if (what === 'issues') { this.panel.render(); return; }
    if (what === 'saved' && ed.doc.isUserControl) this.refreshUserControls();   // forms that place it redraw
    if (what === 'saved') for (const e of this.editors.values()) if (e.isCode) e.scheduleLive?.();   // its controls changed
    // doc / saved
    if (ed === this.active) { this.inspector.refresh(); this.outline.render(); this.buildChrome(); this.renderStatus(); }
    this.renderTabs();
    this.explorer.render();
    this.reportDirty();
  }

  /** Code tabs report every keystroke: update only what changed, at most once a frame. */
  onCode(what, ed) {
    if (what === 'issues') { this.panel.render(); return; }
    // Another file changed (a handler added, a form saved): open code tabs check again.
    if (what === 'saved') for (const e of this.editors.values()) if (e.isCode && e !== ed) e.scheduleLive?.();
    if (what === 'saved') for (const e of this.editors.values()) if (!e.isCode) e.check();   // handlers may have changed
    const dirty = ed.doc.dirty;
    if (dirty !== ed.lastDirty || what === 'saved') {
      ed.lastDirty = dirty;
      this.renderTabs();
      this.reportDirty();
    }
    if (ed !== this.active || this.codeFrame) return;
    this.codeFrame = requestAnimationFrame(() => {
      this.codeFrame = 0;
      if (what !== 'cursor') this.buildChrome();
      this.renderStatus();
    });
  }

  renderTabs() {
    const host = $('#tabs');
    host.textContent = '';
    for (const path of this.order) {
      const ed = this.editors.get(path);
      if (!ed) continue;
      const tab = el('div.tab' + (ed === this.active ? '.on' : '') + (ed.doc.dirty ? '.dirty' : ''), { role: 'tab', title: path, onclick: () => this.activate(ed) },
        icon(ed.isCode ? 'code' : 'form'), el('span.n', ed.name),
        el('button.x', { 'aria-label': t('common.close'), onclick: e => { e.stopPropagation(); this.closeEditor(ed); } }, icon('close')));
      tab.addEventListener('auxclick', e => { if (e.button === 1) this.closeEditor(ed); });
      host.append(tab);
    }
  }

  async closeEditor(ed) {
    if (!ed) return true;
    if (ed.doc.dirty) {
      this.activate(ed);
      const r = await dialog({ title: t('close.title', ed.name), text: t('close.text'), buttons: [
        { label: t('common.save'), kind: 'pri', value: 'save' }, { label: t('common.dontSave'), value: 'drop' }, { label: t('common.cancel'), value: null }] });
      if (r.button === null) return false;
      if (r.button === 'save' && !(await ed.save())) return false;
    }
    const i = this.order.indexOf(ed.path);
    this.order.splice(i, 1);
    this.editors.delete(ed.path);
    ed.dispose();
    if (this.active === ed) {
      this.active = null;
      const next = this.editors.get(this.order[Math.min(i, this.order.length - 1)]);
      if (next) this.activate(next);
      else { this.activate(null); this.renderStart(); }
    } else this.renderTabs();
    this.rememberTabs();
    this.panel.render();
    this.reportDirty();
    return true;
  }

  async closeAll() {
    // Leaving a project keeps its tab list (closing the tabs one by one used to empty it: coming back
    // reopened only the first form).
    this.rememberTabs();
    this.keepTabs = true;
    try {
      for (const ed of [...this.editors.values()]) if (!(await this.closeEditor(ed))) { this.keepTabs = false; this.rememberTabs(); return false; }
    } finally { this.keepTabs = false; }
    return true;
  }

  rememberTabs() {
    if (!this.workspace || this.keepTabs) return;
    const all = { ...(this.settings.openForms || {}) };
    all[this.workspace.root.toLowerCase()] = [...this.order];
    this.persist('openForms', all);
  }

  async save() { if (this.active) await this.active.save(); }

  async saveAll() {
    for (const ed of this.editors.values()) if (!(await ed.save())) return false;
    return true;
  }

  reportDirty() {
    const dirty = [...this.editors.values()].some(e => e.doc.dirty);
    if (dirty !== this.lastDirty) { this.lastDirty = dirty; call('app.setDirty', { dirty }).catch(() => { }); }
  }

  /** URL of a form's folder in the canvas (base for relative image paths). */
  formBase(entry) {
    const root = (this.workspace?.root || '').replace(/\\/g, '/').replace(/\/$/, '');
    // The running app resolves "assets/x.png" from its output folder, which mirrors the project folder
    // (Content assets\**): the designer resolves from the project too, not from the form's own folder.
    const project = this.projectOf(entry.path);
    const dir = String(project ? project.dir + '/x' : entry.path).replace(/\\/g, '/').replace(/\/[^/]*$/, '');
    const rel = dir.toLowerCase().startsWith(root.toLowerCase()) ? dir.slice(root.length).replace(/^\//, '') : '';
    return '/ws/' + rel.split('/').filter(Boolean).map(encodeURIComponent).join('/') + (rel ? '/' : '');
  }

  // ---------------------------------------------------------------- commands used by panels

  async renameControl(ed, id) {
    if (!ed || id === FORM) return;
    const v = await prompt(t('rename.title'), t('rename.label'), id, s => {
      if (s === id) return '';
      if (!isIdentifier(s)) return t('errors.badIdentifier', s);
      if (ed.doc.ids().has(s)) return t('errors.idTaken', s);
      return '';
    });
    if (v && v !== id) ed.doc.rename(id, v);
  }

  resizeForm(ed, w, h) {
    const s = ed.doc.schema;
    const w0 = +s.width || 800, h0 = +s.height || 600;
    w = Math.max(120, Number(w) || w0);
    h = Math.max(80, Number(h) || h0);
    ed.doc.begin('resizeForm');
    ed.doc.setMany(anchorPatches(s.controls, w - w0, h - h0), 'resizeForm');
    ed.doc.setProps(FORM, { width: w, height: h }, 'resizeForm');
    ed.doc.commit();
  }

  /** F7: from a form to its code; from code back to its form (designer). */
  async viewCode(ed) {
    if (!ed) return;
    if (ed.isCode) {
      const form = this.allForms().find(f => f.codePath && samePath(f.codePath, ed.path));
      if (form) await this.openForm(form);
      else toast(t('code.noForm', ed.name), 'info');
      return;
    }
    if (!ed.entry.codePath) { toast(t('editor.noCode', ed.name), 'warning'); return; }
    await this.openFile(ed.entry.codePath, 1, 1);
  }

  /** Explorer click: forms in the designer, text files in the code editor, anything else in the system's file manager. */
  async openPath(path) {
    if (/\.pui\.json$/i.test(path)) return this.openForm(this.findForm(path) || { path, name: path.split(/[\\/]/).pop().replace(/\.pui\.json$/i, '') });
    if (/\.(cs|csx)$/i.test(path)) return this.openFile(path, 1, 1);
    if (BINARY.test(path)) return call('ws.reveal', { path }).catch(e => toast(errorText(e), 'error'));
    return this.openCode(path, 1, 1);
  }

  /** C# files open in Cheren's own editor unless Settings names an external one. */
  useInternalEditor(file) {
    const e = this.settings.editor;
    return /\.(cs|csx)$/i.test(file) && (!e || e === 'internal');
  }

  /** Opens a file at a line. reload: the file was just changed on disk by Cheren itself (stub). */
  async openFile(file, line = 1, column = 1, opts = {}) {
    if (this.useInternalEditor(file)) return this.openCode(file, line, column, false, !!opts.reload);
    try {
      const editor = await call('editor.open', { file, line, column });
      this.statusNote(t('editor.opened', fileName(file), editor));
    } catch (e) { toast(errorText(e), 'error', 6000); }
  }

  async openCode(path, line = 1, column = 1, quiet = false, reload = false) {
    let ed = [...this.editors.values()].find(e => samePath(e.path, path));
    if (!ed) {
      let text;
      try { text = await call('ws.read', { path }); }
      catch (e) { if (!quiet) toast(errorText(e), 'error'); return null; }
      ed = new CodeEditor(this, path, text);
      ed.on((what, editor) => this.onEditor(what, editor));
      this.editors.set(path, ed);
      this.order.push(path);
      this.applyMarkers(ed);
      this.rememberTabs();
    } else if (reload && ed.isCode) {
      await ed.reloadFromDisk();
    }
    this.activate(ed);
    if (ed.isCode) ed.goto(line, column);
    return ed;
  }

  /** Build messages as squiggles in open code tabs. */
  applyMarkers(only = null) {
    for (const ed of only ? [only] : this.editors.values())
      if (ed.isCode) ed.setMarkers(this.panel.build.filter(m => samePath(m.file, ed.path)));
  }

  // ---------------------------------------------------------------- build / run

  runProject() {
    return (this.active && this.projectOf(this.active.path)) || this.workspace?.projects[0];
  }

  async runActive(verb) {
    const p = this.runProject();
    if (!p) { toast(t('run.noProject'), 'warning'); return; }
    await this.run(p.path, verb);
  }

  /** NU1101: the project has no folder to restore Nelian.Forms from (it is not on nuget.org yet). */
  async offerSource(project) {
    const src = this.settings.packageSource || this.info.defaultSource;
    if (!src) { toast(t('run.noSourceKnown'), 'warning', 8000); return; }
    if (!(await confirm(t('run.noSourceTitle'), t('run.noSourceText', src), t('run.addSource')))) return;
    try {
      await call('project.addSource', { project, source: src });
      toast(t('run.sourceAdded'), 'ok', 4000);
    } catch (e) { toast(errorText(e), 'error', 6000); }
  }

  async run(project, verb) {
    if (this.running) return;
    if (!(await this.saveAll())) return;
    this.panel.outputLines = [];
    this.panel.output.textContent = '';
    this.panel.show('output');
    this.panel.appendOutput('> dotnet ' + verb + ' ' + fileName(project), 'out');
    try {
      const r = await call('run.start', { project, verb });
      this.panel.setBuild(r.messages);
      this.applyMarkers();
      const errors = r.messages.filter(m => m.severity === 'error').length;
      if (errors) { toast(t('run.failed', errors), 'error', 6000); this.panel.show('problems'); }
      if (r.messages.some(m => m.code === 'NU1101' && /Nelian\.Forms/i.test(m.message || ''))) await this.offerSource(project);
      else if (verb === 'build') toast(t('run.built'), 'ok', 2500);
      this.panel.appendOutput(t('run.exited', r.exitCode), 'out');
    } catch (e) {
      toast(errorText(e), 'error', 6000);
    }
  }

  stop() { call('run.stop').catch(() => { }); }

  // ---------------------------------------------------------------- host events

  wireHost() {
    on('run.output', d => this.panel.appendOutput(d.line, d.stream));
    on('run.state', d => {
      this.running = d.state === 'idle' ? null : d.state;
      this.buildChrome();
      this.renderStatus();
    });
    on('ws.changed', d => this.externalChange(d.path, d.exists));
    on('ws.tree', d => this.explorer.refreshDir(d.dir));
    on('app.closeRequested', () => this.quit());
  }

  async externalChange(path, exists) {
    if (/[\\/]strings\.json$/i.test(path) && this.workspace && samePath(path.replace(/[\\/][^\\/]*$/, ''), this.workspace.root)) { await this.loadDesignStrings(); return; }
    if (/\.(pui\.json|csproj)$/i.test(path)) this.rescan();
    const ed = [...this.editors.values()].find(e => samePath(e.path, path));
    if (/\.cs$/i.test(path)) {
      if (ed?.isCode && exists) {
        if (!ed.doc.dirty || await confirm(t('external.title', ed.name), t('external.text'), t('external.reload'), 'dng')) {
          await ed.reloadFromDisk();
          this.statusNote(t('external.reloaded', ed.name));
        }
      }
      for (const e of this.editors.values()) {
        if (e.isCode) continue;
        if (!e.entry.codePath) { const f = this.findForm(e.path); if (f?.codePath) e.entry.codePath = f.codePath; }
        e.check();   // handlers may have been added or removed in the editor
      }
      return;
    }
    if (!ed || !exists) return;
    let text;
    try { text = await call('ws.read', { path }); } catch { return; }
    if (text === ed.doc.serialize()) return;
    if (ed.doc.dirty) {
      const keep = await confirm(t('external.title', ed.name), t('external.text'), t('external.reload'), 'dng');
      if (!keep) return;
    }
    try { ed.doc.replaceText(text); this.statusNote(t('external.reloaded', ed.name)); }
    catch (e) { toast(t('editor.cannotOpen', ed.name, e.message), 'error'); }
  }

  async quit() {
    if (await this.confirmClose()) call('app.quit').catch(() => { });
  }

  /** Unsaved tabs: save all / don't save / cancel. True when Cheren may close. */
  async confirmClose() {
    const dirty = [...this.editors.values()].filter(e => e.doc.dirty);
    if (dirty.length) {
      const r = await dialog({ title: t('quit.title'), text: t('quit.text', dirty.map(e => e.name).join(', ')), buttons: [
        { label: t('menu.saveAll'), kind: 'pri', value: 'save' }, { label: t('common.dontSave'), value: 'drop' }, { label: t('common.cancel'), value: null }] });
      if (r.button === null) return false;
      if (r.button === 'save' && !(await this.saveAll())) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------- updates

  /**
   * Installed copies look for a newer version on the updates branch (at start, and from Help).
   * Update now: save prompt, then Cheren Setup takes over (Cheren closes, updates, opens again).
   */
  async checkUpdates(manual = false) {
    let r;
    try { r = await call('update.check'); }
    catch (e) { if (manual) toast(errorText(e), 'error', 6000); return; }
    if (!r.installed) { if (manual) toast(t('update.devBuild', r.current), 'info', 6000); return; }
    if (!r.latest) { if (manual) toast(t('update.offline'), 'warning', 6000); return; }
    if (!r.available) { if (manual) toast(t('update.upToDate', r.current), 'ok', 4000); return; }
    if (!manual && this.updateAsked === r.latest) return;
    this.updateAsked = r.latest;
    const d = await dialog({ title: t('update.title'), text: t('update.text', r.latest, r.current), buttons: [
      { label: t('update.now'), kind: 'pri', value: 'now' }, { label: t('update.later'), value: null }] });
    if (d.button !== 'now' || !(await this.confirmClose())) return;
    try { await call('update.start'); }
    catch (e) { toast(errorText(e), 'error', 8000); }
  }

  /** What's New (updates.md): once after an update, or every version from Help. Resolves when closed. */
  async whatsNew(usedBefore, all = false) {
    const current = this.info.version, last = this.settings.lastVersion;
    if (!all && last === current) return;
    let notes = [];
    try { notes = parseNotes(await call('update.notes'), language()); } catch { }
    if (!all) {
      this.persist('lastVersion', current);
      notes = unseen(notes, current, last, usedBefore);
      if (!notes.length) return;
    } else if (!notes.length) { toast(t('update.noNotes'), 'info'); return; }
    await dialog({
      title: t('update.whatsNew'),
      wide: true,
      content: el('div.notes', notes.map(n => [el('h4', 'Cheren ' + n.version),
        el('ul', n.items.map(i => el('li', inline(i).map(s => s.kind ? el(s.kind, s.text) : s.text))))]).flat()),
      buttons: [{ label: t('common.ok'), kind: 'pri', value: true }],
    });
  }

  // ---------------------------------------------------------------- keys

  wireKeys() {
    // Mouse 4 / 5. The browser would leave the page on them: both events are taken, wherever the pointer is.
    for (const type of ['mousedown', 'mouseup', 'auxclick'])
      window.addEventListener(type, e => {
        if (e.button !== 3 && e.button !== 4) return;
        e.preventDefault();
        e.stopPropagation();
        if (type === 'mouseup' && !document.querySelector('.scrim')) this.navigate(e.button === 3 ? -1 : 1);
      }, true);
    document.addEventListener('keydown', e => {
      if (document.querySelector('.scrim')) return;
      const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      const typing = e.target.matches?.('input,textarea,select');
      const ed = this.active;
      const handled = () => { e.preventDefault(); e.stopPropagation(); };

      if (e.key === 'BrowserBack' || e.key === 'BrowserForward') { handled(); this.navigate(e.key === 'BrowserBack' ? -1 : 1); return; }
      const digit = ctrl && !e.altKey && !e.shiftKey && /^(?:Digit|Numpad)([1-9])$/.exec(e.code);   // Ctrl+Alt is AltGr
      if (digit) {
        handled();
        const tab = this.editors.get(this.order[digit[1] - 1]);
        if (tab) this.activate(tab);
        return;
      }
      if ((ctrl && k === 'r') || (e.altKey && e.key === 'ArrowLeft' && !typing)) { handled(); return; }
      if (ctrl && k === 's') { handled(); e.shiftKey ? this.saveAll() : this.save(); return; }
      if (ctrl && k === 'o') { handled(); this.pickWorkspace(); return; }
      if (ctrl && k === 'n') { handled(); e.shiftKey ? this.newProject() : this.newForm(); return; }
      if (ctrl && k === 'w') { handled(); this.closeEditor(ed); return; }
      if (ctrl && k === 'j') { handled(); this.togglePanel(); return; }
      if (ctrl && e.shiftKey && k === 'b') { handled(); this.runActive('build'); return; }
      if (e.key === 'F5') { handled(); e.shiftKey ? this.stop() : this.runActive('run'); return; }
      if (e.key === 'F7') { handled(); this.viewCode(ed); return; }
      if (ctrl && e.key === 'Tab' && this.order.length > 1) {
        handled();
        const i = this.order.indexOf(ed?.path);
        this.activate(this.editors.get(this.order[(i + (e.shiftKey ? -1 : 1) + this.order.length) % this.order.length]));
        return;
      }
      if (typing || !ed) return;
      if (ctrl && k === 'z') { handled(); e.shiftKey ? ed.doc.redo() : ed.doc.undo(); return; }
      if (ctrl && k === 'y') { handled(); ed.doc.redo(); return; }
      if (e.key === 'F2') { handled(); if (ed.controls.length === 1) this.renameControl(ed, ed.primary); return; }
      // The rest only when the canvas or the outline has focus (not while using a menu or the inspector).
      const inDesigner = e.target === document.body || e.target.closest?.('.surface,#outline');
      if (inDesigner && ed.key(e)) handled();
    }, true);
  }

  // ---------------------------------------------------------------- status bar & start page

  renderStatus() {
    const s = $('#status');
    s.textContent = '';
    const ed = this.active;
    if (this.workspace) s.append(el('span.it', { title: this.workspace.root }, icon('folder'), shortPath(this.workspace.root)));
    if (this.running) s.append(el('span.it.busy', icon('spinner'), t('run.' + this.running)));
    if (ed?.isCode) {
      const c = ed.cursor;
      s.append(el('span.it', ed.name + (c ? '  ·  ' + t('code.position', c.line, c.column) : '')));
    } else if (ed) {
      const c = ed.controls;
      if (c.length === 1 && !ed.isVisual(ed.doc.get(c[0]).type)) {
        s.append(el('span.it', `${c[0]}  ·  ${ed.doc.get(c[0]).type}`));
      } else if (c.length === 1) {
        const d = ed.doc.get(c[0]);
        const r = ed.canvas?.rect(c[0]);
        s.append(el('span.it', `${c[0]}  ·  ${d.x || 0}, ${d.y || 0}  ·  ${Math.round(d.width ?? r?.w ?? 0)} × ${Math.round(d.height ?? r?.h ?? 0)}`));
      } else if (c.length > 1) s.append(el('span.it', t('status.selected', c.length)));
      else s.append(el('span.it', `${ed.doc.formClass}  ·  ${ed.doc.schema.width || 800} × ${ed.doc.schema.height || 600}`));
    }
    s.append(el('span.grow'));
    if (this.note) s.append(el('span.it', this.note));
    if (this.problemCounts) {
      const { e, w } = this.problemCounts;
      s.append(el('button.it', { onclick: () => this.panel.show('problems') }, icon('error'), String(e), icon('warning'), String(w)));
    }
    if (ed) s.append(el('span.it', ed.doc.dirty ? t('status.unsaved') : t('status.saved')));
    const langBtn = el('button.it', { dataset: { tipKey: 'settings.language' } }, icon('globe'), language().toUpperCase());
    langBtn.addEventListener('click', () => menu(LANGUAGES.map(l => ({ label: l.name, checked: l.code === language(), run: () => this.setLang(l.code) })), { x: langBtn.getBoundingClientRect().left, y: langBtn.getBoundingClientRect().top - 8 - 2 * 28 - 8 }));
    s.append(langBtn, el('span.it', 'Nelian.Forms'));
  }

  statusProblems(probs) {
    this.problemCounts = { e: probs.filter(p => p.severity === 'error').length, w: probs.filter(p => p.severity === 'warning').length };
    this.renderStatus();
  }

  statusNote(text) {
    this.note = text;
    this.renderStatus();
    clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => { this.note = ''; this.renderStatus(); }, 6000);
  }

  renderStart() {
    const s = $('#start');
    s.textContent = '';
    if (this.active) return;
    s.classList.remove('hidden');
    const box = el('div.box', el('h1', el('img.logo', { src: 'img/logo.png', alt: '' }), 'Cheren'), el('p.sub', t('start.subtitle')));
    if (!this.workspace) {
      box.append(el('button.act', { onclick: () => this.newProject() }, icon('project', 'i ic'), el('div', el('b', t('menu.newProject')), el('small', t('start.newProjectHint')))));
      box.append(el('button.act', { onclick: () => this.pickWorkspace() }, icon('folderOpen', 'i ic'), el('div', el('b', t('menu.openFolder')), el('small', t('start.openHint')))));
      const recent = (this.settings.recent || []).slice(0, 6);
      if (recent.length) {
        box.append(el('h2', t('start.recent')));
        for (const r of recent) box.append(el('button.act', { onclick: () => this.openWorkspace(r) }, icon('folder', 'i ic'), el('div', el('b', fileName(r)), el('small', r))));
      }
    } else {
      const forms = this.allForms();
      if (this.workspace.projects.length)
        box.append(el('button.act', { onclick: () => this.newForm() }, icon('plus', 'i ic'), el('div', el('b', t('menu.newForm')), el('small', t('start.newFormHint')))));
      else {
        box.append(el('div.empty', t('start.noProject')));
        box.append(el('button.act', { onclick: () => this.newProject() }, icon('project', 'i ic'), el('div', el('b', t('menu.newProject')), el('small', t('start.newProjectHint')))));
      }
      if (forms.length) {
        box.append(el('h2', t('start.forms')));
        for (const f of forms.slice(0, 8)) box.append(el('button.act', { onclick: () => this.openForm(f) }, icon('form', 'i ic'), el('div', el('b', f.name), el('small', f.formClass || f.path))));
      }
    }
    s.append(box);
  }
}

function field(label, control) {
  return el('div.fld', el('label', label), control);
}

function shortPath(p) {
  const parts = String(p).split(/[\\/]/).filter(Boolean);
  return parts.length > 3 ? '…\\' + parts.slice(-2).join('\\') : p;
}

const app = new App();
window.__cheren = app;   // debugging
app.boot().catch(e => {
  console.error(e);
  document.body.append(el('pre', { style: { position: 'fixed', inset: '40px', color: '#f1707b', whiteSpace: 'pre-wrap' } }, 'Cheren failed to start:\n' + (e.stack || e.message || e)));
});
