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

const storageKey = 'parameter_calculator_pro_v3';

function createCalculator({ initialHistory, failGet, failSet, store = new Map() } = {}) {
  if (initialHistory) store.set('calc_history_pro', initialHistory);
  const element = (tag) => ({
    tag, value: '', validity: {}, children: [], listeners: {}, classList: {
      values: new Set(),
      add(name) { this.values.add(name); },
      remove(name) { this.values.delete(name); },
      contains(name) { return this.values.has(name); },
    },
    set textContent(value) { this.children = [String(value)]; },
    get textContent() { return this.children.map(child => typeof child === 'string' ? child : child.textContent).join(''); },
    set innerHTML(value) { throw Error('Unexpected HTML injection: ' + value); },
    setAttribute(name, value) { this[name] = value; },
    append(...items) { this.children.push(...items); },
    replaceChildren() { this.children = []; },
    addEventListener(type, listener) { this.listeners[type] = listener; },
  });
  const elements = new Map([...html.matchAll(/<(\w+)\b[^>]*\sid="([^"]+)"/g)].map(([, tag, id]) => [id, element(tag)]));
  const get = id => elements.get(id);
  const localStorage = {
    getItem(key) {
      if (failGet) throw Error('storage blocked');
      return store.get(key) ?? null;
    },
    setItem(key, value) {
      if (failSet) throw Error('storage full');
      store.set(key, value);
    },
  };
  const document = { getElementById: get, createElement: element };
  vm.runInNewContext(calculatorScript, { document, localStorage, Date, confirm: () => true });
  function submit(mode, input = {}) {
    get('tab-' + mode).listeners.click();
    for (const [key, value] of Object.entries(input)) get(key).value = value;
    get('form-' + mode).listeners.submit({ preventDefault() {} });
    return get('result-' + mode);
  }
  return { get, store, submit };
}

test('C formula, reference notice and local history survive a reload', () => {
  const { submit, store, get } = createCalculator();
  const result = submit('c', { A: '2', G: '3', B: '4', alpha: '5', beta: '6', K: '2' });
  assert.equal(result.children[0].children[1].textContent, '65.00');
  assert.match(result.textContent, /计算结果仅供参考/);
  assert.equal(JSON.parse(store.get(storageKey)).c[0].value, 'C = 65.00');
  assert.match(get('historyList').textContent, /C = 65\.00/);
  assert.match(createCalculator({ store }).get('historyList').textContent, /C = 65\.00/);
});

test('overflow shows an error and hides stale results', () => {
  const { submit, get } = createCalculator();
  submit('c');
  const result = submit('c', { A: '1e309', alpha: '2', K: '1' });
  assert.match(get('error-c').textContent, /超出支持范围/);
  assert.equal(result.classList.contains('show'), false);
});

test('malformed history is ignored and hostile legacy data stays plain text', () => {
  const malformed = createCalculator({ initialHistory: '{not json' });
  assert.match(malformed.get('historyList').textContent, /暂无计算记录/);
  const hostile = createCalculator({
    initialHistory: JSON.stringify([{ C: '<img src=x onerror=1>', time: '<script>bad()</script>' }]),
  });
  const info = hostile.get('historyList').children[0].children[0];
  assert.deepEqual(info.children[0].children, ['C = <img src=x onerror=1>']);
  assert.deepEqual(info.children[1].children, ['<script>bad()</script>']);
});

test('storage read/write failures do not break visible calculation output', () => {
  const readFailure = createCalculator({ failGet: true });
  assert.equal(readFailure.submit('c').children[0].children[1].textContent, '0.00');
  const writeFailure = createCalculator({ failSet: true });
  const result = writeFailure.submit('c', { A: '7', alpha: '1', K: '1' });
  assert.equal(result.children[0].children[1].textContent, '7.00');
  assert.equal(writeFailure.get('storageNotice').hidden, false);
});

test('failed clear preserves the legacy entry and reports storage failure', () => {
  const { get } = createCalculator({ initialHistory: JSON.stringify([{ C: '9', time: 'test' }]), failSet: true });
  assert.doesNotThrow(() => get('clearBtn').listeners.click());
  assert.match(get('historyList').textContent, /C = 9/);
  assert.equal(get('storageNotice').hidden, false);
});

test('limits, quoted scores, review deductions and per-mode clear', () => {
  const { get, submit, store } = createCalculator({ initialHistory: '[{"C":9,"time":"test"}]' });
  const limits = submit('limit', { limitA: '100', limitG: '10' });
  assert.match(limits.textContent, /最低限价91\.00.*最高限价98\.20.*计算结果仅供参考/);
  submit('limit', { limitA: '8' });
  assert.match(get('error-limit').textContent, /A ≥ G/);
  assert.match(submit('score', { evaluation: '100', bid: '100.1' }).textContent, /最终报价得分77\.00 分.*计算结果仅供参考/);
  assert.match(submit('score', { bid: '99.9' }).textContent, /最终报价得分79\.00 分/);
  assert.match(submit('score', { bid: '100', review: '101' }).textContent, /最终报价得分47\.00 分/);
  get('clearBtn').listeners.click();
  const saved = JSON.parse(store.get(storageKey));
  assert.deepEqual(saved.score, []);
  assert.equal(saved.limit.length, 1);
  assert.equal(saved.c[0].value, 'C = 9');
});
