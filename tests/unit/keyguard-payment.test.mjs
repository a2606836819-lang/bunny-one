import test from 'node:test';
import assert from 'node:assert/strict';
import { createPaymentApiAdapter } from '../../src/lib/keyguard-payment/api-adapter.mjs';
import {
  PAYMENT_STATES,
  canCreatePaymentOrder,
  clearDevPaymentSession,
  createSingleFlightPoller,
  restoreDevPaymentSession,
  saveDevPaymentSession,
  transitionPaymentState,
} from '../../src/lib/keyguard-payment/payment-flow.mjs';
import { createDevMockPaymentAdapter } from '../../src/lib/keyguard-payment/dev-mock-adapter.mjs';

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem(key) { return data.get(key) ?? null; },
    setItem(key, value) { data.set(key, String(value)); },
    removeItem(key) { data.delete(key); },
  };
}

test('production adapter stays offline and reports payment unavailable', async () => {
  const adapter = createPaymentApiAdapter();
  assert.deepEqual(await adapter.createOrder(), { status: 'unavailable', reason: 'payment-interface-not-configured' });
  assert.deepEqual(await adapter.getOrderStatus('opaque-context'), { status: 'unavailable', reason: 'payment-interface-not-configured' });
  assert.deepEqual(await adapter.deliverLicense('opaque-context'), { status: 'unavailable', reason: 'payment-interface-not-configured' });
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