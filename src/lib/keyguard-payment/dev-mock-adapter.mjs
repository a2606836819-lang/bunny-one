import { PAYMENT_STATES, restoreDevPaymentSession, saveDevPaymentSession } from './payment-flow.mjs';

export const DEV_MOCK_STATUS_MESSAGES = Object.freeze({
  [PAYMENT_STATES.IDLE]: ['等待开始', '仅开发环境可启动本地模拟流程。'],
  [PAYMENT_STATES.CREATING]: ['正在创建测试订单…', '不会访问支付平台或创建真实订单。'],
  [PAYMENT_STATES.QR]: ['等待扫码付款（模拟）', '下方是标有 TEST ONLY 的占位框，不是二维码。'],
  [PAYMENT_STATES.CONFIRMING]: ['支付确认中（模拟）', '正在通过本地模拟适配器确认状态。'],
  [PAYMENT_STATES.PAID_PENDING_DELIVERY]: ['模拟付款已确认，等待授权交付', '展示交付等待状态；不会生成真实授权。'],
  [PAYMENT_STATES.DELIVERED]: ['模拟交付完成', '以下内容明确无效，不能用于激活 KeyGuard。'],
  [PAYMENT_STATES.EXPIRED]: ['模拟付款码已过期', '此模拟订单已锁定，不会自动重新创建或再次付款。'],
  [PAYMENT_STATES.ERROR]: ['模拟流程遇到异常', '请勿重复付款。真实购买仍请联系微信客服核实。'],
  [PAYMENT_STATES.UNAVAILABLE]: ['在线支付尚未接入', '没有发起网络请求或创建订单，请联系微信客服购买。'],
});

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