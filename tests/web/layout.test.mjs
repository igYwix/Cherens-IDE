import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anchorPatches, snap, resizeRect, anchors, anchorString } from '../../src/Cheren/wwwroot/js/layout.mjs';

test('form grows: anchored controls follow (WinForms behaviour)', () => {
  const kids = [
    { id: 'tl', x: 10, y: 10 },
    { id: 'br', x: 300, y: 200, width: 80, height: 30, anchor: 'bottom,right' },
    { id: 'stretch', x: 10, y: 50, width: 200, anchor: 'top,left,right' },
    { id: 'center', x: 100, y: 100, width: 50, anchor: 'none' },
    { id: 'pnl', type: 'Panel', x: 0, y: 0, width: 400, height: 300, anchor: 'top,bottom,left,right', children: [
      { id: 'inner', x: 350, y: 10, width: 40, anchor: 'top,right' },
    ] },
  ];
  const p = anchorPatches(kids, 100, 40);
  assert.equal(p.tl, undefined);
  assert.deepEqual(p.br, { x: 400, y: 240 });
  assert.deepEqual(p.stretch, { width: 300 });
  assert.deepEqual(p.center, { x: 150, y: 120 });
  assert.deepEqual(p.pnl, { width: 500, height: 340 });
  assert.deepEqual(p.inner, { x: 450 });
});

test('snap: nearest guide wins, grid otherwise', () => {
  const box = { x: 103, y: 47, w: 50, h: 20 };
  const s = snap(box, ['l', 'r', 't', 'b'], { v: [100, 300], h: [] }, 5, 8);
  assert.equal(s.dx, -3);
  assert.equal(s.dy, 1);            // grid: 47 -> 48
  assert.deepEqual(s.guides, [{ v: 100 }]);
  assert.deepEqual(snap(box, ['l'], { v: [200] }, 5, 0), { dx: 0, dy: 0, guides: [] });
});

test('resize from each handle keeps the opposite edge', () => {
  const r = { x: 10, y: 10, w: 100, h: 50 };
  assert.deepEqual(resizeRect(r, 'se', 20, 10), { x: 10, y: 10, w: 120, h: 60 });
  assert.deepEqual(resizeRect(r, 'nw', 20, 10), { x: 30, y: 20, w: 80, h: 40 });
  assert.deepEqual(resizeRect(r, 'w', 200, 0, 4), { x: 106, y: 10, w: 4, h: 50 });
});

test('anchor strings round-trip', () => {
  assert.deepEqual(anchors({}), { L: true, R: false, T: true, B: false });
  assert.equal(anchorString(anchors({ anchor: 'right, bottom' })), 'bottom,right');
});

test('anchored children of every nesting container follow it (not only Panel)', async () => {
  const { childPatches, anchorPatches } = await import('../../src/Cheren/wwwroot/js/layout.mjs');
  const kids = [{ id: 'ok', x: 100, y: 10, width: 60, anchor: 'top,right' }];
  assert.deepEqual(childPatches({ type: 'GroupBox', children: kids }, 20, 0), { ok: { x: 120 } });
  assert.deepEqual(childPatches({ type: 'TabControl', children: [{ type: 'TabPage', children: kids }] }, 20, 0), { ok: { x: 120 } });
  assert.deepEqual(childPatches({ type: 'StackPanel', children: kids }, 20, 0), {});   // flow: placed by the panel
  // through the form: a left+right anchored GroupBox grows and takes its child along
  const form = [{ id: 'g', type: 'GroupBox', x: 0, y: 0, width: 200, height: 100, anchor: 'top,left,right', children: kids }];
  assert.deepEqual(anchorPatches(form, 30, 0), { g: { width: 230 }, ok: { x: 130 } });
});
