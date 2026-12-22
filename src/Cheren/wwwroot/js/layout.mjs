// Pure layout math for the designer (tested with node): anchors, snapping, rectangles.

export function anchors(def) {
  const a = String(def.anchor || 'top,left').toLowerCase().split(/[\s,|]+/);
  return { L: a.includes('left'), R: a.includes('right'), T: a.includes('top'), B: a.includes('bottom') };
}

export function anchorString({ L, R, T, B }) {
  return [T && 'top', B && 'bottom', L && 'left', R && 'right'].filter(Boolean).join(',');
}

/**
 * The container grew by dw x dh in the designer: move/stretch anchored children the way the
 * running form would (and WinForms' designer does). Returns { id: patch } for every changed control,
 * recursing into panels whose size changed.
 */
export function anchorPatches(children, dw, dh, out = {}) {
  for (const c of children || []) {
    const { L, R, T, B } = anchors(c);
    const p = {};
    let cw = 0, ch = 0;
    if (dw) {
      if (L && R && c.width != null) { p.width = Math.max(1, c.width + dw); cw = p.width - c.width; }
      else if (R && !L) p.x = (c.x || 0) + dw;
      else if (!L && !R) p.x = (c.x || 0) + dw / 2;
    }
    if (dh) {
      if (T && B && c.height != null) { p.height = Math.max(1, c.height + dh); ch = p.height - c.height; }
      else if (B && !T) p.y = (c.y || 0) + dh;
      else if (!T && !B) p.y = (c.y || 0) + dh / 2;
    }
    for (const k in p) p[k] = Math.round(p[k]);
    if (Object.keys(p).length) out[c.id] = p;
    if (cw || ch) childPatches(c, cw, ch, out);
  }
  return out;
}

/** Containers whose children sit at x/y inside them (anchored to their size). */
const NESTING = new Set(['Panel', 'GroupBox', 'Expander', 'Flyout', 'TabPage', 'SplitterPanel']);

/**
 * A container grew by dw/dh: its anchored children follow (and theirs). Panel only, before: a GroupBox's
 * or a TabControl's right-anchored buttons stayed put in the designer but moved at run time.
 */
export function childPatches(def, dw, dh, out = {}) {
  if (NESTING.has(def.type)) anchorPatches(def.children, dw, dh, out);
  else if (def.type === 'TabControl') for (const page of def.children || []) anchorPatches(page.children, dw, dh, out);
  return out;
}

export function union(rects) {
  if (!rects.length) return null;
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (const x of rects) { l = Math.min(l, x.x); t = Math.min(t, x.y); r = Math.max(r, x.x + x.w); b = Math.max(b, x.y + x.h); }
  return { x: l, y: t, w: r - l, h: b - t };
}

export function intersects(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function contains(r, x, y) {
  return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
}

/**
 * Snaps a moving box to target lines. edges: which of the box's edges move ('l','r','t','b';
 * a move uses all four plus centres). targets: { v: [x...], h: [y...] } in the same space.
 * Returns { dx, dy, guides: [{ v: x } | { h: y }] }. Grid snapping applies when nothing else does.
 */
export function snap(box, edges, targets, threshold, grid = 0) {
  const vx = [], hy = [];
  if (edges.includes('l')) vx.push(box.x);
  if (edges.includes('r')) vx.push(box.x + box.w);
  if (edges.includes('c')) vx.push(box.x + box.w / 2);
  if (edges.includes('t')) hy.push(box.y);
  if (edges.includes('b')) hy.push(box.y + box.h);
  if (edges.includes('m')) hy.push(box.y + box.h / 2);

  const best = (points, lines) => {
    let d = null, at = null;
    for (const p of points) for (const l of lines) {
      const delta = l - p;
      if (Math.abs(delta) <= threshold && (d === null || Math.abs(delta) < Math.abs(d))) { d = delta; at = l; }
    }
    return { d, at };
  };
  const bx = best(vx, targets.v || []), by = best(hy, targets.h || []);
  let dx = bx.d ?? 0, dy = by.d ?? 0;
  const guides = [];
  if (bx.d !== null) guides.push({ v: bx.at });
  if (by.d !== null) guides.push({ h: by.at });
  if (grid > 0) {
    if (bx.d === null && vx.length) dx = Math.round(vx[0] / grid) * grid - vx[0];
    if (by.d === null && hy.length) dy = Math.round(hy[0] / grid) * grid - hy[0];
  }
  return { dx, dy, guides };
}

/** Resizes a rect by dragging handle h ('n','se'...) by (dx, dy), keeping a minimum size. */
export function resizeRect(r, h, dx, dy, min = 4) {
  let { x, y, w, h: ht } = r;
  if (h.includes('e')) w = Math.max(min, w + dx);
  if (h.includes('s')) ht = Math.max(min, ht + dy);
  if (h.includes('w')) { const nw = Math.max(min, w - dx); x += w - nw; w = nw; }
  if (h.includes('n')) { const nh = Math.max(min, ht - dy); y += ht - nh; ht = nh; }
  return { x, y, w, h: ht };
}
