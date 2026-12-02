export const PAYMENT_STATES = Object.freeze({
  IDLE: 'idle',
  CREATING: 'creating',
  QR: 'qr',
  CONFIRMING: 'confirming',
  PAID_PENDING_DELIVERY: 'paid-pending-delivery',
  DELIVERED: 'delivered',
  EXPIRED: 'expired',
  ERROR: 'error',
  UNAVAILABLE: 'unavailable',
});

const TRANSITIONS = Object.freeze({
  [PAYMENT_STATES.IDLE]: [PAYMENT_STATES.CREATING, PAYMENT_STATES.UNAVAILABLE],
  [PAYMENT_STATES.CREATING]: [PAYMENT_STATES.QR, PAYMENT_STATES.EXPIRED, PAYMENT_STATES.ERROR, PAYMENT_STATES.UNAVAILABLE],
  [PAYMENT_STATES.QR]: [PAYMENT_STATES.CONFIRMING, PAYMENT_STATES.EXPIRED, PAYMENT_STATES.ERROR],
  [PAYMENT_STATES.CONFIRMING]: [PAYMENT_STATES.PAID_PENDING_DELIVERY, PAYMENT_STATES.EXPIRED, PAYMENT_STATES.ERROR],
  [PAYMENT_STATES.PAID_PENDING_DELIVERY]: [PAYMENT_STATES.DELIVERED, PAYMENT_STATES.ERROR],
  [PAYMENT_STATES.DELIVERED]: [],
  [PAYMENT_STATES.EXPIRED]: [],
  [PAYMENT_STATES.ERROR]: [],
  [PAYMENT_STATES.UNAVAILABLE]: [],
});

const DEV_SESSION_KEY = 'keyguard.checkout.mock.v1';
const DEV_SESSION_STATES = new Set([
  PAYMENT_STATES.QR,
  PAYMENT_STATES.CONFIRMING,
  PAYMENT_STATES.PAID_PENDING_DELIVERY,
  PAYMENT_STATES.DELIVERED,
  PAYMENT_STATES.EXPIRED,
  PAYMENT_STATES.ERROR,
]);

export function transitionPaymentState(current, next) {
  if (!TRANSITIONS[current]?.includes(next)) {
    throw new Error(`Invalid payment transition: ${current} -> ${next}`);
  }
  return next;
}

// 一笔会话只允许创建一个订单；出错后应先向客服核实，不能直接重新付款。
export function canCreatePaymentOrder(state) {
  return state === PAYMENT_STATES.IDLE;
}

// 单定时器 + single-flight，防止菜单重复打开或慢请求造成并行轮询。
export function createSingleFlightPoller(poll, {
  intervalMs = 1500,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  onError = () => {},
} = {}) {
  let timer = null;
  let inFlight = false;

  const tick = async () => {
    if (timer === null || inFlight) return false;
    inFlight = true;
    try {
      await poll();
      return true;
    } catch (error) {
      onError(error);
      return false;
    } finally {
      inFlight = false;
    }
  };

  return Object.freeze({
    start() {
      if (timer !== null) return false;
      timer = setIntervalFn(() => { void tick(); }, intervalMs);
      return true;
    },
    stop() {
      if (timer === null) return false;
      clearIntervalFn(timer);
      timer = null;
      return true;
    },
    pollNow: tick,
    get running() { return timer !== null; },
  });
}

// 仅测试模拟流程使用 sessionStorage；不保存付款凭证或授权码。
export function saveDevPaymentSession(storage, session) {
  if (!storage || session?.kind !== 'mock' || !DEV_SESSION_STATES.has(session.state)) return false;
  try {
    storage.setItem(DEV_SESSION_KEY, JSON.stringify({
      schema: 1,
      kind: 'mock',
      orderId: session.orderId,
      state: session.state,
      expiresAt: session.expiresAt,
    }));
    return true;
  } catch {
    return false;
  }
}

export function restoreDevPaymentSession(storage, now = Date.now()) {
  if (!storage) return null;
  try {
    const value = JSON.parse(storage.getItem(DEV_SESSION_KEY) || 'null');
    if (value?.schema !== 1 || value?.kind !== 'mock' || typeof value.orderId !== 'string'
      || !value.orderId.startsWith('KG-MOCK-') || !DEV_SESSION_STATES.has(value.state)
      || !Number.isFinite(value.expiresAt)) return null;
    if (value.expiresAt <= now && [PAYMENT_STATES.QR, PAYMENT_STATES.CONFIRMING].includes(value.state)) {
      return { ...value, state: PAYMENT_STATES.EXPIRED };
    }
    return value;
  } catch {
    return null;
  }
}

export function clearDevPaymentSession(storage) {
  try { storage?.removeItem(DEV_SESSION_KEY); } catch { /* 存储不可用时仍可关闭弹窗 */ }
}