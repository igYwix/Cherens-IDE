// Controls added in the designer reach the code tab without a save or a build.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const sent = [];
let receive;
// Just enough of a page for the modules to load and for a code tab to open over a stand-in for Monaco.
class Node {
  constructor() { this.dataset = {}; this.style = {}; this.isConnected = true; this.classList = { add() { }, remove() { } }; }
  setAttribute() { } hasAttribute() { return false; } addEventListener() { } remove() { }
  append(...kids) { for (const k of kids) if (k.onload) queueMicrotask(k.onload); }
}
const markers = {};
const model = {
  uri: 'file:///Main.cs', updateOptions() { }, onDidChangeContent() { }, getAlternativeVersionId: () => 1, getVersionId: () => 1,
  getValue: () => 'code', getOffsetAt: () => 0, getLineCount: () => 1, getLineMaxColumn: () => 1, dispose() { },
};
const provider = () => { };
const monaco = {
  MarkerSeverity: {}, Uri: { file: () => model.uri },
  languages: { CompletionItemKind: {}, registerDefinitionProvider: provider, registerCompletionItemProvider: provider, registerSignatureHelpProvider: provider },
  editor: {
    defineTheme() { }, registerEditorOpener() { }, getModel: () => null, createModel: () => model,
    create: () => ({ onDidChangeCursorPosition() { }, layout() { }, focus() { }, dispose() { } }),
    setModelMarkers: (_, owner, list) => { markers[owner] = list; },
  },
};
globalThis.Node = Node;
globalThis.document = Object.assign(new Node(), { createElement: () => new Node(), head: new Node(), body: new Node(), documentElement: new Node(), querySelector: () => null, querySelectorAll: () => [] });
globalThis.window = {
  addEventListener() { }, monaco, require: Object.assign((_, done) => done(), { config() { } }),
  external: { receiveMessage: fn => { receive = fn; }, sendMessage: s => sent.push(JSON.parse(s)) },
};
globalThis.fetch = async () => { throw new Error('no worker here'); };
console.warn = () => { };

const { FormDocument } = await import('../../src/Cheren/wwwroot/js/doc.mjs');
const { FormEditor } = await import('../../src/Cheren/wwwroot/js/editor.mjs');
const { CodeEditor } = await import('../../src/Cheren/wwwroot/js/codeeditor.mjs');

const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));
const reply = (m, r) => receive(JSON.stringify({ id: m.id, ok: true, r }));

const newDoc = () => new FormDocument('{ "form": "App.Main", "controls": [ { "id": "button1", "type": "Button" } ] }');

/** A code tab that has been opened, its first check answered. */
async function codeTab(doc) {
  const tab = new CodeEditor({ editors: new Map([['f', { isCode: false, path: 'Main.pui.json', doc }]]) }, 'Main.cs', 'code');
  sent.length = 0;
  await tab.mount(new Node());
  await tick(20);
  reply(sent.find(m => m.m === 'code.diagnostics'), []);
  await tick();
  sent.length = 0;
  return tab;
}

test('a control added while the form is being written stays unsaved', async () => {
  const doc = newDoc();
  const ed = Object.assign(Object.create(FormEditor.prototype), { doc, entry: { path: 'Main.pui.json', name: 'Main' }, listeners: new Set(), emit() { } });
  doc.setProps('button1', { text: 'a' });
  sent.length = 0;
  const saving = ed.save();
  await tick();
  doc.schema.controls.push({ id: 'button2', type: 'Button' });
  reply(sent.find(m => m.m === 'ws.write'), true);
  assert.equal(await saving, true);
  assert.equal(doc.dirty, true);
});

test('returning to an open code tab checks it again', async () => {
  const doc = newDoc();
  const tab = await codeTab(doc);
  tab.hide();
  doc.schema.controls.push({ id: 'button2', type: 'Button' });
  await tab.mount(new Node());
  await tick(20);
  const checks = sent.filter(m => m.m === 'code.diagnostics');
  assert.equal(checks.length, 1);
  assert.match(checks[0].p.forms['Main.pui.json'], /button2/);
});

test('a late answer of an older check does not replace the newer one', async () => {
  const tab = await codeTab(newDoc());
  const a = tab.runLive(), b = tab.runLive();
  const [older, newer] = sent.filter(m => m.m === 'code.diagnostics');
  reply(newer, []);
  await b;
  reply(older, [{ severity: 'error', code: 'CS0103', message: 'button2', line: 1, column: 1, endLine: 1, endColumn: 2 }]);
  await a;
  assert.equal(tab.issues.length, 0);
  assert.deepEqual(markers.live, []);
});
