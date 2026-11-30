import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const html = fs.readFileSync(path.join(root, 'public/projects/parametric-calculator.html'), 'utf8');
const inlineScripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
assert.ok(inlineScripts.length, 'calculator inline script is missing');
const calculatorScript = inlineScripts.at(-1)[1];

function createCalculator({ initialHistory = null, failGet = false, failSet = false, failRemove = false } = {}) {
  const ids = ['A', 'G', 'B', 'alpha', 'beta', 'K', 'resultValue', 'resultBox', 'historyList', 'calcBtn', 'clearBtn'];
  const elements = new Map(ids.map((id) => [id, {
    id,
    value: '',
    textContent: '',
    innerHTML: '',
    listeners: {},
    classList: {
      values: new Set(),
      add(value) { this.values.add(value); },
      remove(value) { this.values.delete(value); },
      contains(value) { return this.values.has(value); },
    },
    addEventListener(type, callback) { this.listeners[type] = callback; },
  }]));
  const store = new Map(initialHistory === null ? [] : [['calc_history_pro', initialHistory]]);
  const localStorage = {
    getItem(key) { if (failGet) throw new Error('storage blocked'); return store.get(key) ?? null; },
    setItem(key, value) { if (failSet) throw new Error('storage full'); store.set(key, value); },
    removeItem(key) { if (failRemove) throw new Error('storage blocked'); store.delete(key); },
  };
  const document = { getElementById(id) { return elements.get(id) ?? null; } };
  vm.runInNewContext(calculatorScript, { document, localStorage, Date, confirm: () => true });
  return { elements, store };
}

test('calculator evaluates the formula and writes a local history entry', () => {
  const { elements, store } = createCalculator();
  elements.get('A').value = '2';
  elements.get('G').value = '3';
  elements.get('B').value = '4';
  elements.get('alpha').value = '5';
  elements.get('beta').value = '6';
  elements.get('K').value = '2';
  elements.get('calcBtn').listeners.click();

  assert.equal(elements.get('resultValue').textContent, '65');
  assert.match(store.get('calc_history_pro'), /"C":"65"/);
  assert.match(elements.get('historyList').innerHTML, /C = 65/);
});

test('numeric overflow is displayed as an error without throwing', () => {
  const { elements } = createCalculator();
  elements.get('A').value = '1e309';
  elements.get('alpha').value = '2';
  elements.get('K').value = '1';
  assert.doesNotThrow(() => elements.get('calcBtn').listeners.click());
  assert.equal(elements.get('resultValue').textContent, '错误');
});

test('malformed history is ignored and hostile stored text is escaped', () => {
  const malformed = createCalculator({ initialHistory: '{not json' });
  assert.match(malformed.elements.get('historyList').innerHTML, /暂无计算记录/);

  const hostile = createCalculator({
    initialHistory: JSON.stringify([{ C: '<img src=x onerror=1>', time: '<script>bad()</script>' }]),
  });
  const rendered = hostile.elements.get('historyList').innerHTML;
  assert.match(rendered, /&lt;img/);
  assert.match(rendered, /&lt;script&gt;/);
  assert.doesNotMatch(rendered, /<img|<script>/);
});

test('storage read/write failures do not break visible calculation output', () => {
  const readFailure = createCalculator({ failGet: true });
  assert.doesNotThrow(() => readFailure.elements.get('calcBtn').listeners.click());
  assert.equal(readFailure.elements.get('resultValue').textContent, '0');

  const writeFailure = createCalculator({ failSet: true });
  writeFailure.elements.get('A').value = '7';
  writeFailure.elements.get('alpha').value = '1';
  writeFailure.elements.get('K').value = '1';
  assert.doesNotThrow(() => writeFailure.elements.get('calcBtn').listeners.click());
  assert.equal(writeFailure.elements.get('resultValue').textContent, '7');
});

test('storage removal failure does not break the clear-history flow', () => {
  const { elements } = createCalculator({
    initialHistory: JSON.stringify([{ C: '9', time: 'test' }]),
    failRemove: true,
  });
  assert.doesNotThrow(() => elements.get('clearBtn').listeners.click());
  assert.match(elements.get('historyList').innerHTML, /C = 9/);
});
