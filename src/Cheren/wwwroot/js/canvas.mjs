// The design surface: the form rendered by Nelian.Forms' own runtime (in design mode) inside an
// iframe, with an overlay for selection, handles, guides and drag interactions.
import { el, icon } from './ui.mjs';
import { t } from './i18n.mjs';
import { FORM } from './doc.mjs';
import { anchorPatches, childPatches, snap, resizeRect, union, intersects, contains } from './layout.mjs';
import { kind, LAYOUT_TYPES, DEFAULT_DOCK } from './catalog.mjs';

const PAD = 48;        // scene margin around the frame
const CAP_H = 32;      // fake caption height (forms with their own title bar have none)
const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
// A docked control can only be resized on its free edge.
const DOCK_HANDLES = { top: ['s'], bottom: ['n'], left: ['e'], right: ['w'], fill: [] };
const TRAY_H = 44;

export class Canvas {
  /**
   * @param {HTMLElement} host
   * @param {import('./editor.mjs').FormEditor} editor
   */
  constructor(host, editor) {
    this.editor = editor;
    this.zoom = 1;
    this.ready = false;
    this.live = false;          // a drag is updating the page directly
    this.rt = null;             // iframe window.__nfRuntime

    this.surface = el('div.surface', { tabindex: 0 });
    this.scene = el('div.scene');
    this.capEl = el('div.cap', el('span.tt'), el('span.cb', icon('minus')), el('span.cb', svgBox()), el('span.cb', icon('close')));
    this.iframe = el('iframe', { title: 'form', tabindex: -1 });
    this.frame = el('div.frame', this.capEl, this.iframe);
    this.overlay = el('div.overlay');
    this.tray = el('div.tray');
    this.tabs = new Map();      // TabControl id -> page index shown in the designer
    this.scene.append(this.frame, this.tray, this.overlay);
    this.surface.append(this.scene);
    this.zoomLabel = el('span');
    this.zoomBox = el('div.zoom',
      el('button.tb', { dataset: { tipKey: 'canvas.zoomOut' }, onclick: () => this.setZoom(this.zoom / 1.25) }, icon('minus')),
      this.zoomLabel,
      el('button.tb', { dataset: { tipKey: 'canvas.zoomIn' }, onclick: () => this.setZoom(this.zoom * 1.25) }, icon('plus')));
    host.append(this.surface, this.zoomBox);

    this.surface.addEventListener('pointerdown', e => this.onDown(e));
    this.surface.addEventListener('pointermove', e => this.onHover(e));
    this.surface.addEventListener('pointerleave', () => this.setHover(null));
    this.surface.addEventListener('dblclick', e => this.onDouble(e));
    this.surface.addEventListener('contextmenu', e => this.onContext(e));
    this.surface.addEventListener('wheel', e => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      this.setZoom(this.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e);
    }, { passive: false });
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(this.surface);

    this.load();
  }

  get doc() { return this.editor.doc; }

  // ---------------------------------------------------------------- page

  load() {
    this.ready = false;
    // "@key" texts: the project's strings.json (if any), so the designer shows the words, not the keys
    const strings = {};
    const ds = this.editor.app.designStrings?.();
    if (ds) for (const k in ds) strings[k] = ds[k];
    const cfg = JSON.stringify({ schema: this.pageSchema(), design: true, strings }).replace(/</g, '\\u003c');
    const loadedSchema = JSON.stringify(this.doc.schema);
    // Relative paths (PictureBox images) resolve against the form's folder, served at /ws/.
    const base = this.editor.app.formBase(this.editor.entry);
    this.iframe.srcdoc = '<!DOCTYPE html><html data-theme="' + (this.doc.schema.theme || 'system') + '"><head><meta charset="utf-8">' +
      '<base href="' + base + '"><link rel="stylesheet" href="/nf/runtime.css"><style id="nf-states"></style>' +
      '<style>html,body{overflow:hidden}*{cursor:default!important;caret-color:transparent}</style></head>' +
      '<body><div id="nf-root"></div><script>window.__nf=' + cfg + '</script><script src="/nf/runtime.js"></script></body></html>';
    this.iframe.onload = () => {
      this.rt = this.iframe.contentWindow.__nfRuntime;
      this.ready = !!this.rt;
      // A reload (the browser may reload an iframe) starts from the srcdoc's schema: show the current one.
      if (this.ready && JSON.stringify(this.doc.schema) !== loadedSchema) this.rt.render(this.pageSchema(), null);
      this.restoreTabs();
      this.renderTray();
      this.layoutFrame();
      // Web fonts and auto sizes settle after the first frame.
      requestAnimationFrame(() => this.draw());
      this.iframe.contentDocument.fonts?.ready.then(() => { this.remeasureAll(); this.draw(); });
    };
  }

  /** After any document change. During a drag only moved controls are patched in place. */
  refresh(change) {
    if (!this.ready) return;
    if (this.live && change?.kind === 'props') {
      for (const id of change.ids || []) {
        const def = this.doc.get(id);
        if (!def || id === FORM) continue;
        for (const k of ['x', 'y', 'width', 'height']) this.rt.set(id, k, def[k] ?? null);
      }
    } else {
      const theme = this.doc.schema.theme || 'system';
      this.iframe.contentDocument.documentElement.setAttribute('data-theme', theme);
      this.rt.render(this.pageSchema(), null);
      this.restoreTabs();
      this.renderTray();
    }
    this.layoutFrame();
    this.draw();
  }

  // ---------------------------------------------------------------- tabs & component tray

  /** The designer keeps its own shown tab per TabControl (not saved). */
  restoreTabs() {
    for (const [id, i] of this.tabs) { if (this.doc.get(id)) this.rt.showTab(id, i); else this.tabs.delete(id); }
  }

  pagesOf(tabControlId) { return (this.doc.get(tabControlId)?.children || []).filter(c => c.type === 'TabPage'); }

  visiblePage(tabControlId) {
    const pages = this.pagesOf(tabControlId);
    const i = this.tabs.get(tabControlId) ?? this.doc.get(tabControlId)?.selectedIndex ?? 0;
    return pages[Math.min(i, pages.length - 1)]?.id || null;
  }

  showTabPage(pageId) {
    const tc = this.doc.parentOf(pageId);
    if (!tc || tc.type !== 'TabControl') return;
    const i = this.pagesOf(tc.id).findIndex(p => p.id === pageId);
    if (i < 0) return;
    this.tabs.set(tc.id, i);
    if (this.ready) { this.rt.showTab(tc.id, i); this.draw(); }
  }

  /** Shows the tab pages a control is on (selecting it in the outline). */
  revealTabsFor(id) {
    for (let p = this.doc.get(id), child = null; p && p !== this.doc.schema; child = p, p = this.doc.parentOf(p.id))
      if (p.type === 'TabPage') this.showTabPage(p.id);
  }

  /** Components without a control on screen (Timer) sit in a tray under the form, as in WinForms. */
  renderTray() {
    this.tray.textContent = '';
    const comps = this.doc.all().filter(e => kind(this.editor.app.catalog, e.def.type)?.visual === false);
    this.hasTray = comps.length > 0;
    for (const { def } of comps) {
      const chip = el('div.chip' + (this.editor.selection.includes(def.id) ? '.sel' : ''), { dataset: { component: def.id } }, icon(def.type, 'i'), el('span', def.id));
      this.tray.append(chip);
    }
  }

  remeasureAll() {
    if (!this.ready) return;
    for (const { def } of this.doc.all()) this.rt.remeasure(def.id);
  }

  layoutFrame() {
    const s = this.doc.schema;
    const W = +s.width || 800, H = +s.height || 600;
    this.frame.style.left = PAD + 'px';
    this.frame.style.top = PAD + 'px';
    this.iframe.style.width = W + 'px';
    this.iframe.style.height = H + 'px';
    // "@key" titles: the project's strings.json, like the texts in the page
    const ds = this.editor.app.designStrings?.(), tk = typeof s.title === 'string' && s.title.startsWith('@') && !s.title.startsWith('@@') ? s.title.slice(1) : null;
    this.capEl.querySelector('.tt').textContent = (tk && ds && ds[tk]) || s.title || this.editor.name;
    this.capEl.classList.toggle('hidden', this.cap === 0);
    this.frame.style.width = W + 'px';
    const dark = s.theme === 'dark' || (s.theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    this.frame.classList.toggle('dark', dark);
    this.frame.classList.toggle('light', !dark);
    const tray = this.hasTray ? TRAY_H + 16 : 0;
    this.tray.style.left = PAD + 'px';
    this.tray.style.top = (PAD + this.cap + H + 16) + 'px';
    this.tray.style.width = W + 'px';
    this.tray.classList.toggle('hidden', !this.hasTray);
    this.scene.style.width = (W + PAD * 2) + 'px';
    this.scene.style.height = (H + this.cap + PAD * 2 + tray) + 'px';
    this.scene.style.transform = `scale(${this.zoom})`;
    // Keep the scrollable area in step with the scaled scene.
    this.scene.style.marginRight = ((W + PAD * 2) * (this.zoom - 1)) + 'px';
    this.scene.style.marginBottom = ((H + this.cap + PAD * 2 + tray) * (this.zoom - 1)) + 'px';
    this.zoomLabel.textContent = Math.round(this.zoom * 100) + '%';
  }

  setZoom(z, around) {
    z = Math.min(4, Math.max(0.25, z));
    if (Math.abs(z - 1) < 0.04) z = 1;
    const s = this.surface, r = s.getBoundingClientRect();
    const ax = around ? around.clientX - r.left : r.width / 2, ay = around ? around.clientY - r.top : r.height / 2;
    const sx = (s.scrollLeft + ax) / this.zoom, sy = (s.scrollTop + ay) / this.zoom;
    this.zoom = z;
    this.layoutFrame();
    s.scrollLeft = sx * z - ax;
    s.scrollTop = sy * z - ay;
    this.draw();
  }

  // ---------------------------------------------------------------- geometry (scene space, unscaled)

  /** Origin of the form's client area in the scene. */
  get origin() { return { x: PAD, y: PAD + this.cap }; }

  /** Height of the fake caption: none for "titleBar": "custom" / "none" (the form draws its own). */
  get cap() { const tb = this.doc.schema.titleBar; return tb === 'custom' || tb === 'none' || this.doc.isUserControl ? 0 : CAP_H; }

  /** The schema the page draws: user control instances expanded to their contents. */
  pageSchema() { return this.editor.app.expandForPage ? this.editor.app.expandForPage(this.doc.schema) : this.doc.schema; }

  /** Rectangle of a control in scene space. */
  rect(id) {
    if (id === FORM) {
      const s = this.doc.schema;
      return { x: PAD, y: PAD + this.cap, w: +s.width || 800, h: +s.height || 600 };
    }
    const n = this.ready && this.rt.node(id);
    if (!n || !n.isConnected) return null;
    const b = n.getBoundingClientRect();
    return { x: b.left + PAD, y: b.top + PAD + this.cap, w: b.width, h: b.height };
  }

  /** Where a child's (0,0) is, in scene space (inside the panel's border). */
  contentOrigin(parentId) {
    if (parentId === FORM || parentId == null) return this.origin;
    const n = this.rt.node(parentId);
    const b = n.getBoundingClientRect();
    return { x: b.left + n.clientLeft + PAD, y: b.top + n.clientTop + PAD + this.cap };
  }

  toScene(e) {
    const r = this.scene.getBoundingClientRect();
    return { x: (e.clientX - r.left) / this.zoom, y: (e.clientY - r.top) / this.zoom };
  }

  /** Deepest control under a scene point (null = form client area, undefined = outside the form). */
  hit(p, exclude = null) {
    const f = this.rect(FORM);
    if (!contains(f, p.x, p.y)) return undefined;
    let found = null;
    for (const { def } of this.doc.all()) {
      if (exclude && exclude(def.id)) continue;
      const r = this.rect(def.id);
      if (r && contains(r, p.x, p.y) && this.visibleThrough(def.id, p)) found = def.id;
    }
    return found;
  }

  /** A child outside its panel's box is clipped (overflow) only if the panel says so; keep it simple: it must be inside. */
  visibleThrough(id, p) {
    for (let parent = this.doc.parentOf(id); parent && parent !== this.doc.schema; parent = this.doc.parentOf(parent.id)) {
      const r = this.rect(parent.id);
      if (!r || !contains(r, p.x, p.y)) return false;
    }
    return true;
  }

  /** The container (or the form) a control of `type` dropped at p lands in. */
  containerAt(p, exclude, type = 'Button') {
    let found = FORM;
    for (const { def } of this.doc.all()) {
      if (!def.children && !kind(this.editor.app.catalog, def.type)?.isContainer) continue;
      if (!this.doc.canContain(def, type) || (exclude && exclude(def.id))) continue;
      const r = this.rect(def.id);
      if (r && contains(r, p.x, p.y) && this.visibleThrough(def.id, p)) found = def.id;
    }
    return found;
  }

  // ---------------------------------------------------------------- overlay

  draw() {
    if (!this.ready) return;
    const o = this.overlay;
    o.textContent = '';
    const z = this.zoom, hs = 7 / z, lw = 1 / z;
    const sel = this.editor.selection;

    // Form grips (resize the form like WinForms: right, bottom, corner).
    const f = this.rect(FORM);
    if (!sel.length || sel[0] === FORM) {
      o.append(box('selbox', f, lw));
      for (const [cls, x, y] of [['e', f.x + f.w, f.y + f.h / 2], ['s', f.x + f.w / 2, f.y + f.h], ['se', f.x + f.w, f.y + f.h]])
        o.append(el('div.formgrip.g-' + cls, { dataset: { grip: cls }, style: { left: x - hs / 2 + 'px', top: y - hs / 2 + 'px', width: hs + 'px', height: hs + 'px', borderWidth: lw + 'px' } }));
    }

    if (this.hoverId && !sel.includes(this.hoverId)) {
      const r = this.rect(this.hoverId);
      if (r) o.append(box('hoverbox', r, lw));
    }

    for (const id of sel) {
      if (id === FORM) continue;
      const r = this.rect(id);
      if (!r) continue;
      o.append(box('selbox' + (id === sel[0] ? '.primary' : ''), r, lw));
    }

    for (const chip of this.tray.children) chip.classList.toggle('sel', sel.includes(chip.dataset.component));

    // Handles: single selection only; docked controls only on their free edge; pages and menu items none.
    if (sel.length === 1 && sel[0] !== FORM) {
      const r = this.rect(sel[0]);
      const sdef = this.doc.get(sel[0]);
      const allowed = this.handlesFor(sdef);
      if (r && allowed.length) {
        const pts = { nw: [r.x, r.y], n: [r.x + r.w / 2, r.y], ne: [r.x + r.w, r.y], e: [r.x + r.w, r.y + r.h / 2], se: [r.x + r.w, r.y + r.h], s: [r.x + r.w / 2, r.y + r.h], sw: [r.x, r.y + r.h], w: [r.x, r.y + r.h / 2] };
        for (const h of allowed)
          o.append(el('div.handle.h-' + h, { dataset: { handle: h }, style: { left: pts[h][0] - hs / 2 + 'px', top: pts[h][1] - hs / 2 + 'px', width: hs + 'px', height: hs + 'px', borderWidth: lw + 'px' } }));
      }
    }

    for (const g of this.guides || []) {
      const scene = { w: parseFloat(this.scene.style.width), h: parseFloat(this.scene.style.height) };
      o.append(el('div.guide', { style: g.v != null
        ? { left: g.v + 'px', top: 0, width: lw + 'px', height: scene.h + 'px' }
        : { top: g.h + 'px', left: 0, height: lw + 'px', width: scene.w + 'px' } }));
    }
    if (this.dropTarget && this.dropTarget !== FORM) { const r = this.rect(this.dropTarget); if (r) o.append(box('dropbox', r, lw)); }
    if (this.band) o.append(box('rubber', this.band, lw));
    if (this.tip) o.append(el('div.sizetip', { style: { left: this.tip.x + 'px', top: this.tip.y + 'px', transform: `scale(${1 / z})`, transformOrigin: '0 0' } }, this.tip.text));
  }

  handlesFor(def) {
    if (!def || ['TabPage', 'MenuItem', 'MenuSeparator', 'NavigationItem', 'SplitterPanel'].includes(def.type)) return [];
    if (this.inLayout(def.id)) return ['e', 's', 'se'];   // size only; the panel places it
    const dock = this.ready && this.rt.isDocked(def.id) ? (def.dock || DEFAULT_DOCK[def.type] || null) : null;
    if (def.type === 'MenuStrip') return [];
    return dock ? DOCK_HANDLES[dock] || [] : HANDLES;
  }

  /** Is the control a child of a StackPanel / FlowLayoutPanel / TableLayoutPanel / SettingsCard? */
  inLayout(id) {
    const p = this.doc.parentOf(id);
    return !!(p && p !== this.doc.schema && LAYOUT_TYPES.includes(p.type));
  }

  /** Index in a layout panel where a drop at p goes (before the first sibling past the pointer). */
  layoutIndex(parentId, p, skip) {
    const kids = (this.doc.get(parentId)?.children || []).filter(c => !skip(c.id));
    const horizontal = this.doc.get(parentId).orientation === 'horizontal';
    const flow = this.doc.get(parentId).type !== 'StackPanel';
    for (let i = 0; i < kids.length; i++) {
      const r = this.rect(kids[i].id);
      if (!r) continue;
      if (flow ? (p.y < r.y + r.h && p.x < r.x + r.w / 2) || p.y < r.y : horizontal ? p.x < r.x + r.w / 2 : p.y < r.y + r.h / 2) return i;
    }
    return kids.length;
  }

  /** Controls the pointer can drag around (not docked, not pages or menu items). */
  movable(id) {
    const def = this.doc.get(id);
    if (!def || ['TabPage', 'MenuItem', 'MenuSeparator', 'MenuStrip', 'NavigationItem', 'SplitterPanel'].includes(def.type)) return false;
    return !(this.ready && this.rt.isDocked(id));
  }

  setHover(id) {
    if (this.hoverId === id) return;
    this.hoverId = id;
    if (!this.drag) this.draw();
  }

  onHover(e) {
    if (this.drag || !this.ready) return;
    const id = this.hit(this.toScene(e));
    this.setHover(id || null);
  }

  // ---------------------------------------------------------------- pointer

  onDown(e) {
    if (e.button !== 0 || !this.ready) return;
    this.surface.focus();
    const p = this.toScene(e);
    const handle = e.target.dataset?.handle, grip = e.target.dataset?.grip;
    if (handle) return this.startResize(e, handle, p);
    if (grip) return this.startFormResize(e, grip, p);

    const chip = e.target.closest?.('.chip');
    if (chip) {
      const cid = chip.dataset.component;
      this.editor.select(e.ctrlKey || e.shiftKey ? [cid, ...this.editor.selection.filter(s => s !== cid && s !== FORM)] : [cid]);
      return;
    }

    const id = this.hit(p);
    if (id === undefined) { this.editor.select([]); return; }        // outside the form
    // A tab header shows that page (designer only) and selects it.
    const hitDef = id && this.doc.get(id);
    if (hitDef?.type === 'TabControl') {
      const i = this.rt.tabAt(id, p.x - PAD, p.y - PAD - this.cap);
      if (i >= 0) {
        const page = this.pagesOf(id)[i];
        if (page) { this.showTabPage(page.id); this.editor.select([page.id]); }
        return;
      }
    }
    if (id === null) {                                               // form background
      if (!(e.shiftKey || e.ctrlKey)) this.editor.select([FORM]);
      return this.startBand(e, p, FORM);
    }
    const sel = this.editor.selection.filter(s => s !== FORM);
    if (e.ctrlKey || e.shiftKey) {
      this.editor.select(sel.includes(id) ? sel.filter(s => s !== id) : [id, ...sel]);
      return;
    }
    if (!sel.includes(id)) this.editor.select([id]);
    else if (sel[0] !== id) this.editor.select([id, ...sel.filter(s => s !== id)]);
    this.startMove(e, p);
  }

  capture(e, move, up) {
    const target = this.surface;
    target.setPointerCapture(e.pointerId);
    const onMove = ev => move(ev);
    const finish = (ev, cancel) => {
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onCancel);
      document.removeEventListener('keydown', onKey, true);
      try { target.releasePointerCapture(e.pointerId); } catch { }
      up(ev, cancel);
    };
    const onUp = ev => finish(ev, false);
    const onCancel = ev => finish(ev, true);
    const onKey = ev => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(null, true); } };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onCancel);
    document.addEventListener('keydown', onKey, true);
  }

  snapTargets(parentId, skip) {
    const v = [], h = [];
    const o = this.contentOrigin(parentId);
    const pr = parentId === FORM ? this.rect(FORM) : (() => { const n = this.rt.node(parentId); return { x: o.x, y: o.y, w: n.clientWidth, h: n.clientHeight }; })();
    v.push(pr.x, pr.x + pr.w, pr.x + pr.w / 2);
    h.push(pr.y, pr.y + pr.h, pr.y + pr.h / 2);
    const margin = this.editor.settings.margin ?? 12;
    if (margin) { v.push(pr.x + margin, pr.x + pr.w - margin); h.push(pr.y + margin, pr.y + pr.h - margin); }
    const parent = this.doc.get(parentId);
    for (const c of (parentId === FORM ? this.doc.schema.controls : parent?.children) || []) {
      if (skip(c.id)) continue;
      const r = this.rect(c.id);
      if (!r) continue;
      v.push(r.x, r.x + r.w, r.x + r.w / 2);
      h.push(r.y, r.y + r.h, r.y + r.h / 2);
    }
    return { v, h };
  }

  gridFor(e) { return e?.altKey ? 0 : (this.editor.settings.grid ?? 8); }

  startMove(e, p0) {
    const flowIds = this.editor.selection.filter(s => s !== FORM && this.movable(s) && this.inLayout(s));
    if (flowIds.length) return this.startReorder(e, p0, flowIds);
    const ids = this.editor.selection.filter(s => s !== FORM && this.movable(s));
    // Moving a panel moves its children too: drop selected descendants of selected panels.
    const moving = ids.filter(id => !ids.some(o => o !== id && this.isInside(id, o)));
    if (!moving.length) return;
    const start = new Map(moving.map(id => [id, { x: this.doc.get(id).x || 0, y: this.doc.get(id).y || 0, parent: this.doc.parentOf(id) }]));
    const rects = moving.map(id => this.rect(id)).filter(Boolean);
    const box0 = union(rects);
    const primary = moving[0];
    const parentId = this.parentIdOf(primary);
    const inSel = id => moving.includes(id) || moving.some(m => this.isInside(id, m));
    let started = false;

    this.drag = true;
    this.capture(e, ev => {
      const p = this.toScene(ev);
      let dx = p.x - p0.x, dy = p.y - p0.y;
      if (!started) {
        if (Math.hypot(dx, dy) * this.zoom < 3) return;
        started = true;
        this.doc.begin('move');
        this.live = true;
      }
      const grid = this.gridFor(ev);
      const moved = { x: box0.x + dx, y: box0.y + dy, w: box0.w, h: box0.h };
      const target = this.containerAt(p, inSel, this.doc.get(primary).type);
      this.lastP = p;
      const snapParent = target === parentId ? parentId : target;
      const o = this.contentOrigin(snapParent);
      const s = ev.altKey ? { dx: 0, dy: 0, guides: [] }
        : snap({ ...moved, x: moved.x - o.x, y: moved.y - o.y }, ['l', 'r', 'c', 't', 'b', 'm'],
            shift(this.snapTargets(snapParent, inSel), -o.x, -o.y), 5 / this.zoom, grid);
      dx += s.dx; dy += s.dy;
      this.guides = s.guides.map(g => (g.v != null ? { v: g.v + o.x } : { h: g.h + o.y }));
      this.dropTarget = target !== parentId ? target : null;
      const patches = {};
      for (const [id, st] of start) patches[id] = { x: st.x + dx, y: st.y + dy };
      this.doc.setMany(patches, 'move');
      const b = union(moving.map(id => this.rect(id)).filter(Boolean));
      this.tip = b && { x: b.x, y: b.y + b.h + 6 / this.zoom, text: `${Math.round(start.get(primary).x + dx)}, ${Math.round(start.get(primary).y + dy)}` };
      this.draw();
    }, (ev, cancel) => {
      this.drag = false;
      this.live = false;
      this.guides = null; this.tip = null;
      const target = this.dropTarget;
      this.dropTarget = null;
      if (!started) { this.draw(); return; }
      if (cancel) { this.doc.rollback(); return; }
      // A refused drop must still close the step (an open transaction swallows every later undo step).
      try { if (target) this.reparent(moving, target); }
      catch (err) { console.warn(err); }
      finally { this.doc.commit(); }
    });
  }

  /** Dragging inside a layout panel: shows the target, reorders (or moves to another container) on drop. */
  startReorder(e, p0, ids) {
    const inSel = id => ids.includes(id) || ids.some(m => this.isInside(id, m));
    const type = this.doc.get(ids[0]).type;
    // A card dragged over the next card reorders the stack; it does not go inside that card.
    const from = this.doc.parentOf(ids[0]);
    const skip = id => inSel(id) || (this.doc.parentOf(id) === from && this.doc.get(id)?.type === type);
    let started = false, target = null;
    this.drag = true;
    this.capture(e, ev => {
      const p = this.toScene(ev);
      if (!started && Math.hypot(p.x - p0.x, p.y - p0.y) * this.zoom < 4) return;
      started = true;
      target = this.containerAt(p, skip, type);
      this.dropTarget = target;
      this.tip = { x: p.x + 12 / this.zoom, y: p.y + 12 / this.zoom, text: target === FORM ? 'Form' : target };
      this.lastP = p;
      this.draw();
    }, (ev, cancel) => {
      this.drag = false;
      this.dropTarget = null; this.tip = null;
      if (!started || cancel || target == null) { this.draw(); return; }
      const t = target === FORM ? this.doc.schema : this.doc.get(target);
      this.doc.begin('reparent');
      try {
        if (target !== FORM && LAYOUT_TYPES.includes(t.type)) {
          let index = this.layoutIndex(target, this.lastP, inSel);
          for (const id of ids) {
            this.doc.move(id, target, index++);
            this.doc.setProps(id, { x: undefined, y: undefined, anchor: undefined }, 'move');
          }
        } else this.reparent(ids, target);
      } catch (err) { console.warn(err); }
      finally { this.doc.commit(); }
    });
  }

  /** Moves controls into another container, keeping where they are on screen. */
  reparent(ids, target) {
    const t = target === FORM ? null : this.doc.get(target);
    if (t && LAYOUT_TYPES.includes(t.type)) {
      // Into a layout panel: it places them; keep their order at the drop point.
      let index = this.lastP ? this.layoutIndex(target, this.lastP, id => ids.includes(id)) : -1;
      for (const id of ids) {
        this.doc.move(id, target, index < 0 ? -1 : index++);
        this.doc.setProps(id, { x: undefined, y: undefined, anchor: undefined }, 'move');
      }
      return;
    }
    const to = this.contentOrigin(target);
    const pos = ids.map(id => ({ id, r: this.rect(id) }));
    for (const { id, r } of pos) {
      if (!r) continue;
      this.doc.move(id, target);
      this.doc.setProps(id, { x: Math.round(r.x - to.x), y: Math.round(r.y - to.y) }, 'move');
    }
  }

  isInside(id, ancestorId) {
    for (let p = this.doc.parentOf(id); p && p !== this.doc.schema; p = this.doc.parentOf(p.id))
      if (p.id === ancestorId) return true;
    return false;
  }

  parentIdOf(id) {
    const p = this.doc.parentOf(id);
    return !p || p === this.doc.schema ? FORM : p.id;
  }

  startResize(e, handle, p0) {
    const id = this.editor.selection[0];
    const def = this.doc.get(id);
    const r0 = this.rect(id);
    const parentId = this.parentIdOf(id);
    const o = this.contentOrigin(parentId);
    const start = { x: def.x || 0, y: def.y || 0, w: r0.w, h: r0.h };
    if (this.rt.isDocked(id)) { start.x = 0; start.y = 0; }
    const edges = [...handle].map(c => ({ n: 't', s: 'b', e: 'r', w: 'l' })[c]);
    const before = def.children?.length ? structuredClone(def) : null;
    this.drag = true;
    this.doc.begin('resize');
    this.live = true;
    this.capture(e, ev => {
      const p = this.toScene(ev);
      let nr = resizeRect(start, handle, p.x - p0.x, p.y - p0.y);
      if (!ev.altKey) {
        const s = snap(nr, edges, shift(this.snapTargets(parentId, x => x === id), -o.x, -o.y), 5 / this.zoom, this.gridFor(ev));
        nr = resizeRect(start, handle, p.x - p0.x + s.dx, p.y - p0.y + s.dy);
        this.guides = s.guides.map(g => (g.v != null ? { v: g.v + o.x } : { h: g.h + o.y }));
      } else this.guides = null;
      const docked = this.rt.isDocked(id);
      const patch = docked ? {} : { x: nr.x, y: nr.y };
      if (handle.includes('e') || handle.includes('w')) patch.width = nr.w;
      if (handle.includes('n') || handle.includes('s')) patch.height = nr.h;
      const patches = { [id]: patch };
      // A panel's anchored children follow, as they will at run time.
      if (before) childPatches(before, (patch.width ?? start.w) - start.w, (patch.height ?? start.h) - start.h, patches);
      this.doc.setMany(patches, 'resize');
      this.tip = { x: o.x + nr.x, y: o.y + nr.y + nr.h + 6 / this.zoom, text: `${Math.round(nr.w)} × ${Math.round(nr.h)}` };
      this.draw();
    }, (ev, cancel) => {
      this.drag = false;
      this.live = false;
      this.guides = null; this.tip = null;
      if (cancel) this.doc.rollback(); else this.doc.commit();
      this.remeasureAll();
      this.draw();
    });
  }

  startFormResize(e, grip, p0) {
    const s = this.doc.schema;
    const w0 = +s.width || 800, h0 = +s.height || 600;
    const kids = structuredClone(s.controls);
    this.drag = true;
    this.doc.begin('resizeForm');
    this.capture(e, ev => {
      const p = this.toScene(ev);
      const g = this.gridFor(ev) || 1;
      const w = grip !== 's' ? Math.max(120, Math.round((w0 + p.x - p0.x) / g) * g) : w0;
      const h = grip !== 'e' ? Math.max(80, Math.round((h0 + p.y - p0.y) / g) * g) : h0;
      // Restore the children first, then apply anchors for the total change.
      s.controls = structuredClone(kids);
      this.doc.setMany(anchorPatches(s.controls, w - w0, h - h0), 'resizeForm');
      this.doc.setProps(FORM, { width: w, height: h }, 'resizeForm');
      const f = this.rect(FORM);
      this.tip = { x: f.x + f.w + 8 / this.zoom, y: f.y + f.h + 8 / this.zoom, text: `${w} × ${h}` };
      this.draw();
    }, (ev, cancel) => {
      this.drag = false;
      this.tip = null;
      if (cancel) this.doc.rollback(); else this.doc.commit();
      this.draw();
    });
  }

  startBand(e, p0, containerId) {
    this.drag = true;
    const before = this.editor.selection.filter(s => s !== FORM);
    const additive = e.shiftKey || e.ctrlKey;
    let moved = false;
    this.capture(e, ev => {
      const p = this.toScene(ev);
      if (!moved && Math.hypot(p.x - p0.x, p.y - p0.y) * this.zoom < 3) return;
      moved = true;
      this.band = { x: Math.min(p.x, p0.x), y: Math.min(p.y, p0.y), w: Math.abs(p.x - p0.x), h: Math.abs(p.y - p0.y) };
      const kids = (containerId === FORM ? this.doc.schema.controls : this.doc.get(containerId)?.children) || [];
      const hits = kids.map(c => c.id).filter(id => { const r = this.rect(id); return r && intersects(r, this.band); });
      this.editor.select(additive ? [...new Set([...before, ...hits])] : hits.length ? hits : [FORM], true);
      this.draw();
    }, () => {
      this.drag = false;
      this.band = null;
      this.draw();
    });
  }

  onDouble(e) {
    const chip = e.target.closest?.('.chip');
    if (chip) { this.editor.bindDefault(chip.dataset.component); return; }
    const id = this.hit(this.toScene(e));
    if (id === undefined) return;
    this.editor.bindDefault(id ?? FORM);
  }

  onContext(e) {
    e.preventDefault();
    const id = this.hit(this.toScene(e));
    if (id === undefined) return;
    const target = id ?? FORM;
    if (!this.editor.selection.includes(target)) this.editor.select([target]);
    this.editor.contextMenu({ x: e.clientX, y: e.clientY });
  }

  /** Toolbox drop: adds a control of `type` at a client point. */
  dropNew(type, clientX, clientY) {
    const p = this.toScene({ clientX, clientY });
    if (!contains(this.rect(FORM), p.x, p.y)) return false;
    const parent = this.containerAt(p, null, type);
    const o = this.contentOrigin(parent);
    const g = this.editor.settings.grid ?? 8;
    const at = v => (g ? Math.round(v / g) * g : Math.round(v));
    this.editor.addControl(type, parent, at(p.x - o.x), at(p.y - o.y));
    return true;
  }

  /** Scene point under the client point, for the toolbox's drop highlight. */
  previewDrop(type, clientX, clientY) {
    const p = this.toScene({ clientX, clientY });
    const inside = this.ready && contains(this.rect(FORM), p.x, p.y);
    const target = inside ? this.containerAt(p, null, type) : null;
    if (target !== this.dropTarget) { this.dropTarget = target; this.draw(); }
    return inside;
  }

  endPreview() { this.dropTarget = null; this.draw(); }

  /** Scrolls so a control is visible. */
  reveal(id) {
    const r = this.rect(id);
    if (!r) return;
    const s = this.surface, z = this.zoom;
    if (r.x * z < s.scrollLeft || (r.x + r.w) * z > s.scrollLeft + s.clientWidth) s.scrollLeft = r.x * z - 40;
    if (r.y * z < s.scrollTop || (r.y + r.h) * z > s.scrollTop + s.clientHeight) s.scrollTop = r.y * z - 40;
  }

  dispose() { this.ro.disconnect(); }
}

function box(cls, r, lw) {
  return el('div.' + cls.replace(/ /g, '.'), { style: { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px', borderWidth: lw + 'px' } });
}

function shift(targets, dx, dy) {
  return { v: targets.v.map(v => v + dx), h: targets.h.map(h => h + dy) };
}

function svgBox() {
  const s = icon('control');
  s.innerHTML = '<rect x="3" y="3" width="10" height="10" rx="1"/>';
  return s;
}

export { t };
