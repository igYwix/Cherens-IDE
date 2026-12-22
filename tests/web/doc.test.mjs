// node --test tests/web
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FormDocument, FORM, parseJsonc, serialize, isIdentifier } from '../../src/Cheren/wwwroot/js/doc.mjs';

const SAMPLE = `{
  // login form
  "form": "App.LoginForm", "title": "Login", "width": 400, "height": 300,
  "controls": [
    { "type": "Button", "id": "btnGo", "text": "Go", "events": { "Click": { "handler": "OnGo", "busy": true } } },
    { "id": "pnl", "type": "Panel", "x": 10, "children": [ { "id": "lbl", "type": "Label", "text": "a /* not a comment */ b" } ] }
  ]
}`;

test('jsonc: comments stripped, strings untouched', () => {
  const { value, hadComments } = parseJsonc(SAMPLE);
  assert.equal(hadComments, true);
  assert.equal(value.controls[1].children[0].text, 'a /* not a comment */ b');
});

test('serialize: canonical, one control per line, round-trips', () => {
  const d = new FormDocument(SAMPLE);
  const text = d.serialize();
  assert.equal(text, `{
  "form": "App.LoginForm",
  "title": "Login",
  "width": 400,
  "height": 300,
  "controls": [
    { "id": "btnGo", "type": "Button", "text": "Go", "events": { "Click": { "handler": "OnGo", "busy": true } } },
    { "id": "pnl", "type": "Panel", "x": 10, "children": [
      { "id": "lbl", "type": "Label", "text": "a /* not a comment */ b" }
    ] }
  ]
}
`);
  assert.deepEqual(JSON.parse(text), JSON.parse(serialize(JSON.parse(text))));
  assert.equal(serialize(JSON.parse(text)), text);
});

test('drag = one undo step; rollback restores', () => {
  const d = new FormDocument(SAMPLE);
  d.begin('move');
  for (let i = 1; i <= 20; i++) d.setMany({ btnGo: { x: i * 3.4, y: i } });
  d.commit();
  assert.equal(d.get('btnGo').x, 68);
  assert.equal(d.history.length, 1);
  d.undo();
  assert.equal(d.get('btnGo').x, undefined);
  d.redo();
  assert.equal(d.get('btnGo').y, 20);

  d.begin('move');
  d.setMany({ btnGo: { x: 999 } });
  d.rollback();
  assert.equal(d.get('btnGo').x, 68);
});

test('typing coalesces into one step', () => {
  const d = new FormDocument(SAMPLE);
  for (const t of ['G', 'Go', 'Go!']) d.setProps('btnGo', { text: t }, 'text', 'text:btnGo');
  assert.equal(d.history.length, 1);
  d.undo();
  assert.equal(d.get('btnGo').text, 'Go');
});

test('add makes ids unique (WinForms style), nested too', () => {
  const d = new FormDocument(SAMPLE);
  assert.equal(d.add({ type: 'Button', text: 'x' }), 'button1');
  assert.equal(d.add({ type: 'Button' }), 'button2');
  assert.equal(d.add({ id: 'btnGo', type: 'Button' }), 'button3');
  const p = d.add({ type: 'Panel', children: [{ id: 'lbl', type: 'Label' }] });
  assert.equal(p, 'panel1');
  assert.equal(d.get('panel1').children[0].id, 'label1');
  assert.throws(() => d.add({ type: 'Button' }, 'btnGo'), /cannot contain/);
  d.rules = { canContain: (p, c) => p === 'Form' || (p === 'Panel' && c !== 'Timer') };
  assert.throws(() => d.add({ type: 'Timer' }, 'panel1'), /cannot contain a Timer/);
  assert.equal(d.add({ type: 'Timer' }), 'timer1');
});

test('remove, move, reparent guards', () => {
  const d = new FormDocument(SAMPLE);
  d.move('btnGo', 'pnl', 0);
  assert.equal(d.get('pnl').children[0].id, 'btnGo');
  assert.equal(d.parentOf('btnGo').id, 'pnl');
  assert.throws(() => d.move('pnl', 'pnl'), /inside itself/);
  d.move('lbl', FORM);
  d.move('btnGo', FORM);
  assert.equal(d.get('pnl').children, undefined);
  d.remove(['lbl', 'btnGo']);
  assert.deepEqual(d.all().map(e => e.def.id), ['pnl']);
  d.undo(); d.undo();
  assert.equal(d.get('btnGo').id, 'btnGo');
});

test('rename validates; events keep busy', () => {
  const d = new FormDocument(SAMPLE);
  assert.throws(() => d.rename('btnGo', 'class'));
  assert.throws(() => d.rename('btnGo', 'lbl'));
  assert.throws(() => d.rename('btnGo', '2x'));
  d.rename('btnGo', 'btnStart');
  assert.equal(d.getHandler('btnStart', 'Click'), 'OnGo');
  d.setEvent('btnStart', 'Click', 'OnStartClick');
  assert.deepEqual(d.get('btnStart').events.Click, { handler: 'OnStartClick', busy: true });
  d.setEvent('btnStart', 'Click', null);
  assert.equal(d.get('btnStart').events, undefined);
  d.setEvent(FORM, 'Load', 'OnFormLoad');
  assert.equal(d.schema.events.Load, 'OnFormLoad');
});

test('dirty tracking and change events', () => {
  const d = new FormDocument(SAMPLE);
  const seen = [];
  d.onChange(e => seen.push(e.kind));
  assert.equal(d.dirty, false);
  d.setProps('btnGo', { text: 'Run' });
  assert.equal(d.dirty, true);
  d.markSaved();
  assert.equal(d.dirty, false);
  d.undo();
  assert.equal(d.dirty, true);
  assert.deepEqual(seen, ['props', 'commit', 'saved', 'reset']);
});

test('identifiers follow C# rules', () => {
  for (const ok of ['btnLogin', '_x', 'şifre', 'a1']) assert.ok(isIdentifier(ok), ok);
  for (const bad of ['', '1a', 'a-b', 'int', 'Form', 'a b']) assert.ok(!isIdentifier(bad), bad);
});
