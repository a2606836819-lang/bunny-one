export const PRODUCTION_API_BASE = 'https://keyguard-pay-v1.a2606836819.workers.dev';
export const PRODUCTION_ORDER_SESSION_KEY = 'keyguard.checkout.production.v1';
export const PRODUCTION_ORDER_ATTEMPT_KEY = 'keyguard.checkout.production.attempt.v1';
export const PRODUCTION_ORDER_HISTORY_KEY = 'keyguard.checkout.production.history.v1';
const REQUEST_TIMEOUT_MS = 15000;
const ORDER_ID = /^KGPROD[0-9a-f]{24}$/;
const TOKEN = /^[0-9a-f]{64}$/;
const IDEMPOTENCY_KEY = /^[0-9a-f]{64}$/;

export class ProductionPaymentError extends Error {
  constructor(code, { orderId = '', token = '', cause } = {}) {
    super(code, cause ? { cause } : undefined);
    this.name = 'ProductionPaymentError';
    this.code = code;
    this.orderId = orderId;
    this.token = token;
  }
}

function errorCode(body) {
  const nested = body?.error && typeof body.error === 'object' ? body.error.code : body?.error;
  const code = typeof nested === 'string' ? nested : body?.code;
  return typeof code === 'string' ? code.trim().toUpperCase() : '';
}

async function readJson(response) {
  try { const text = await response.text(); return text ? JSON.parse(text) : null; } catch { return null; }
}

function isHttpsUrl(value) {
  if (typeof value !== 'string' || value.length > 600000) return false;
  try { return new URL(value).protocol === 'https:'; } catch { return false; }
}

export function isCanonicalUtcTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return false;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return false;
  const fraction = value.match(/\.(\d{1,3})Z$/);
  const canonical = fraction ? value.replace(/\.(\d{1,3})Z$/, (_, digits) => `.${digits.padEnd(3, '0')}Z`) : value.replace(/Z$/, '.000Z');
  return new Date(time).toISOString() === canonical;
}

function validateCreate(body) {
  const credentials = { orderId: typeof body?.orderId === 'string' ? body.orderId : '', token: typeof body?.token === 'string' ? body.token : '' };
  const fail = () => { throw new ProductionPaymentError('INVALID_CREATE_RESPONSE', credentials); };
  if (!body || typeof body !== 'object' || !ORDER_ID.test(credentials.orderId) || !TOKEN.test(credentials.token)
    || !isHttpsUrl(body.qrCode) || !isHttpsUrl(body.payUrl) || body.signatureVerified !== true
    || !['PENDING', 'PAID', 'DELIVERED'].includes(body.status)
    || !['ACCEPTANCE', 'LIVE'].includes(body.mode)
    || body.amountFen !== (body.mode === 'ACCEPTANCE' ? 1 : 680)
    || (body.qrCodeExpiresAtUtc != null && !isCanonicalUtcTimestamp(body.qrCodeExpiresAtUtc))) fail();
  return { orderId: credentials.orderId, token: credentials.token, qrCode: body.qrCode, payUrl: body.payUrl,
    qrCodeExpiresAtUtc: body.qrCodeExpiresAtUtc || '', status: body.status, mode: body.mode, amountFen: body.amountFen, signatureVerified: true };
}

function validateStatus(body, expectedOrderId, expectedMode) {
  if (!body || typeof body !== 'object' || body.orderId !== expectedOrderId || !ORDER_ID.test(body.orderId)
    || !['ACCEPTANCE', 'LIVE'].includes(body.mode) || body.mode !== expectedMode
    || !['PENDING', 'PAID', 'DELIVERED', 'EXPIRED', 'CLOSED', 'CANCELLED', 'CANCELED', 'FAILED', 'REFUNDED'].includes(body.status)) {
    throw new ProductionPaymentError('INVALID_ORDER_RESPONSE');
  }
  const licenseCode = body.licenseCode == null ? '' : body.licenseCode;
  const deadline = body.licenseValidUntilUtc == null ? '' : body.licenseValidUntilUtc;
  if (typeof licenseCode !== 'string' || licenseCode.length > 8192
    || (body.status === 'DELIVERED' && (!licenseCode || !isCanonicalUtcTimestamp(deadline)))
    || (deadline && !isCanonicalUtcTimestamp(deadline))) throw new ProductionPaymentError('INVALID_ORDER_RESPONSE');
  return { orderId: body.orderId, status: body.status, deliveryStatus: body.deliveryStatus || '',
    mode: body.mode, licenseCode, licenseValidUntilUtc: deadline };
}

export function createProductionPaymentAdapter({ fetchFn = globalThis.fetch, apiBase = PRODUCTION_API_BASE } = {}) {
  if (typeof fetchFn !== 'function') throw new TypeError('fetchFn must be a function');
  const base = new URL(apiBase);
  if (base.protocol !== 'https:') throw new TypeError('API must use HTTPS');
  const request = async (path, payload, fallbackCode) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetchFn(`${base.origin}${path}`, { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), cache: 'no-store',
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal });
      const body = await readJson(response);
      return { response, body };
    } catch (cause) { throw new ProductionPaymentError(fallbackCode, { cause }); }
    finally { clearTimeout(timeout); }
  };
  return Object.freeze({
    async getHealth() {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        const response = await fetchFn(`${base.origin}/api/health`, { method: 'GET', cache: 'no-store',
          credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal });
        const body = await readJson(response);
        if (!response.ok || body?.environment !== 'production'
          || !['CLOSED', 'ACCEPTANCE', 'LIVE'].includes(body?.salesMode)
          || typeof body?.checkoutOpen !== 'boolean') throw new ProductionPaymentError('HEALTH_UNAVAILABLE');
        return { salesMode: body.salesMode, checkoutOpen: body.checkoutOpen };
      } catch (cause) {
        if (cause instanceof ProductionPaymentError) throw cause;
        throw new ProductionPaymentError('HEALTH_UNAVAILABLE', { cause });
      } finally { clearTimeout(timeout); }
    },
    async createOrder({ idempotencyKey } = {}) {
      if (typeof idempotencyKey !== 'string' || !IDEMPOTENCY_KEY.test(idempotencyKey)) throw new ProductionPaymentError('INVALID_IDEMPOTENCY_KEY');
      const { response, body } = await request('/api/web/create-order', { idempotencyKey }, 'CREATE_UNCERTAIN');
      const code = errorCode(body);
      if (!response.ok || code) throw new ProductionPaymentError(code || 'CREATE_UNCERTAIN', {
        orderId: typeof body?.orderId === 'string' ? body.orderId : '', token: typeof body?.token === 'string' ? body.token : '' });
      if (!body) throw new ProductionPaymentError('CREATE_UNCERTAIN');
      return validateCreate(body);
    },
    async getOrderStatus({ orderId, token, mode } = {}) {
      if (!ORDER_ID.test(orderId || '') || !TOKEN.test(token || '') || !['ACCEPTANCE', 'LIVE'].includes(mode)) throw new ProductionPaymentError('INVALID_ORDER_RESPONSE');
      const { response, body } = await request('/api/web/order', { orderId, token }, 'NETWORK_ERROR');
      const code = errorCode(body);
      if (!response.ok || code) throw new ProductionPaymentError(code || 'NETWORK_ERROR');
      if (!body) throw new ProductionPaymentError('INVALID_ORDER_RESPONSE');
      return validateStatus(body, orderId, mode);
    },
  });
}

export function saveProductionOrderAttempt(storage, attempt) {
  if (!storage || !IDEMPOTENCY_KEY.test(attempt?.idempotencyKey || '')) return false;
  try { storage.setItem(PRODUCTION_ORDER_ATTEMPT_KEY, JSON.stringify({ schema: 1, idempotencyKey: attempt.idempotencyKey })); return true; }
  catch { return false; }
}
export function restoreProductionOrderAttempt(storage) {
  try { const value = JSON.parse(storage?.getItem(PRODUCTION_ORDER_ATTEMPT_KEY) || 'null');
    return value?.schema === 1 && IDEMPOTENCY_KEY.test(value.idempotencyKey || '') ? { idempotencyKey: value.idempotencyKey } : null; }
  catch { return null; }
}
export function clearProductionOrderAttempt(storage) { try { storage?.removeItem(PRODUCTION_ORDER_ATTEMPT_KEY); } catch {} }

const SESSION_STATUSES = ['PENDING', 'PAID', 'DELIVERED', 'EXPIRED', 'CLOSED', 'CANCELLED', 'CANCELED', 'FAILED', 'REFUNDED'];
function validSession(session) {
  return ORDER_ID.test(session?.orderId || '') && TOKEN.test(session?.token || '')
    && IDEMPOTENCY_KEY.test(session?.idempotencyKey || '') && ['ACCEPTANCE', 'LIVE'].includes(session?.mode)
    && session.amountFen === (session.mode === 'ACCEPTANCE' ? 1 : 680) && isHttpsUrl(session.qrCode) && isHttpsUrl(session.payUrl)
    && Number.isFinite(session.createdAt) && SESSION_STATUSES.includes(session.status)
    && (!session.qrCodeExpiresAtUtc || isCanonicalUtcTimestamp(session.qrCodeExpiresAtUtc));
}
function storedSession(session) {
  return { orderId: session.orderId, token: session.token, idempotencyKey: session.idempotencyKey, mode: session.mode,
    amountFen: session.amountFen, qrCode: session.qrCode, payUrl: session.payUrl, qrCodeExpiresAtUtc: session.qrCodeExpiresAtUtc || '',
    status: session.status, deliveryStatus: session.deliveryStatus || '', createdAt: session.createdAt };
}
export function restoreProductionOrderHistory(storage) {
  try {
    const value = JSON.parse(storage?.getItem(PRODUCTION_ORDER_HISTORY_KEY) || 'null');
    if (value?.schema !== 1 || !Array.isArray(value.orders)) return [];
    return value.orders.filter(validSession).map(storedSession);
  } catch { return []; }
}
export function saveProductionOrderHistorySession(storage, session) {
  if (!storage || !validSession(session)) return false;
  try {
    const orders = restoreProductionOrderHistory(storage).filter(item => item.orderId !== session.orderId);
    orders.push(storedSession(session));
    storage.setItem(PRODUCTION_ORDER_HISTORY_KEY, JSON.stringify({ schema: 1, orders }));
    return true;
  } catch { return false; }
}

export function saveProductionOrderSession(storage, session) {
  if (!storage || !ORDER_ID.test(session?.orderId || '') || !TOKEN.test(session?.token || '')
    || !IDEMPOTENCY_KEY.test(session?.idempotencyKey || '') || !['ACCEPTANCE', 'LIVE'].includes(session?.mode)
    || session.amountFen !== (session.mode === 'ACCEPTANCE' ? 1 : 680) || !isHttpsUrl(session.qrCode) || !isHttpsUrl(session.payUrl)
    || !Number.isFinite(session.createdAt) || !['PENDING', 'PAID', 'DELIVERED', 'EXPIRED', 'CLOSED', 'CANCELLED', 'CANCELED', 'FAILED', 'REFUNDED'].includes(session.status)
    || (session.qrCodeExpiresAtUtc && !isCanonicalUtcTimestamp(session.qrCodeExpiresAtUtc))) return false;
  try {
    const savedHistory = saveProductionOrderHistorySession(storage, session);
    storage.setItem(PRODUCTION_ORDER_SESSION_KEY, JSON.stringify({ schema: 1, ...storedSession(session) }));
    return savedHistory;
  }
  catch { return false; }
}
export function restoreProductionOrderSession(storage) {
  try { const value = JSON.parse(storage?.getItem(PRODUCTION_ORDER_SESSION_KEY) || 'null');
    if (value?.schema !== 1 || !ORDER_ID.test(value.orderId || '') || !TOKEN.test(value.token || '')
      || !IDEMPOTENCY_KEY.test(value.idempotencyKey || '') || !['ACCEPTANCE', 'LIVE'].includes(value.mode)
      || value.amountFen !== (value.mode === 'ACCEPTANCE' ? 1 : 680) || !isHttpsUrl(value.qrCode) || !isHttpsUrl(value.payUrl)
      || !Number.isFinite(value.createdAt) || !['PENDING', 'PAID', 'DELIVERED', 'EXPIRED', 'CLOSED', 'CANCELLED', 'CANCELED', 'FAILED', 'REFUNDED'].includes(value.status)
      || (value.qrCodeExpiresAtUtc && !isCanonicalUtcTimestamp(value.qrCodeExpiresAtUtc))) return null;
    return { orderId: value.orderId, token: value.token, idempotencyKey: value.idempotencyKey,
      mode: value.mode, amountFen: value.amountFen, qrCode: value.qrCode, payUrl: value.payUrl, qrCodeExpiresAtUtc: value.qrCodeExpiresAtUtc || '', status: value.status, deliveryStatus: value.deliveryStatus || '', createdAt: value.createdAt };
  } catch { return null; }
}
export function clearProductionOrderSession(storage) { try { storage?.removeItem(PRODUCTION_ORDER_SESSION_KEY); } catch {} }
