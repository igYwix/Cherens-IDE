import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rowsFor, styleWith } from '../../src/Cheren/wwwroot/js/props.mjs';

const catalog = {
  formProperties: [],
  commonProperties: ['x', 'y', 'width', 'height', 'anchor', 'dock', 'column', 'row', 'columnSpan', 'rowSpan', 'text', 'enabled'],
  controls: [
    { name: 'Button', properties: ['variant'] },
    { name: 'NavigationItem', properties: ['icon', 'badge'] },
    { name: 'Timer', visual: false, properties: ['interval'] },
  ],
};
const names = (...a) => rowsFor(catalog, ...a).flatMap(g => g.rows.map(r => r.name));

test('free placement keeps position rows, hides grid cells', () => {
  const n = names('Button', 'Panel', {});
  assert.ok(n.includes('x') && n.includes('anchor') && n.includes('dock'));
  assert.ok(!n.includes('column'));
});

test('layout panels place children: no x/y/anchor/dock', () => {
  const n = names('Button', 'StackPanel', {});
  assert.ok(!n.includes('x') && !n.includes('y') && !n.includes('anchor') && !n.includes('dock'));
  assert.ok(n.includes('width') && n.includes('text'));
});

test('grid cells only in a TableLayoutPanel, or when already set', () => {
  assert.ok(names('Button', 'TableLayoutPanel', {}).includes('rowSpan'));
  assert.ok(names('Button', 'Panel', { row: 1 }).includes('row'));
});

test('nav items and components have no layout rows', () => {
  const n = names('NavigationItem', 'NavigationView', {});
  assert.deepEqual(n.filter(x => ['x', 'width', 'anchor', 'dock'].includes(x)), []);
  assert.ok(n.includes('icon'));
  assert.deepEqual(names('Timer', 'Form', {}).sort(), ['enabled', 'interval']);
});

test('appearance rows: listed once, a control\'s opacity is appearance, Button text centred', () => {
  const cat = { ...catalog, commonProperties: [...catalog.commonProperties, 'foreColor', 'backColor', 'font', 'textAlign', 'opacity'],
    controls: [...catalog.controls, { name: 'Label', properties: ['textAlign'] }] };
  const rows = rowsFor(cat, 'Label', 'Form', {}).flatMap(g => g.rows);
  assert.equal(rows.filter(r => r.name === 'textAlign').length, 1);
  assert.equal(rows.find(r => r.name === 'opacity').group, 'appearance');
  assert.equal(rows.find(r => r.name === 'font').type, 'font');
  assert.equal(rows.find(r => r.name === 'foreColor').type, 'color');
  assert.equal(rowsFor(cat, 'Button', 'Form', {}).flatMap(g => g.rows).find(r => r.name === 'textAlign').def, 'center');
  const form = rowsFor({ ...cat, formProperties: ['opacity', 'title'] }, 'Form').flatMap(g => g.rows);
  assert.equal(form.find(r => r.name === 'opacity').group, 'window');
});

test('style rows edit the current style, not the one drawn (second edit kept the first)', () => {
  // Drawn: { color: 'red', fontSize: 14 }. The color row was changed to blue, then the fontSize row:
  const afterFirst = styleWith({ color: 'red', fontSize: 14 }, 'color', 'color', 'blue');
  const afterSecond = styleWith(afterFirst, 'fontSize', 'fontSize', 18);
  assert.deepEqual(afterSecond, { color: 'blue', fontSize: 18 });
  // rename keeps the order; emptied key removes; renaming onto another key replaces it
  assert.deepEqual(Object.keys(styleWith({ a: 1, b: 2, c: 3 }, 'b', 'x', 2)), ['a', 'x', 'c']);
  assert.deepEqual(styleWith({ a: 1, b: 2 }, 'a', '', 1), { b: 2 });
  assert.deepEqual(styleWith({ a: 1, b: 2 }, 'a', 'b', 5), { b: 5 });
});
