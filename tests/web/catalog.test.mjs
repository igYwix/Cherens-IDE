import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expandUserControls, withUserControls, toolboxGroups } from '../../src/Cheren/wwwroot/js/catalog.mjs';

const card = { userControl: 'App.Card', width: 300, height: 80, controls: [{ id: 'lbl', type: 'Label', contextMenu: 'ctx' }, { id: 'ctx', type: 'ContextMenu' }] };
const team = { userControl: 'App.Team', width: 320, controls: [{ id: 'lead', type: 'Card' }] };
const schemas = new Map([['App.Card', card], ['App.Team', team]]);
const names = { Card: 'App.Card', 'App.Card': 'App.Card', Team: 'App.Team', 'App.Team': 'App.Team' };

test('instances become UserControl boxes with prefixed ids', () => {
  const form = { form: 'App.F', controls: [{ id: 'c1', type: 'Card', width: 400 }, { id: 't', type: 'Team' }] };
  const out = expandUserControls(form, schemas, names);
  assert.equal(out.controls[0].type, 'UserControl');
  assert.equal(out.controls[0].width, 400);
  assert.equal(out.controls[0].height, 80);
  assert.deepEqual(out.controls[0].children.map(c => c.id), ['c1.lbl', 'c1.ctx']);
  assert.equal(out.controls[0].children[0].contextMenu, 'c1.ctx');
  assert.equal(out.controls[1].children[0].children[0].id, 't.lead.lbl');
  assert.equal(form.controls[0].type, 'Card');   // the document is not changed
});

test('self-nesting stops', () => {
  const loop = { userControl: 'App.Loop', controls: [{ id: 'x', type: 'Loop' }] };
  const out = expandUserControls({ controls: [{ id: 'a', type: 'Loop' }] }, new Map([['App.Loop', loop]]), { Loop: 'App.Loop' });
  assert.ok(out.controls[0].children);
});

test('user controls join the catalog and the toolbox (not the one being designed)', () => {
  const cat = { controls: [{ name: 'Button' }], userControl: { isContainer: false, events: ['Click'], properties: [] } };
  withUserControls(cat, [{ name: 'Card', fullName: 'App.Card' }, { name: 'Team', fullName: 'App.Team' }]);
  assert.equal(cat.controls.length, 3);
  const g = toolboxGroups(cat, 'App.Team');
  assert.deepEqual(g.find(x => x.group === 'project').types, ['Card']);
  withUserControls(cat, [{ name: 'Card', fullName: 'App.Card' }]);
  assert.equal(cat.controls.length, 2);   // refreshed, not duplicated
});

test('user control instance: style merged over the control\'s own, appearance inherited (as the runtime)', () => {
  const uc = { userControl: 'App.Card', width: 200, style: { padding: 8, color: 'red' }, backColor: '#111', font: { size: 12 }, controls: [] };
  const out = expandUserControls({ controls: [{ id: 'c1', type: 'Card', style: { color: 'blue' }, backColor: '#222' }] }, new Map([['App.Card', uc]]), { Card: 'App.Card' });
  const d = out.controls[0];
  assert.deepEqual(d.style, { padding: 8, color: 'blue' });
  assert.equal(d.backColor, '#222');
  assert.deepEqual(d.font, { size: 12 });
});
