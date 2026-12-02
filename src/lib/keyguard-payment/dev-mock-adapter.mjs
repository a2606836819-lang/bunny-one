import { PAYMENT_STATES, restoreDevPaymentSession, saveDevPaymentSession } from './payment-flow.mjs';

// 只能由 DEV + 显式调试参数动态加载。所有标识均为模拟数据，不是订单、二维码或可用授权码。
export function createDevMockPaymentAdapter({ storage, now = () => Date.now() } = {}) {
  let record = restoreDevPaymentSession(storage, now());
  let networkFailure = false;
  let deliveryFailure = false;
  let createCount = 0;

  const persist = () => saveDevPaymentSession(storage, record);
  const ensureOrder = (orderId) => {
    if (!record || record.orderId !== orderId) throw new Error('MOCK_ORDER_NOT_FOUND');
  };

  return Object.freeze({
    async createOrder() {
      if (record) return { status: 'existing-mock-order', order: { ...record } };
      createCount += 1;
      record = {
        kind: 'mock',
        orderId: `KG-MOCK-${now()}`,
        state: PAYMENT_STATES.QR,
        expiresAt: now() + 5 * 60 * 1000,
        paymentData: 'MOCK_ONLY_NOT_PAYABLE',
      };
      persist();
      return { status: 'mock-created', order: { ...record } };
    },
    async getOrderStatus(orderId) {
      ensureOrder(orderId);
      if (networkFailure) throw new Error('MOCK_NETWORK_FAILURE');
      if (record.expiresAt <= now() && record.state === PAYMENT_STATES.QR) {
        record = { ...record, state: PAYMENT_STATES.EXPIRED };
        persist();
      }
      return { status: record.state === PAYMENT_STATES.CONFIRMING || record.state === PAYMENT_STATES.PAID_PENDING_DELIVERY
        || record.state === PAYMENT_STATES.DELIVERED ? 'paid' : record.state };
    },
    async deliverLicense(orderId) {
      ensureOrder(orderId);
      if (deliveryFailure) throw new Error('MOCK_DELIVERY_FAILURE');
      if (![PAYMENT_STATES.CONFIRMING, PAYMENT_STATES.PAID_PENDING_DELIVERY].includes(record.state)) {
        throw new Error('MOCK_ORDER_NOT_PAID');
      }
      record = { ...record, state: PAYMENT_STATES.DELIVERED };
      persist();
      return { status: 'mock-delivered', activationCode: 'KG-MOCK-NOT-A-REAL-LICENSE' };
    },
    markPaid(orderId) {
      ensureOrder(orderId);
      if (record.state !== PAYMENT_STATES.QR) throw new Error('MOCK_ORDER_NOT_PAYABLE');
      record = { ...record, state: PAYMENT_STATES.CONFIRMING };
      persist();
    },
    markExpired(orderId) {
      ensureOrder(orderId);
      record = { ...record, state: PAYMENT_STATES.EXPIRED };
      persist();
    },
    simulateNetworkFailure() { networkFailure = true; },
    simulateDeliveryFailure() { deliveryFailure = true; },
    getSession() { return record ? { ...record } : null; },
    getActivationCode(orderId) {
      ensureOrder(orderId);
      return record.state === PAYMENT_STATES.DELIVERED ? 'KG-MOCK-NOT-A-REAL-LICENSE' : null;
    },
    getCreateCount() { return createCount; },
  });
}