import test from 'node:test';
import assert from 'node:assert/strict';
import { createPaymentApiAdapter } from '../../src/lib/keyguard-payment/api-adapter.mjs';
import {
  PAYMENT_STATES,
  autoPollingRemainingMs,
  canCreatePaymentOrder,
  classifyTestOrderStatus,
  clearDevPaymentSession,
  clearTestOrderAttempt,
  clearTestOrderSession,
  createIdempotencyKey,
  createElapsedSingleFlightPoller,
  createSingleFlightPoller,
  productionPollIntervalMs,
  isActivePaymentState,
  restoreDevPaymentSession,
  restoreTestOrderAttempt,
  restoreTestOrderSession,
  saveDevPaymentSession,
  saveTestOrderAttempt,
  saveTestOrderSession,
  transitionPaymentState,
} from '../../src/lib/keyguard-payment/payment-flow.mjs';
import { createDevMockPaymentAdapter } from '../../src/lib/keyguard-payment/dev-mock-adapter.mjs';
import {
  TEST_MODE_VALUE,
  TEST_ORDER_AMOUNT_FEN,
  TEST_ORDER_SESSION_KEY,
  TEST_PAGE_ORIGINS,
  hasTestEntry,
  isAllowedTestOrigin,
  isExpectedTestMode,
  testErrorMessage,
} from '../../src/lib/keyguard-payment/payment-config.mjs';
import { WebTestApiError, createWebTestPaymentAdapter } from '../../src/lib/keyguard-payment/web-test-adapter.mjs';
import { ProductionPaymentError, PRODUCTION_API_BASE, createProductionPaymentAdapter } from '../../src/lib/keyguard-payment/production-payment-adapter.mjs';
import { clearLegacyCheckoutStorage } from '../../src/lib/keyguard-payment/legacy-checkout-storage.mjs';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as paymentFlow from '../../src/lib/keyguard-payment/payment-flow.mjs';
import * as paymentConfig from '../../src/lib/keyguard-payment/payment-config.mjs';

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem(key) { return data.get(key) ?? null; },
    setItem(key, value) { data.set(key, String(value)); },
    removeItem(key) { data.delete(key); },
    raw(key) { return data.get(key); },
  };
}

function jsonResponse(body, { ok = true, status = 200 } = {}) {
  return { ok, status, text: async () => JSON.stringify(body) };
}

function webTestOrder(overrides = {}) {
  return {
    orderId: 'order-100',
    token: 'query-token-100',
    qrCode: 'data:image/png;base64,AAAA',
    status: 'PENDING',
    signatureVerified: true,
    amountFen: TEST_ORDER_AMOUNT_FEN,
    mode: 'PAYMENT_TEST',
    ...overrides,
  };
}

function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, options = {}) => {
    calls.push({ url, options });
    return handler(url, options);
  };
  fn.calls = calls;
  return fn;
}

test('production adapter stays offline and reports payment unavailable', async () => {
  const adapter = createPaymentApiAdapter();
  assert.deepEqual(await adapter.createOrder(), { status: 'unavailable', reason: 'payment-interface-not-configured' });
  assert.deepEqual(await adapter.getOrderStatus('opaque-context'), { status: 'unavailable', reason: 'payment-interface-not-configured' });
  assert.deepEqual(await adapter.deliverLicense('opaque-context'), { status: 'unavailable', reason: 'payment-interface-not-configured' });
});

test('production adapter reads only a valid server checkout mode for page price display', async () => {
  const fetchFn = fakeFetch(async () => jsonResponse({ environment: 'production', salesMode: 'ACCEPTANCE', checkoutOpen: true }));
  const adapter = createProductionPaymentAdapter({ fetchFn });
  assert.deepEqual(await adapter.getHealth(), { salesMode: 'ACCEPTANCE', checkoutOpen: true });
  assert.equal(fetchFn.calls[0].url, `${PRODUCTION_API_BASE}/api/health`);
  assert.equal(fetchFn.calls[0].options.method, 'GET');
  assert.equal(fetchFn.calls[0].options.credentials, 'omit');
  for (const invalid of [
    { environment: 'test', salesMode: 'ACCEPTANCE', checkoutOpen: true },
    { environment: 'production', salesMode: 'UNKNOWN', checkoutOpen: true },
    { environment: 'production', salesMode: 'ACCEPTANCE', checkoutOpen: 'true' },
  ]) {
    const api = createProductionPaymentAdapter({ fetchFn: fakeFetch(async () => jsonResponse(invalid)) });
    await assert.rejects(api.getHealth(), error => error instanceof ProductionPaymentError && error.code === 'HEALTH_UNAVAILABLE');
  }
});

test('adapter forwards opaque context to injected transport without imposing API fields', async () => {
  const calls = [];
  const adapter = createPaymentApiAdapter({
    createOrder: async value => { calls.push(['createOrder', value]); return { accepted: true }; },
    getOrderStatus: async value => { calls.push(['getOrderStatus', value]); return { observed: true }; },
    deliverLicense: async value => { calls.push(['deliverLicense', value]); return { delivered: true }; },
  });
  const opaque = Object.freeze({ ownerDefined: 'leave-contract-unfrozen' });
  assert.deepEqual(await adapter.createOrder(opaque), { accepted: true });
  assert.deepEqual(await adapter.getOrderStatus(opaque), { observed: true });
  assert.deepEqual(await adapter.deliverLicense(opaque), { delivered: true });
  assert.deepEqual(calls.map(([name]) => name), ['createOrder', 'getOrderStatus', 'deliverLicense']);
  assert.ok(calls.every(([, value]) => value === opaque));
});

test('payment transition graph allows a safe return to idle after uncertain create for keyed recovery', () => {
  assert.equal(transitionPaymentState(PAYMENT_STATES.CREATING, PAYMENT_STATES.IDLE), PAYMENT_STATES.IDLE);
});

test('payment transition graph rejects skipping confirmation or reopening terminal states', () => {
  assert.equal(transitionPaymentState(PAYMENT_STATES.IDLE, PAYMENT_STATES.CREATING), PAYMENT_STATES.CREATING);
  assert.equal(transitionPaymentState(PAYMENT_STATES.CREATING, PAYMENT_STATES.QR), PAYMENT_STATES.QR);
  assert.equal(transitionPaymentState(PAYMENT_STATES.CONFIRMING, PAYMENT_STATES.PAID_PENDING_DELIVERY), PAYMENT_STATES.PAID_PENDING_DELIVERY);
  assert.throws(() => transitionPaymentState(PAYMENT_STATES.QR, PAYMENT_STATES.DELIVERED), /Invalid payment transition/);
  assert.throws(() => transitionPaymentState(PAYMENT_STATES.EXPIRED, PAYMENT_STATES.CREATING), /Invalid payment transition/);
});

test('only idle session can create one order; terminal failure cannot silently retry payment', () => {
  assert.equal(canCreatePaymentOrder(PAYMENT_STATES.IDLE), true);
  for (const state of Object.values(PAYMENT_STATES).filter(state => state !== PAYMENT_STATES.IDLE)) {
    assert.equal(canCreatePaymentOrder(state), false, `${state} must not create another order`);
  }
});

test('poller start is idempotent and overlapping status checks are single-flight', async () => {
  let scheduled = 0;
  let cleared = 0;
  let pollCalls = 0;
  let release;
  const poller = createSingleFlightPoller(() => {
    pollCalls += 1;
    return new Promise(resolve => { release = resolve; });
  }, {
    setIntervalFn: () => ++scheduled,
    clearIntervalFn: () => { cleared += 1; },
  });
  assert.equal(poller.start(), true);
  assert.equal(poller.start(), false);
  const first = poller.pollNow();
  assert.equal(await poller.pollNow(), false);
  assert.equal(pollCalls, 1);
  release();
  assert.equal(await first, true);
  assert.equal(poller.stop(), true);
  assert.equal(poller.stop(), false);
  assert.equal(scheduled, 1);
  assert.equal(cleared, 1);
});

test('poller reports errors and releases its in-flight guard', async () => {
  let errors = 0;
  let calls = 0;
  const poller = createSingleFlightPoller(async () => {
    calls += 1;
    if (calls === 1) throw new Error('offline');
  }, { setIntervalFn: () => 1, clearIntervalFn: () => {}, onError: () => { errors += 1; } });
  poller.start();
  assert.equal(await poller.pollNow(), false);
  assert.equal(await poller.pollNow(), true);
  assert.equal(errors, 1);
  poller.stop();
});

test('production polling uses the requested 3s/5s/10s stages and stops at five minutes', async () => {
  assert.equal(productionPollIntervalMs(0), 3000);
  assert.equal(productionPollIntervalMs(29_999), 3000);
  assert.equal(productionPollIntervalMs(30_000), 5000);
  assert.equal(productionPollIntervalMs(119_999), 5000);
  assert.equal(productionPollIntervalMs(120_000), 10_000);
  assert.equal(productionPollIntervalMs(299_999), 10_000);
  assert.equal(productionPollIntervalMs(300_000), 0);

  let now = 0;
  let nextId = 0;
  const timers = new Map();
  let calls = 0;
  const poller = createElapsedSingleFlightPoller(async () => { calls += 1; }, {
    nowFn: () => now,
    setTimeoutFn: (callback, delay) => { const id = ++nextId; timers.set(id, { callback, delay }); return id; },
    clearTimeoutFn: (id) => timers.delete(id),
  });
  const runNext = async (at) => {
    const [id, timer] = timers.entries().next().value;
    timers.delete(id);
    now = at;
    timer.callback();
    await new Promise(resolve => setImmediate(resolve));
  };
  assert.equal(poller.start(), true);
  assert.equal([...timers.values()][0].delay, 3000);
  await runNext(30_000);
  assert.equal(calls, 1);
  assert.equal([...timers.values()][0].delay, 5000);
  await runNext(120_000);
  assert.equal(calls, 2);
  assert.equal([...timers.values()][0].delay, 10_000);
  await runNext(300_000);
  assert.equal(calls, 3);
  assert.equal(poller.running, false);
  assert.equal(timers.size, 0);
});

test('mock order creation is idempotent and mock license is explicitly unusable', async () => {
  const storage = memoryStorage();
  const adapter = createDevMockPaymentAdapter({ storage, now: () => 1000 });
  const first = await adapter.createOrder();
  const second = await adapter.createOrder();
  assert.equal(first.order.orderId, second.order.orderId);
  assert.equal(adapter.getCreateCount(), 1);
  assert.equal(first.order.paymentData, 'MOCK_ONLY_NOT_PAYABLE');
  await assert.rejects(adapter.deliverLicense(first.order.orderId), /MOCK_ORDER_NOT_PAID/);
  adapter.markPaid(first.order.orderId);
  const delivered = await adapter.deliverLicense(first.order.orderId);
  assert.equal(delivered.activationCode, 'KG-MOCK-NOT-A-REAL-LICENSE');
  assert.match(delivered.activationCode, /^KG-MOCK-/);
});

test('mock expiry and network/delivery failures are handled without another order', async () => {
  let now = 1000;
  const adapter = createDevMockPaymentAdapter({ storage: memoryStorage(), now: () => now });
  const { order } = await adapter.createOrder();
  now += 6 * 60 * 1000;
  assert.equal((await adapter.getOrderStatus(order.orderId)).status, PAYMENT_STATES.EXPIRED);
  assert.equal((await adapter.createOrder()).order.orderId, order.orderId);

  const networkAdapter = createDevMockPaymentAdapter({ storage: memoryStorage(), now: () => 2000 });
  const networkOrder = (await networkAdapter.createOrder()).order;
  networkAdapter.simulateNetworkFailure();
  await assert.rejects(networkAdapter.getOrderStatus(networkOrder.orderId), /MOCK_NETWORK_FAILURE/);

  const deliveryAdapter = createDevMockPaymentAdapter({ storage: memoryStorage(), now: () => 3000 });
  const deliveryOrder = (await deliveryAdapter.createOrder()).order;
  deliveryAdapter.markPaid(deliveryOrder.orderId);
  deliveryAdapter.simulateDeliveryFailure();
  await assert.rejects(deliveryAdapter.deliverLicense(deliveryOrder.orderId), /MOCK_DELIVERY_FAILURE/);
});

test('refresh restoration is mock-only, session-scoped, validated and expiry-aware', () => {
  const storage = memoryStorage();
  const session = { kind: 'mock', orderId: 'KG-MOCK-100', state: PAYMENT_STATES.QR, expiresAt: 200 };
  assert.equal(saveDevPaymentSession(storage, session), true);
  assert.equal(restoreDevPaymentSession(storage, 100).orderId, session.orderId);
  assert.equal(restoreDevPaymentSession(storage, 300).state, PAYMENT_STATES.EXPIRED);
  assert.equal(saveDevPaymentSession(storage, { ...session, kind: 'real' }), false);
  assert.equal(restoreDevPaymentSession(memoryStorage({ 'keyguard.checkout.mock.v1': '{broken' })), null);
  clearDevPaymentSession(storage);
  assert.equal(restoreDevPaymentSession(storage), null);
});

test('web test adapter creates one 0.01 order at the explicitly selected endpoint', async () => {
  const fetchFn = fakeFetch(() => jsonResponse(webTestOrder()));
  const adapter = createWebTestPaymentAdapter({ fetchFn });
  const result = await adapter.createOrder({ passphrase: '  test-key-value  ', endpointId: 'primary', idempotencyKey: 'a'.repeat(64) });

  assert.equal(fetchFn.calls.length, 1);
  const [{ url, options }] = fetchFn.calls;
  assert.equal(url, 'https://bunny-10e3q3nv.maozi.io/api/web/create-order');
  assert.equal(options.method, 'POST');
  assert.equal(options.headers['Content-Type'], 'application/json');
  assert.equal(options.headers.Authorization, 'Bearer test-key-value');
  assert.equal(options.body, JSON.stringify({ idempotencyKey: 'a'.repeat(64) }));
  assert.equal(options.cache, 'no-store');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.redirect, 'error');
  assert.deepEqual(result, {
    orderId: 'order-100',
    token: 'query-token-100',
    qrCode: 'data:image/png;base64,AAAA',
    status: 'PENDING',
    signatureVerified: true,
    amountFen: 1,
    mode: 'PAYMENT_TEST',
    endpointId: 'primary',
  });
});

test('web test adapter uses the backup endpoint without fallback or retry', async () => {
  const fetchFn = fakeFetch(() => { throw new Error('offline'); });
  const adapter = createWebTestPaymentAdapter({ fetchFn });
  await assert.rejects(
    adapter.createOrder({ passphrase: 'test-key-value', endpointId: 'backup', idempotencyKey: 'b'.repeat(64) }),
    (error) => error instanceof WebTestApiError && error.code === 'CREATE_UNCERTAIN',
  );
  assert.equal(fetchFn.calls.length, 1);
  assert.equal(fetchFn.calls[0].url, 'https://keyguard-pay-test.a2606836819.workers.dev/api/web/create-order');
});

test('web test adapter rejects wrong amount, non-contract modes, missing signature, and unsafe QR values', async () => {
  const invalidOrders = [
    { amountFen: 2 },
    { mode: 'live' },
    { mode: 'web-test' },
    { mode: 'sandbox' },
    { mode: 'not-test' },
    { mode: 'PAYMENT_TEST ' },
    { signatureVerified: false },
    { qrCode: 'javascript:alert(1)' },
    { token: '' },
    { mode: undefined },
    { mode: null },
    { mode: '' },
    { mode: 42 },
  ];
  for (const overrides of invalidOrders) {
    const fetchFn = fakeFetch(() => jsonResponse(webTestOrder(overrides)));
    const adapter = createWebTestPaymentAdapter({ fetchFn });
    await assert.rejects(
      adapter.createOrder({ passphrase: 'test-key-value', endpointId: 'primary', idempotencyKey: 'a'.repeat(64) }),
      (error) => error.code === 'INVALID_TEST_RESPONSE'
        && error.orderId === 'order-100'
        && error.token === (overrides.token === '' ? '' : 'query-token-100'),
    );
  }
  assert.equal(TEST_MODE_VALUE, 'PAYMENT_TEST');
  assert.equal(isExpectedTestMode(TEST_MODE_VALUE), true);
  for (const mode of [
    'test', 'TEST', 'web-test', 'sandbox', 'not-test', 'payment_test',
    'PAYMENT_TEST ', ' PAYMENT_TEST', 'live', 'prod', 'production',
    'production-test', '', null,
  ]) {
    assert.equal(isExpectedTestMode(mode), false, `${mode} should not be accepted as test mode`);
  }
});

test('web test adapter preserves order credentials from CREATE_UNCERTAIN', async () => {
  const fetchFn = fakeFetch(() => jsonResponse({
    error: 'CREATE_UNCERTAIN',
    orderId: 'order-uncertain',
    token: 'token-uncertain',
  }, { ok: false, status: 409 }));
  const adapter = createWebTestPaymentAdapter({ fetchFn });
  await assert.rejects(
    adapter.createOrder({ passphrase: 'test-key-value', endpointId: 'primary', idempotencyKey: 'a'.repeat(64) }),
    (error) => error.code === 'CREATE_UNCERTAIN'
      && error.orderId === 'order-uncertain' && error.token === 'token-uncertain',
  );
  assert.equal(fetchFn.calls.length, 1);
});

test('error responses are handled by HTTP status and business codes before the mode contract', async () => {
  const cases = [
    {
      name: 'create origin denied',
      call: (adapter) => adapter.createOrder({ passphrase: 'test-key-value', endpointId: 'primary', idempotencyKey: 'a'.repeat(64) }),
      body: { error: 'ORIGIN_DENIED' },
      response: { ok: false, status: 403 },
      expectedCode: 'ORIGIN_DENIED',
    },
    {
      name: 'create business error on HTTP 200',
      call: (adapter) => adapter.createOrder({ passphrase: 'test-key-value', endpointId: 'primary', idempotencyKey: 'a'.repeat(64) }),
      body: { error: { code: 'TEST_ACCESS_DENIED' } },
      response: { ok: true, status: 200 },
      expectedCode: 'TEST_ACCESS_DENIED',
    },
    {
      name: 'create server failure without an error code',
      call: (adapter) => adapter.createOrder({ passphrase: 'test-key-value', endpointId: 'primary', idempotencyKey: 'a'.repeat(64) }),
      body: {},
      response: { ok: false, status: 500 },
      expectedCode: 'INTERNAL_ERROR',
    },
    {
      name: 'query missing order',
      call: (adapter) => adapter.getOrderStatus({ orderId: 'order-100', token: 'query-token-100', endpointId: 'primary' }),
      body: { error: 'ORDER_NOT_FOUND' },
      response: { ok: false, status: 404 },
      expectedCode: 'ORDER_NOT_FOUND',
    },
  ];

  for (const { name, call, body, response, expectedCode } of cases) {
    assert.equal('mode' in body, false, `${name} fixture must not contain mode`);
    const fetchFn = fakeFetch(() => jsonResponse(body, response));
    const adapter = createWebTestPaymentAdapter({ fetchFn });
    await assert.rejects(
      call(adapter),
      (error) => error instanceof WebTestApiError && error.code === expectedCode,
      name,
    );
    assert.equal(fetchFn.calls.length, 1, `${name} must not retry`);
  }
});

test('web test adapter rejects invalid local access input without sending a request', async () => {
  const fetchFn = fakeFetch(() => jsonResponse(webTestOrder()));
  const adapter = createWebTestPaymentAdapter({ fetchFn });
  await assert.rejects(adapter.createOrder({ passphrase: '', endpointId: 'primary' }), /MISSING_TEST_KEY/);
  await assert.rejects(adapter.createOrder({ passphrase: 'line\nbreak', endpointId: 'primary' }), /MISSING_TEST_KEY/);
  await assert.rejects(adapter.createOrder({ passphrase: 'test-key', endpointId: 'unknown' }), /NOT_CONFIGURED/);
  assert.equal(fetchFn.calls.length, 0);
});

test('web test order query sends no access key and validates the original order', async () => {
  const fetchFn = fakeFetch(() => jsonResponse({
    orderId: 'order-100',
    status: 'PAID',
    mode: 'PAYMENT_TEST',
    licenseCode: '',
    licenseValidUntilUtc: '',
    source: 'test-delivery',
  }));
  const adapter = createWebTestPaymentAdapter({ fetchFn });
  const result = await adapter.getOrderStatus({
    orderId: 'order-100',
    token: 'query-token-100',
    endpointId: 'backup',
  });

  assert.equal(fetchFn.calls.length, 1);
  const [{ url, options }] = fetchFn.calls;
  assert.equal(url, 'https://keyguard-pay-test.a2606836819.workers.dev/api/web/order');
  assert.equal(options.headers.Authorization, undefined);
  assert.deepEqual(JSON.parse(options.body), { orderId: 'order-100', token: 'query-token-100' });
  assert.deepEqual(result, {
    orderId: 'order-100',
    status: 'PAID',
    mode: 'PAYMENT_TEST',
    licenseCode: '',
    licenseValidUntilUtc: '',
    source: 'test-delivery',
  });

  const wrongOrderFetch = fakeFetch(() => jsonResponse({
    orderId: 'another-order',
    status: 'PAID',
    mode: 'PAYMENT_TEST',
    licenseCode: '',
  }));
  const wrongOrderAdapter = createWebTestPaymentAdapter({ fetchFn: wrongOrderFetch });
  await assert.rejects(wrongOrderAdapter.getOrderStatus({
    orderId: 'order-100',
    token: 'query-token-100',
    endpointId: 'backup',
  }), /INVALID_ORDER_RESPONSE/);

  const wrongModeFetch = fakeFetch(() => jsonResponse({
    orderId: 'order-100',
    status: 'PAID',
    mode: 'web-test',
    licenseCode: '',
  }));
  const wrongModeAdapter = createWebTestPaymentAdapter({ fetchFn: wrongModeFetch });
  await assert.rejects(wrongModeAdapter.getOrderStatus({
    orderId: 'order-100',
    token: 'query-token-100',
    endpointId: 'backup',
  }), /INVALID_ORDER_RESPONSE/);

  const missingModeFetch = fakeFetch(() => jsonResponse({
    orderId: 'order-100',
    status: 'PAID',
    licenseCode: '',
  }));
  const missingModeAdapter = createWebTestPaymentAdapter({ fetchFn: missingModeFetch });
  await assert.rejects(missingModeAdapter.getOrderStatus({
    orderId: 'order-100',
    token: 'query-token-100',
    endpointId: 'backup',
  }), /INVALID_ORDER_RESPONSE/);
});

test('query accepts null licenseCode for PENDING and PAID and classifies both as non-terminal', async () => {
  const cases = [
    { status: 'PENDING', expectedKind: 'pending' },
    { status: 'PAID', expectedKind: 'paid-pending' },
  ];
  let index = 0;
  const fetchFn = fakeFetch(() => {
    const { status } = cases[index];
    index += 1;
    return jsonResponse({
      orderId: 'order-100',
      status,
      mode: 'PAYMENT_TEST',
      licenseCode: null,
    });
  });
  const adapter = createWebTestPaymentAdapter({ fetchFn });

  for (const { status, expectedKind } of cases) {
    const result = await adapter.getOrderStatus({
      orderId: 'order-100',
      token: 'query-token-100',
      endpointId: 'primary',
    });
    assert.equal(result.status, status);
    assert.equal(result.licenseCode, '');
    assert.equal(classifyTestOrderStatus(result.status, result.licenseCode), expectedKind);
    assert.equal(classifyTestOrderStatus(status, null), expectedKind);
  }
  assert.equal(isActivePaymentState(PAYMENT_STATES.PAID_PENDING_DELIVERY), true);
  assert.equal(fetchFn.calls.length, 2);
});

test('idempotency key uses 32 secure random bytes and is persisted with the selected endpoint', () => {
  const generated = createIdempotencyKey({ getRandomValues(bytes) { bytes.fill(0xab); return bytes; } });
  assert.equal(generated, 'ab'.repeat(32));
  const storage = memoryStorage();
  const attempt = { endpointId: 'primary', idempotencyKey: generated };
  assert.equal(saveTestOrderAttempt(storage, attempt), true);
  assert.deepEqual(restoreTestOrderAttempt(storage), { schema: 1, ...attempt });
  assert.equal(saveTestOrderAttempt(storage, { ...attempt, idempotencyKey: 'bad' }), false);
  clearTestOrderAttempt(storage);
  assert.equal(restoreTestOrderAttempt(storage), null);
  assert.throws(() => createIdempotencyKey({}), /SECURE_RANDOM_UNAVAILABLE/);
});

test('web test create sends the idempotency key once and refuses malformed keys', async () => {
  const fetchFn = fakeFetch(() => jsonResponse(webTestOrder()));
  const adapter = createWebTestPaymentAdapter({ fetchFn });
  await adapter.createOrder({ passphrase: 'test-key', endpointId: 'primary', idempotencyKey: 'd'.repeat(64) });
  assert.deepEqual(JSON.parse(fetchFn.calls[0].options.body), { idempotencyKey: 'd'.repeat(64) });
  await assert.rejects(adapter.createOrder({ passphrase: 'test-key', endpointId: 'primary', idempotencyKey: 'bad' }), /INVALID_IDEMPOTENCY_KEY/);
  assert.equal(fetchFn.calls.length, 1);
});

test('delivered web-test response validates and returns its UTC license deadline', async () => {
  const valid = '2026-12-03T08:30:00Z';
  const fetchFn = fakeFetch(() => jsonResponse({
    orderId: 'order-100', status: 'DELIVERED', mode: 'PAYMENT_TEST',
    licenseCode: 'KG1.test.mock', licenseValidUntilUtc: valid,
  }));
  const adapter = createWebTestPaymentAdapter({ fetchFn });
  const result = await adapter.getOrderStatus({ orderId: 'order-100', token: 'query-token', endpointId: 'primary' });
  assert.equal(result.licenseValidUntilUtc, valid);

  for (const invalid of ['2026-12-03 08:30:00Z', '2026-02-30T08:30:00Z', 'not-a-date']) {
    const badAdapter = createWebTestPaymentAdapter({ fetchFn: fakeFetch(() => jsonResponse({
      orderId: 'order-100', status: 'DELIVERED', mode: 'PAYMENT_TEST',
      licenseCode: 'KG1.test.mock', licenseValidUntilUtc: invalid,
    })) });
    await assert.rejects(badAdapter.getOrderStatus({ orderId: 'order-100', token: 'query-token', endpointId: 'primary' }), /INVALID_ORDER_RESPONSE/);
  }
});

test('new payment API configuration can require a deadline for delivered orders', async () => {
  const fetchFn = fakeFetch(() => jsonResponse({
    orderId: 'order-100', status: 'DELIVERED', mode: 'PAYMENT_TEST', licenseCode: 'KG1.test.mock',
  }));
  const adapter = createWebTestPaymentAdapter({
    fetchFn,
    endpointResolver: id => id === 'primary' ? {
      id: 'primary', baseUrl: 'https://payments.example.invalid', requiresLicenseDeadline: true,
    } : null,
  });
  await assert.rejects(adapter.getOrderStatus({ orderId: 'order-100', token: 'query-token', endpointId: 'primary' }), /INVALID_ORDER_RESPONSE/);
  assert.equal(fetchFn.calls[0].url, 'https://payments.example.invalid/api/web/order');
});

test('test entry accepts query or fragment for query-strict static hosts', () => {
  assert.equal(hasTestEntry('?kg-payment-test=1', ''), true);
  assert.equal(hasTestEntry('', '#kg-payment-test=1'), true);
  assert.equal(hasTestEntry('?foo=1', '#kg-payment-test=1'), true);
  assert.equal(hasTestEntry('?kg-payment-test=1&x=2', '#x=1'), true);
  for (const [search, hash] of [
    ['?kg-payment-test=0', ''],
    ['', '#kg-payment-test=0'],
    ['', '#other=1'],
    ['', ''],
    ['?kg-payment-test%3D1', ''],
    ['', '#kg-payment-test%3D1'],
  ]) {
    assert.equal(hasTestEntry(search, hash), false, `${search}${hash} should not enable test mode`);
  }
});

test('legacy test endpoints remain available but do not claim idempotent retry or mandatory deadline support', async () => {
  const { WEB_TEST_ENDPOINTS } = await import('../../src/lib/keyguard-payment/payment-config.mjs');
  assert.deepEqual(WEB_TEST_ENDPOINTS.map(({ idempotentOrderRetry, requiresLicenseDeadline }) => ({ idempotentOrderRetry, requiresLicenseDeadline })), [
    { idempotentOrderRetry: false, requiresLicenseDeadline: false },
    { idempotentOrderRetry: false, requiresLicenseDeadline: false },
  ]);
});

test('test checkout origins are limited to the approved production pages', () => {
  assert.deepEqual(TEST_PAGE_ORIGINS, [
    'https://bunny-10e3q3nv.maozi.io',
    'https://bunny-one-by-one.vercel.app',
  ]);
  for (const origin of TEST_PAGE_ORIGINS) {
    assert.equal(isAllowedTestOrigin(origin), true, `${origin} should be allowed`);
  }
  for (const origin of [
    'http://localhost:4321',
    'http://127.0.0.1:4321',
    'https://localhost:4321',
    'https://bunny-one-by-one.vercel.app/',
    'http://bunny-one-by-one.vercel.app',
    '',
    null,
  ]) {
    assert.equal(isAllowedTestOrigin(origin), false, `${origin} should be preview-only`);
  }
});

test('test creation errors distinguish origin, access and uncertain outcomes', () => {
  const originError = testErrorMessage('ORIGIN_DENIED');
  const accessError = testErrorMessage('TEST_ACCESS_DENIED');
  const uncertainError = testErrorMessage('CREATE_UNCERTAIN');
  assert.match(originError, /来源/);
  assert.match(originError, /localhost/);
  assert.match(accessError, /口令/);
  assert.match(uncertainError, /不确定/);
  assert.equal(new Set([originError, accessError, uncertainError]).size, 3);
});

test('test order session stores only order, token, endpoint and timestamps', () => {
  const storage = memoryStorage();
  const session = {
    kind: 'web-test',
    orderId: 'order-100',
    token: 'query-token-100',
    endpointId: 'primary',
    createdAt: 1000,
    reviewRequired: true,
    idempotencyKey: 'c'.repeat(64),
    passphrase: 'must-not-be-saved',
    licenseCode: 'must-not-be-saved',
  };
  assert.equal(saveTestOrderSession(storage, session), true);
  const raw = storage.raw(TEST_ORDER_SESSION_KEY);
  assert.doesNotMatch(raw, /must-not-be-saved|Bearer|passphrase|licenseCode/i);
  assert.deepEqual(JSON.parse(raw), {
    schema: 2,
    kind: 'web-test',
    orderId: 'order-100',
    token: 'query-token-100',
    endpointId: 'primary',
    createdAt: 1000,
    reviewRequired: true,
    idempotencyKey: 'c'.repeat(64),
  });
  assert.deepEqual(restoreTestOrderSession(storage), {
    schema: 2,
    kind: 'web-test',
    orderId: 'order-100',
    token: 'query-token-100',
    endpointId: 'primary',
    createdAt: 1000,
    reviewRequired: true,
    idempotencyKey: 'c'.repeat(64),
  });
  assert.equal(saveTestOrderSession(storage, { ...session, endpointId: 'arbitrary.example' }), false);
  assert.equal(saveTestOrderSession(storage, { ...session, token: '' }), false);
  clearTestOrderSession(storage);
  assert.equal(restoreTestOrderSession(storage), null);
});

test('test order status classification and five-minute polling window are explicit', () => {
  assert.equal(classifyTestOrderStatus('PAID', ''), 'paid-pending');
  assert.equal(classifyTestOrderStatus('DELIVERED', 'KG1.test.code'), 'delivered');
  assert.equal(classifyTestOrderStatus('DELIVERED', ''), 'paid-pending');
  for (const status of ['EXPIRED', 'CLOSED', 'CANCELLED', 'CANCELED', 'FAILED', 'REFUNDED']) {
    assert.equal(classifyTestOrderStatus(status, ''), 'expired');
  }
  assert.equal(classifyTestOrderStatus('PENDING', ''), 'pending');
  assert.equal(autoPollingRemainingMs(1000, 2000, 5000), 4000);
  assert.equal(autoPollingRemainingMs(1000, 6000, 5000), 0);
  assert.equal(autoPollingRemainingMs(1000, 7000, 5000), 0);
});

test('manual order query works after automatic polling is stopped', async () => {
  let calls = 0;
  const poller = createSingleFlightPoller(async () => { calls += 1; }, {
    setIntervalFn: () => 1,
    clearIntervalFn: () => {},
  });
  assert.equal(await poller.pollNow(), true);
  poller.start();
  assert.equal(await poller.pollNow(), true);
  poller.stop();
  assert.equal(await poller.pollNow(), true);
  assert.equal(calls, 3);
});

test('new real-test transitions preserve confirmation before delivery', () => {
  assert.equal(transitionPaymentState(PAYMENT_STATES.CREATING, PAYMENT_STATES.CONFIRMING), PAYMENT_STATES.CONFIRMING);
  assert.equal(transitionPaymentState(PAYMENT_STATES.QR, PAYMENT_STATES.PAID_PENDING_DELIVERY), PAYMENT_STATES.PAID_PENDING_DELIVERY);
  assert.equal(transitionPaymentState(PAYMENT_STATES.PAID_PENDING_DELIVERY, PAYMENT_STATES.EXPIRED), PAYMENT_STATES.EXPIRED);
  assert.throws(() => transitionPaymentState(PAYMENT_STATES.QR, PAYMENT_STATES.DELIVERED), /Invalid payment transition/);
});
const productionOrder = (overrides = {}) => ({
  orderId: `KGPROD${'a'.repeat(24)}`,
  token: 'b'.repeat(64), status: 'PENDING', mode: 'LIVE', amountFen: 680,
  qrCode: 'https://api.xunhupay.com/qrcode/verified.png',
  payUrl: 'https://api.xunhupay.com/payment/verified', signatureVerified: true,
  ...overrides,
});

test('production adapter sends only the opaque idempotency key and accepts server-selected LIVE amount', async () => {
  const expiry = '2026-12-07T12:05:00.000Z';
  const fetchFn = fakeFetch(async (_url, options) => jsonResponse(productionOrder({ qrCodeExpiresAtUtc: expiry })));
  const adapter = createProductionPaymentAdapter({ fetchFn });
  const result = await adapter.createOrder({ idempotencyKey: 'c'.repeat(64) });
  assert.equal(result.mode, 'LIVE');
  assert.equal(result.amountFen, 680);
  assert.equal(result.qrCodeExpiresAtUtc, expiry);
  assert.equal(fetchFn.calls[0].url, `${PRODUCTION_API_BASE}/api/web/create-order`);
  assert.deepEqual(JSON.parse(fetchFn.calls[0].options.body), { idempotencyKey: 'c'.repeat(64) });
  assert.equal(fetchFn.calls[0].options.credentials, 'omit');
  assert.equal('Authorization' in fetchFn.calls[0].options.headers, false);
});

test('production adapter validates acceptance price and rejects unsigned, client-priced, or non-HTTPS responses', async () => {
  const valid = productionOrder({ mode: 'ACCEPTANCE', amountFen: 1 });
  const adapter = createProductionPaymentAdapter({ fetchFn: fakeFetch(async () => jsonResponse(valid)) });
  assert.equal((await adapter.createOrder({ idempotencyKey: 'd'.repeat(64) })).amountFen, 1);
  for (const bad of [
    { ...valid, amountFen: 680 }, { ...valid, mode: 'PAYMENT_TEST' },
    { ...valid, signatureVerified: false }, { ...valid, payUrl: 'javascript:alert(1)' },
    { ...valid, qrCode: 'http://api.xunhupay.com/qr' },
  ]) {
    const api = createProductionPaymentAdapter({ fetchFn: fakeFetch(async () => jsonResponse(bad)) });
    await assert.rejects(api.createOrder({ idempotencyKey: 'd'.repeat(64) }), error => error instanceof ProductionPaymentError && error.code === 'INVALID_CREATE_RESPONSE');
  }
});

test('production adapter accepts either signed desktop QR or mobile payment URL', async () => {
  const base = productionOrder({ mode: 'ACCEPTANCE', amountFen: 1 });
  for (const [override, expected] of [
    [{ qrCode: '' }, { qrCode: '', payUrl: base.payUrl }],
    [{ payUrl: '' }, { qrCode: base.qrCode, payUrl: '' }],
  ]) {
    const adapter = createProductionPaymentAdapter({ fetchFn: fakeFetch(async () => jsonResponse({ ...base, ...override })) });
    const order = await adapter.createOrder({ idempotencyKey: 'a'.repeat(64) });
    assert.equal(order.qrCode, expected.qrCode);
    assert.equal(order.payUrl, expected.payUrl);
  }
  const unavailable = createProductionPaymentAdapter({ fetchFn: fakeFetch(async () => jsonResponse({ ...base, qrCode: '', payUrl: '' })) });
  await assert.rejects(unavailable.createOrder({ idempotencyKey: 'a'.repeat(64) }), error => error.code === 'INVALID_CREATE_RESPONSE');
});

test('production adapter maps CLOSED errors and preserves uncertain request identity', async () => {
  const closed = createProductionPaymentAdapter({ fetchFn: fakeFetch(async () => jsonResponse({ error: 'CHECKOUT_CLOSED' }, { ok: false, status: 503 })) });
  await assert.rejects(closed.createOrder({ idempotencyKey: 'e'.repeat(64) }), error => error.code === 'CHECKOUT_CLOSED');
  const uncertain = createProductionPaymentAdapter({ fetchFn: fakeFetch(async () => { throw new Error('offline'); }) });
  await assert.rejects(uncertain.createOrder({ idempotencyKey: 'f'.repeat(64) }), error => error.code === 'CREATE_UNCERTAIN');
});

test('production order retrieval requires matching order, mode and a valid deadline for delivered codes', async () => {
  const orderId = `KGPROD${'a'.repeat(24)}`;
  const ok = { orderId, status: 'DELIVERED', mode: 'LIVE', licenseCode: 'KG1.actual-delivery', licenseValidUntilUtc: '2027-01-01T00:00:00Z' };
  const adapter = createProductionPaymentAdapter({ fetchFn: fakeFetch(async () => jsonResponse(ok)) });
  assert.equal((await adapter.getOrderStatus({ orderId, token: 'b'.repeat(64), mode: 'LIVE' })).licenseValidUntilUtc, ok.licenseValidUntilUtc);
  for (const bad of [{ ...ok, orderId: 'wrong' }, { ...ok, mode: 'ACCEPTANCE' }, { ...ok, licenseValidUntilUtc: '' }]) {
    const api = createProductionPaymentAdapter({ fetchFn: fakeFetch(async () => jsonResponse(bad)) });
    await assert.rejects(api.getOrderStatus({ orderId, token: 'b'.repeat(64), mode: 'LIVE' }), error => error.code === 'INVALID_ORDER_RESPONSE');
  }
});

test('production order retrieval preserves trusted terminal closure for safe retry', async () => {
  const orderId = `KGPROD${'a'.repeat(24)}`;
  const adapter = createProductionPaymentAdapter({ fetchFn: fakeFetch(async () => jsonResponse({ orderId, status: 'CLOSED', mode: 'ACCEPTANCE' })) });
  assert.equal((await adapter.getOrderStatus({ orderId, token: 'b'.repeat(64), mode: 'ACCEPTANCE' })).status, 'CLOSED');
});

test('production order retrieval preserves database outages as unknown, never unpaid', async () => {
  const orderId = `KGPROD${'a'.repeat(24)}`;
  const adapter = createProductionPaymentAdapter({ fetchFn: fakeFetch(async () => jsonResponse(
    { code: 'DATABASE_UNAVAILABLE', error: '订单状态暂时无法查询' }, { ok: false, status: 503 },
  )) });
  await assert.rejects(adapter.getOrderStatus({ orderId, token: 'b'.repeat(64), mode: 'ACCEPTANCE' }),
    error => error.code === 'DATABASE_UNAVAILABLE');
});

test('checkout initialization removes only legacy payment keys in both storage areas', () => {
  const keys = [
    'keyguard.checkout.production.v1', 'keyguard.checkout.production.attempt.v1',
    'keyguard.checkout.production.history.v1', 'keyguard.checkout.test.v1',
    'keyguard.checkout.test.attempt.v1', 'keyguard.checkout.mock.v1',
  ];
  const makeStorage = () => {
    const values = new Map(keys.map(key => [key, '{"status":"DELIVERED","licenseCode":"old"}']));
    values.set('preferences.theme', 'dark');
    return { removeItem: key => values.delete(key), values };
  };
  const sessionStorage = makeStorage();
  const localStorage = makeStorage();
  clearLegacyCheckoutStorage({ sessionStorage, localStorage });
  assert.deepEqual([...sessionStorage.values], [['preferences.theme', 'dark']]);
  assert.deepEqual([...localStorage.values], [['preferences.theme', 'dark']]);
  const fallbackStorage = makeStorage();
  clearLegacyCheckoutStorage({ get sessionStorage() { throw Error('disabled'); }, localStorage: fallbackStorage });
  assert.deepEqual([...fallbackStorage.values], [['preferences.theme', 'dark']]);
});

async function checkoutPage(fetchFn, storage = memoryStorage()) {
  const source = readFileSync(new URL('../../src/components/KeyGuardPaymentModal.astro', import.meta.url), 'utf8')
    .match(/<script>([\s\S]+?)<\/script>/)[1]
    .replace(/^\s*import\s+[\s\S]*?;\r?\n/gm, '\n')
    .replaceAll('import.meta.env', 'buildEnv');
  const elements = new Map();
  const timers = new Map();
  const intervals = new Map();
  let elapsed = 0;
  const clipboard = [];
  const makeElement = () => {
    const events = {};
    const attributes = new Map();
    return {
      events, hidden: false, disabled: false, textContent: '', value: '',
      classList: { toggle() {} }, focus() {}, querySelector() { return null; }, querySelectorAll() { return []; },
      addEventListener(type, handler) { events[type] = handler; },
      getAttribute(name) { return attributes.get(name) ?? null; },
      setAttribute(name, value) { attributes.set(name, value); },
      removeAttribute(name) { attributes.delete(name); },
    };
  };
  const get = id => {
    if (!elements.has(id)) elements.set(id, makeElement());
    return elements.get(id);
  };
  const purchase = makeElement();
  get('kg-product').querySelectorAll = () => [purchase];
  get('kg-payment-modal').hidden = true;
  const window = {
    ...makeElement(), sessionStorage: storage, localStorage: memoryStorage(),
    location: { search: '', hash: '', origin: 'https://example.test' },
    setTimeout(handler, ms) { const key = Symbol(); timers.set(key, { handler, ms }); return key; },
    clearTimeout(key) { timers.delete(key); },
    setInterval(handler) { const key = Symbol(); intervals.set(key, handler); return key; },
    clearInterval(key) { intervals.delete(key); },
  };
  const context = {
    ...paymentFlow, ...paymentConfig, createWebTestPaymentAdapter, clearLegacyCheckoutStorage,
    createProductionPaymentAdapter: () => createProductionPaymentAdapter({ fetchFn }),
    createElapsedSingleFlightPoller: (poll, opts) => paymentFlow.createElapsedSingleFlightPoller(poll, {
      ...opts, setTimeoutFn: window.setTimeout, clearTimeoutFn: window.clearTimeout,
    }),
    crypto, URLSearchParams, AbortController, window, buildEnv: {}, performance: { now: () => elapsed },
    document: { getElementById: get, body: { style: {} } },
    navigator: { clipboard: { async writeText(text) { clipboard.push(text); } } },
  };
  await vm.runInNewContext(`(async () => { ${source} })()`, context);
  return {
    get, timers, intervals, clipboard,
    tickElapsed(ms) { elapsed += ms; for (const update of intervals.values()) update(); },
    open: () => purchase.events.click({ preventDefault() {} }),
    close: () => get('kg-payment-modal').events.keydown({ key: 'Escape' }),
    leave: () => window.events.pagehide(),
    buy: () => get('kg-payment-production-create').events.click(),
    confirm: () => get('kg-payment-production-confirm').events.click(),
  };
}

const settleCheckout = () => new Promise(resolve => setImmediate(resolve));

test('creating an order renders the QR loading state before the signed response', async () => {
  let reply;
  const order = productionOrder();
  const transport = fakeFetch(url => url.endsWith('/create-order')
    ? new Promise(resolve => { reply = resolve; })
    : jsonResponse({ orderId: order.orderId, mode: order.mode, status: 'PENDING' }));
  const page = await checkoutPage(transport);
  page.open();
  page.buy();
  page.buy();
  assert.equal(page.get('kg-payment-production-generating').hidden, false);
  assert.equal(page.get('kg-payment-production-status').textContent, '正在生成支付二维码');
  assert.equal(page.get('kg-payment-step-qr').getAttribute('aria-current'), 'step');
  assert.equal(page.get('kg-payment-production-confirm-panel').hidden, true);
  assert.equal(transport.calls.length, 1);
  reply(jsonResponse(order));
  await settleCheckout();
  assert.equal(page.get('kg-payment-production-generating').hidden, true);
  assert.equal(page.get('kg-payment-production-status').textContent, '等待扫码付款');
  assert.equal(page.get('kg-payment-step-qr').getAttribute('aria-current'), 'step');
  assert.equal(page.get('kg-payment-production-confirm').textContent, '已付款但未显示激活码？继续确认');
  page.close();
});

test('delivered checkout stops polling, copies the current code, and a refresh starts with no order', async () => {
  const original = memoryStorage();
  const order = productionOrder();
  let status = 'PENDING';
  const transport = fakeFetch(url => jsonResponse(url.endsWith('/create-order') ? order : {
    orderId: order.orderId, mode: order.mode, status,
    licenseCode: status === 'DELIVERED' ? 'synthetic-code' : null,
    licenseValidUntilUtc: status === 'DELIVERED' ? '2027-01-01T00:00:00Z' : null,
  }));
  const page = await checkoutPage(transport, original);
  page.open();
  const progress = page.get('kg-payment-production-progress');
  assert.equal(progress.hidden, true);
  assert.equal(transport.calls.length, 0, 'page load and opening the dialog do not query payment');
  page.buy();
  page.buy();
  await settleCheckout();
  assert.equal(transport.calls.filter(x => x.url.endsWith('/create-order')).length, 1);
  assert.equal(progress.hidden, false);
  assert.equal(page.get('kg-payment-step-qr').getAttribute('aria-current'), 'step');
  assert.equal(page.get('kg-payment-step-payment').getAttribute('data-state'), 'waiting');
  assert.equal(page.get('kg-payment-step-license').getAttribute('data-state'), 'waiting');
  status = 'DELIVERED';
  const scheduled = [...page.timers.entries()].find(([, timer]) => timer.ms < 10_000);
  assert.ok(scheduled);
  page.timers.delete(scheduled[0]);
  scheduled[1].handler();
  await settleCheckout();
  assert.equal(page.timers.size, 0);
  assert.equal(page.intervals.size, 0);
  assert.equal(progress.hidden, false);
  assert.equal(page.get('kg-payment-step-payment').getAttribute('aria-current'), null);
  assert.equal(page.get('kg-payment-step-license').getAttribute('data-state'), 'complete');
  assert.equal(page.get('kg-payment-production-code').textContent, 'synthetic-code');
  await page.get('kg-payment-production-copy').events.click();
  assert.deepEqual(page.clipboard, ['synthetic-code']);

  original.setItem('keyguard.checkout.production.v1', JSON.stringify({ ...order, status, licenseCode: 'old' }));
  original.setItem('keyguard.checkout.production.history.v1', JSON.stringify([{ ...order, status }]));
  const requestCount = transport.calls.length;
  const refreshed = await checkoutPage(transport, original);
  refreshed.open();
  assert.equal(transport.calls.length, requestCount);
  assert.equal(refreshed.timers.size, 0);
  assert.equal(refreshed.get('kg-payment-production-progress').hidden, true);
  assert.equal(refreshed.get('kg-payment-production-create').disabled, false);
  assert.equal(refreshed.get('kg-payment-production-code').textContent, '');
  assert.equal(original.getItem('keyguard.checkout.production.v1'), null);
  assert.equal(original.getItem('keyguard.checkout.production.history.v1'), null);
  status = 'PENDING';
  refreshed.buy();
  await settleCheckout();
  const creates = transport.calls.filter(x => x.url.endsWith('/create-order'));
  assert.equal(creates.length, 2, 'the same browser can buy again after refresh');
  assert.notEqual(creates[0].options.body, creates[1].options.body, 'refresh starts a new checkout attempt');
  refreshed.close();
});

test('verified payment advances the active step, while delivery timeout hides progress', async () => {
  const order = productionOrder();
  const transport = fakeFetch(url => jsonResponse(url.endsWith('/create-order') ? order : {
    orderId: order.orderId, mode: order.mode, status: 'PAID',
  }));
  const page = await checkoutPage(transport);
  page.open();
  page.buy();
  await settleCheckout();
  assert.equal(page.get('kg-payment-production-progress').hidden, false);
  assert.equal(page.get('kg-payment-step-payment').getAttribute('data-state'), 'complete');
  assert.equal(page.get('kg-payment-step-license').getAttribute('aria-current'), 'step');
  assert.equal(page.get('kg-payment-production-code').textContent, '');

  const deadline = [...page.timers.entries()].find(([, timer]) => timer.ms > 10_000);
  assert.ok(deadline);
  page.timers.delete(deadline[0]);
  deadline[1].handler();
  assert.equal(page.get('kg-payment-production-progress').hidden, true);
  assert.equal(page.get('kg-payment-production-status').textContent, '付款已确认');
  assert.equal(page.timers.size, 0);
  assert.equal(transport.calls.length, 2);
});

test('manual confirmation checks the current order once and automatic polling still delivers it', async () => {
  const order = productionOrder();
  let finishManual;
  let firstSignal;
  let reads = 0;
  const transport = fakeFetch((url, options) => {
    if (url.endsWith('/create-order')) return jsonResponse(order);
    const body = JSON.parse(options.body);
    assert.equal(body.orderId, order.orderId);
    assert.equal(body.token, order.token);
    if (++reads === 1) {
      assert.equal(body.manualConfirm, undefined);
      firstSignal = options.signal;
      return new Promise((resolve, reject) => firstSignal.addEventListener('abort', () => reject(firstSignal.reason), { once: true }));
    }
    if (body.manualConfirm) return new Promise(resolve => { finishManual = resolve; });
    return jsonResponse({
      orderId: order.orderId, mode: order.mode, status: 'DELIVERED',
      licenseCode: 'synthetic-code', licenseValidUntilUtc: '2027-01-01T00:00:00Z',
    });
  });
  const page = await checkoutPage(transport);
  page.open();
  page.buy();
  await settleCheckout();
  page.tickElapsed(46_000);
  assert.equal(page.get('kg-payment-production-elapsed').textContent, '本页已等待 00:46');
  assert.equal(page.get('kg-payment-production-wait-message').textContent, '支付确认时间稍长，系统仍在查询，请勿重复付款。');
  assert.equal(transport.calls.length, 2, 'the visible timer does not request order status');
  page.confirm();
  page.confirm();
  assert.equal(page.get('kg-payment-step-payment').getAttribute('aria-current'), 'step');
  assert.equal(firstSignal.aborted, true);
  assert.equal(page.get('kg-payment-production-confirm').disabled, true);
  assert.equal(page.get('kg-payment-production-confirm').textContent, '正在确认付款');
  assert.equal(transport.calls.length, 3);
  finishManual(jsonResponse({ orderId: order.orderId, mode: order.mode, status: 'PENDING', manualCheck: 'NOT_FOUND' }));
  await settleCheckout();
  assert.equal(page.get('kg-payment-production-confirm').disabled, false);
  assert.equal(page.get('kg-payment-production-confirm-result').textContent, '暂未查询到付款记录，请稍后重试');

  const pending = [...page.timers.entries()].find(([, timer]) => timer.ms < 10_000);
  assert.ok(pending);
  page.timers.delete(pending[0]);
  pending[1].handler();
  await settleCheckout();
  assert.equal(page.get('kg-payment-production-code').textContent, 'synthetic-code');
  assert.equal(page.get('kg-payment-production-confirm-panel').hidden, true);
  assert.equal(page.timers.size, 0);
  assert.equal(page.intervals.size, 0);
});

test('manual confirmation can return the license immediately without scheduling another read', async () => {
  const order = productionOrder();
  const transport = fakeFetch((url, options) => {
    if (url.endsWith('/create-order')) return jsonResponse(order);
    const status = JSON.parse(options.body).manualConfirm ? 'DELIVERED' : 'PENDING';
    return jsonResponse({
      orderId: order.orderId, mode: order.mode, status,
      licenseCode: status === 'DELIVERED' ? 'synthetic-code' : null,
      licenseValidUntilUtc: status === 'DELIVERED' ? '2027-01-01T00:00:00Z' : null,
    });
  });
  const page = await checkoutPage(transport);
  page.open();
  page.buy();
  await settleCheckout();
  page.confirm();
  await settleCheckout();
  assert.equal(transport.calls.length, 3);
  assert.equal(page.get('kg-payment-production-code').textContent, 'synthetic-code');
  assert.equal(page.timers.size, 0);
  assert.equal(page.intervals.size, 0);
});

test('uncertain checkout never retries automatically and explicit retry keeps the same key', async () => {
  const transport = fakeFetch(() => { throw Error('offline'); });
  const page = await checkoutPage(transport);
  page.open();
  page.buy();
  await settleCheckout();
  assert.equal(transport.calls.length, 1);
  assert.equal(page.timers.size, 0);
  assert.equal(page.get('kg-payment-production-create').disabled, false);
  assert.equal(page.get('kg-payment-production-status').textContent, '下单结果待确认');
  page.close();
  page.open();
  assert.equal(transport.calls.length, 1);
  page.buy();
  await settleCheckout();
  assert.equal(transport.calls.length, 2);
  assert.equal(transport.calls[0].options.body, transport.calls[1].options.body);
});

test('checkout closed explains the sales gate and stops repeat submissions on the same page', async () => {
  const transport = fakeFetch(() => jsonResponse({ code: 'CHECKOUT_CLOSED' }, { ok: false, status: 503 }));
  const page = await checkoutPage(transport);
  page.open();
  page.buy();
  await settleCheckout();
  assert.equal(page.get('kg-payment-production-status').textContent, '在线购买尚未开放');
  assert.equal(page.get('kg-payment-production-create').disabled, true);
  page.close();
  page.open();
  page.buy();
  assert.equal(transport.calls.length, 1);
  assert.equal(page.timers.size, 0);
});

test('closing the payment dialog aborts the current query and clears scheduled reads', async () => {
  let querySignal;
  const transport = fakeFetch((url, options) => {
    if (url.endsWith('/create-order')) return jsonResponse(productionOrder());
    querySignal = options.signal;
    return new Promise((resolve, reject) => querySignal.addEventListener('abort', () => reject(querySignal.reason), { once: true }));
  });
  const page = await checkoutPage(transport);
  page.open();
  page.buy();
  await settleCheckout();
  assert.ok(querySignal && !querySignal.aborted);
  page.close();
  await settleCheckout();
  assert.equal(querySignal.aborted, true);
  assert.equal(page.timers.size, 0);
  assert.equal(page.intervals.size, 0);
  assert.equal(page.get('kg-payment-production-progress').hidden, true);
  assert.equal(transport.calls.length, 2);
  page.leave();
  assert.equal(page.get('kg-payment-production-create').disabled, false);
});

test('an idle second tab adds no queries and a timed-out checkout stops its timers', async () => {
  const order = productionOrder();
  const transport = fakeFetch(url => jsonResponse(url.endsWith('/create-order') ? order : {
    orderId: order.orderId, mode: order.mode, status: 'PENDING',
  }));
  const first = await checkoutPage(transport);
  first.open();
  first.buy();
  await settleCheckout();
  const second = await checkoutPage(transport);
  second.open();
  assert.equal(second.timers.size, 0);
  assert.equal(transport.calls.length, 2);
  const deadline = [...first.timers.entries()].find(([, timer]) => timer.ms > 10_000);
  assert.ok(deadline);
  first.timers.delete(deadline[0]);
  deadline[1].handler();
  assert.equal(first.timers.size, 0);
  assert.equal(first.get('kg-payment-production-progress').hidden, true);
  assert.equal(first.get('kg-payment-production-create').disabled, false);
  assert.equal(first.get('kg-payment-production-qr').getAttribute('src'), null);
  assert.equal(transport.calls.length, 2);
});
