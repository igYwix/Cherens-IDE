import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setLanguage, t, keys, errorText, format } from '../../src/Cheren/wwwroot/js/i18n.mjs';

const dir = new URL('../../src/Cheren/wwwroot/i18n/', import.meta.url);
const load = code => JSON.parse(fs.readFileSync(new URL(code + '.json', dir), 'utf8'));

test('tr and en have exactly the same keys', () => {
  const tr = new Set(keys(load('tr'))), en = new Set(keys(load('en')));
  assert.deepEqual([...tr].filter(k => !en.has(k)), [], 'only in tr.json');
  assert.deepEqual([...en].filter(k => !tr.has(k)), [], 'only in en.json');
});

test('placeholders match between languages', () => {
  const tr = load('tr'), en = load('en');
  const ph = (o, k) => (k.split('.').reduce((v, p) => v[p], o).match(/\{\d+\}/g) || []).sort().join();
  for (const k of keys(en)) assert.equal(ph(tr, k), ph(en, k), k);
});

test('lookup, arguments, fallback, errors', async () => {
  await setLanguage('tr', async c => load(c));
  assert.equal(t('menu.file'), 'Dosya');
  assert.equal(t('nope.missing'), 'nope.missing');
  assert.equal(format('{0} / {1}', ['a', 'b']), 'a / b');
  assert.match(errorText({ code: 'errors.notFound', args: ['x.json'] }), /x\.json/);
  assert.equal(errorText({ code: 'errors.unknownCode', msg: 'raw' }), 'raw');
  await setLanguage('en', async c => load(c));
  assert.equal(t('menu.file'), 'File');
  await setLanguage('de', async c => load(c));
  assert.equal(t('menu.file'), 'File');
});
