import { TEST_ORDER_ATTEMPT_KEY, TEST_ORDER_SESSION_KEY, TEST_POLL_WINDOW_MS, findWebTestEndpoint } from './payment-config.mjs';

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
  [PAYMENT_STATES.CREATING]: [PAYMENT_STATES.IDLE, PAYMENT_STATES.QR, PAYMENT_STATES.CONFIRMING, PAYMENT_STATES.EXPIRED, PAYMENT_STATES.ERROR, PAYMENT_STATES.UNAVAILABLE],
  [PAYMENT_STATES.QR]: [PAYMENT_STATES.CONFIRMING, PAYMENT_STATES.PAID_PENDING_DELIVERY, PAYMENT_STATES.EXPIRED, PAYMENT_STATES.ERROR],
  [PAYMENT_STATES.CONFIRMING]: [PAYMENT_STATES.PAID_PENDING_DELIVERY, PAYMENT_STATES.EXPIRED, PAYMENT_STATES.ERROR],
  [PAYMENT_STATES.PAID_PENDING_DELIVERY]: [PAYMENT_STATES.DELIVERED, PAYMENT_STATES.EXPIRED, PAYMENT_STATES.ERROR],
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

// 重新确认创建结果只可复用原幂等键；不得悄悄生成第二笔订单。
export function canCreatePaymentOrder(state) {
  return state === PAYMENT_STATES.IDLE;
}

const IDEMPOTENCY_KEY_PATTERN = /^[a-f0-9]{64}$/;

export function createIdempotencyKey(cryptoApi = globalThis.crypto) {
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error('SECURE_RANDOM_UNAVAILABLE');
  }
  const bytes = cryptoApi.getRandomValues(new Uint8Array(32));
  if (!(bytes instanceof Uint8Array) || bytes.length !== 32) {
    throw new Error('SECURE_RANDOM_UNAVAILABLE');
  }
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function isIdempotencyKey(value) {
  return typeof value === 'string' && IDEMPOTENCY_KEY_PATTERN.test(value);
}

export function saveTestOrderAttempt(storage, attempt) {
  if (!storage || !findWebTestEndpoint(attempt?.endpointId) || !isIdempotencyKey(attempt?.idempotencyKey)) return false;
  try {
    storage.setItem(TEST_ORDER_ATTEMPT_KEY, JSON.stringify({
      schema: 1,
      endpointId: attempt.endpointId,
      idempotencyKey: attempt.idempotencyKey,
    }));
    return true;
  } catch {
    return false;
  }
}

export function restoreTestOrderAttempt(storage) {
  if (!storage) return null;
  try {
    const value = JSON.parse(storage.getItem(TEST_ORDER_ATTEMPT_KEY) || 'null');
    if (value?.schema !== 1 || !findWebTestEndpoint(value.endpointId)
      || !isIdempotencyKey(value.idempotencyKey)) return null;
    return { schema: 1, endpointId: value.endpointId, idempotencyKey: value.idempotencyKey };
  } catch {
    return null;
  }
}

export function clearTestOrderAttempt(storage) {
  try { storage?.removeItem(TEST_ORDER_ATTEMPT_KEY); } catch { /* 页面仍可继续工作 */ }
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

  const tick = async (allowStopped = false) => {
    if (inFlight || (timer === null && !allowStopped)) return false;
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
    pollNow: () => tick(true),
    get running() { return timer !== null; },
  });
}

export function productionPollIntervalMs(elapsedMs) {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return 3000;
  if (elapsedMs < 30_000) return 3000;
  if (elapsedMs < 120_000) return 5000;
  if (elapsedMs < 300_000) return 10_000;
  return 0;
}

/** Single-flight, elapsed-time polling for production orders; stop() cancels the next scheduled read. */
export function createElapsedSingleFlightPoller(poll, {
  intervalForElapsed = productionPollIntervalMs,
  nowFn = Date.now,
  startAtFn = nowFn,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  onError = () => {},
} = {}) {
  let timer = null;
  let running = false;
  let inFlight = false;
  let startedAt = 0;

  const schedule = () => {
    if (!running || timer !== null) return;
    const delay = intervalForElapsed(nowFn() - startedAt);
    if (!Number.isFinite(delay) || delay <= 0) { running = false; return; }
    timer = setTimeoutFn(() => { timer = null; void tick(); }, delay);
  };

  const tick = async (allowStopped = false) => {
    if (!running && !allowStopped) return false;
    if (inFlight) { schedule(); return false; }
    inFlight = true;
    try { await poll(); return true; }
    catch (error) { onError(error); return false; }
    finally { inFlight = false; schedule(); }
  };

  return Object.freeze({
    start() {
      if (running) return false;
      running = true;
      startedAt = startAtFn();
      schedule();
      return true;
    },
    stop() {
      if (!running && timer === null) return false;
      running = false;
      if (timer !== null) clearTimeoutFn(timer);
      timer = null;
      return true;
    },
    pollNow: () => tick(true),
    get running() { return running; },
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

function isSessionText(value, maxLength) {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength;
}

// 仅保存订单号、查询凭证和入口；口令与授权码不进入会话存储。
export function saveTestOrderSession(storage, session) {
  if (!storage || session?.kind !== 'web-test' || !findWebTestEndpoint(session.endpointId)) return false;
  if (!isSessionText(session.orderId, 256) || !isSessionText(session.token, 4096)
    || !Number.isFinite(session.createdAt) || session.createdAt <= 0
    || (session.idempotencyKey != null && !isIdempotencyKey(session.idempotencyKey))) return false;
  try {
    storage.setItem(TEST_ORDER_SESSION_KEY, JSON.stringify({
      schema: 2,
      kind: 'web-test',
      orderId: session.orderId,
      token: session.token,
      endpointId: session.endpointId,
      createdAt: session.createdAt,
      reviewRequired: session.reviewRequired === true,
      ...(isIdempotencyKey(session.idempotencyKey) ? { idempotencyKey: session.idempotencyKey } : {}),
    }));
    return true;
  } catch {
    return false;
  }
}

export function restoreTestOrderSession(storage) {
  if (!storage) return null;
  try {
    const value = JSON.parse(storage.getItem(TEST_ORDER_SESSION_KEY) || 'null');
    if (![1, 2].includes(value?.schema) || value?.kind !== 'web-test'
      || !findWebTestEndpoint(value.endpointId)
      || !isSessionText(value.orderId, 256) || !isSessionText(value.token, 4096)
      || !Number.isFinite(value.createdAt) || value.createdAt <= 0
      || (value.schema === 2 && !isIdempotencyKey(value.idempotencyKey))
      || (value.idempotencyKey != null && !isIdempotencyKey(value.idempotencyKey))) return null;
    return {
      schema: value.schema,
      kind: 'web-test',
      orderId: value.orderId,
      token: value.token,
      endpointId: value.endpointId,
      createdAt: value.createdAt,
      reviewRequired: value.reviewRequired === true,
      ...(isIdempotencyKey(value.idempotencyKey) ? { idempotencyKey: value.idempotencyKey } : {}),
    };
  } catch {
    return null;
  }
}

export function clearTestOrderSession(storage) {
  try { storage?.removeItem(TEST_ORDER_SESSION_KEY); } catch { /* 关闭弹窗不依赖会话存储 */ }
}

export function isActivePaymentState(state) {
  return [PAYMENT_STATES.QR, PAYMENT_STATES.CONFIRMING, PAYMENT_STATES.PAID_PENDING_DELIVERY].includes(state);
}

export function classifyTestOrderStatus(status, licenseCode) {
  const normalized = typeof status === 'string' ? status.trim().toUpperCase() : '';
  if (normalized === 'DELIVERED') return licenseCode ? 'delivered' : 'paid-pending';
  if (normalized === 'PAID') return 'paid-pending';
  if (['EXPIRED', 'CLOSED', 'CANCELLED', 'CANCELED', 'FAILED', 'REFUNDED'].includes(normalized)) return 'expired';
  return 'pending';
}

export function autoPollingRemainingMs(createdAt, now = Date.now(), windowMs = TEST_POLL_WINDOW_MS) {
  if (!Number.isFinite(createdAt) || !Number.isFinite(now) || !Number.isFinite(windowMs)) return 0;
  return Math.max(0, createdAt + windowMs - now);
}
