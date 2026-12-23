// Back/forward, the Problems selection and What's New.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NavHistory } from '../../src/Cheren/wwwroot/js/nav.mjs';
import { pick, problemText } from '../../src/Cheren/wwwroot/js/problems.mjs';
import { parseNotes, inline, unseen, newer } from '../../src/Cheren/wwwroot/js/notes.mjs';

test('back and forward return to the places left; a new jump drops forward', () => {
  const h = new NavHistory(), a = { path: 'C:\\a.cs', line: 3 }, b = { path: 'b.cs', line: 9 }, c = { path: 'Main.pui.json' };
  h.record(a); h.record(b);
  assert.equal(h.go(-1, c), b);
  assert.equal(h.go(-1, b), a);
  assert.equal(h.go(-1, a), null);
  assert.equal(h.go(1, a), b);
  assert.equal(h.go(1, b), c);
  h.go(-1, c); h.record(b);
  assert.equal(h.go(1, a), null);
});

test('back skips closed tabs and the current place', () => {
  const h = new NavHistory();
  h.record({ path: 'a.cs', line: 1 }); h.record({ path: 'closed.cs', line: 1 }); h.record({ path: 'b.cs', line: 2 });
  assert.equal(h.go(-1, { path: 'B.cs', line: 2 }, p => p.path !== 'closed.cs').path, 'a.cs');
});

test('problems: toggle, range, single', () => {
  const keys = ['1', '2', '3', '4'];
  assert.deepEqual([...pick(keys, new Set(['1']), '1', '3', 'toggle')], ['1', '3']);
  assert.deepEqual([...pick(keys, new Set(['1', '3']), '3', '3', 'toggle')], ['1']);
  assert.deepEqual([...pick(keys, new Set(), '4', '2', 'range')], ['2', '3', '4']);
  assert.deepEqual([...pick(keys, new Set(), 'gone', '2', 'range')], ['2']);
  assert.deepEqual([...pick(keys, new Set(['1', '3']), '1', '4', 'one')], ['4']);
  assert.equal(problemText({ file: 'A.cs', line: 2, column: 5, severity: 'error', id: 'CS0103', message: 'x' }), 'A.cs(2,5): error CS0103: x');
});

test("what's new: only versions since the last one, never on a first start", () => {
  const notes = parseNotes('# T\n- no\n## 0.10.0\n### English\n- a\n  b\n### Türkçe\n- ç\n## 0.9.0\n### English\n- c\n## 0.8.0\n### English\n- d', 'tr');
  assert.deepEqual(notes.map(n => n.items), [['ç'], ['c'], ['d']]);
  const v = (...a) => unseen(notes, ...a).map(n => n.version);
  assert.deepEqual(v('0.10.0', '0.8.0', true), ['0.10.0', '0.9.0']);
  assert.deepEqual(v('0.10.0', null, true), ['0.10.0']);
  assert.deepEqual(v('0.10.0', null, false), []);
  assert.deepEqual(v('0.9.0', '0.10.0', true), []);
  assert.equal(newer('0.10.0', '0.9.9'), true);
  assert.deepEqual(inline('a **b** `c`').map(s => s.kind), ['', 'b', '', 'code']);
});

test('updates.md covers the current version in both languages', () => {
  const root = new URL('../../', import.meta.url);
  const version = /<Version>(.+?)</.exec(readFileSync(new URL('Directory.Build.props', root), 'utf8'))[1];
  const text = readFileSync(new URL('updates.md', root), 'utf8');
  const [en, tr] = ['en', 'tr'].map(l => parseNotes(text, l).find(n => n.version === version));
  assert.ok(en && tr);
  assert.equal(en.items.length, tr.items.length);
  assert.notDeepEqual(en.items, tr.items);
});
