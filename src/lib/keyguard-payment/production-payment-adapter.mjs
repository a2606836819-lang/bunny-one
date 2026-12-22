export const PRODUCTION_API_BASE = 'https://bunny-10e3q3nv.maozi.io/kg-pay-v1';
const REQUEST_TIMEOUT_MS = 15000;
const STATUS_TIMEOUT_MS = 22000;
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
  const code = typeof body?.code === 'string' ? body.code : nested;
  return typeof code === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(code.trim()) ? code.trim().toUpperCase() : '';
}

async function readJson(response) {
  try { const text = await response.text(); return text ? JSON.parse(text) : null; } catch { return null; }
}

function isHttpsUrl(value) {
  if (typeof value !== 'string' || value.length > 600000) return false;
  try { return new URL(value).protocol === 'https:'; } catch { return false; }
}
function optionalHttpsUrl(value) { return value == null || value === '' || isHttpsUrl(value); }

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
  const qrCode = body?.qrCode ?? '';
  const payUrl = body?.payUrl ?? '';
  const fail = () => { throw new ProductionPaymentError('INVALID_CREATE_RESPONSE', credentials); };
  if (!body || typeof body !== 'object' || !ORDER_ID.test(credentials.orderId) || !TOKEN.test(credentials.token)
    || !optionalHttpsUrl(qrCode) || !optionalHttpsUrl(payUrl) || (!qrCode && !payUrl) || body.signatureVerified !== true
    || !['PENDING', 'PAID', 'DELIVERED'].includes(body.status)
    || !['ACCEPTANCE', 'LIVE'].includes(body.mode)
    || body.amountFen !== (body.mode === 'ACCEPTANCE' ? 1 : 680)
    || (body.qrCodeExpiresAtUtc != null && !isCanonicalUtcTimestamp(body.qrCodeExpiresAtUtc))) fail();
  return { orderId: credentials.orderId, token: credentials.token, qrCode, payUrl,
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
    mode: body.mode, licenseCode, licenseValidUntilUtc: deadline,
    manualCheck: ['NOT_FOUND', 'THROTTLED', 'UNAVAILABLE'].includes(body.manualCheck) ? body.manualCheck : '' };
}

export function createProductionPaymentAdapter({ fetchFn = globalThis.fetch, apiBase = PRODUCTION_API_BASE } = {}) {
  if (typeof fetchFn !== 'function') throw new TypeError('fetchFn must be a function');
  const base = new URL(apiBase);
  if (base.protocol !== 'https:') throw new TypeError('API must use HTTPS');
  const endpoint = base.origin + base.pathname.replace(/\/$/, '');
  const request = async (path, payload, fallbackCode, signal, timeoutMs = REQUEST_TIMEOUT_MS) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchFn(`${endpoint}${path}`, { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), cache: 'no-store',
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal });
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
        const response = await fetchFn(`${endpoint}/api/health`, { method: 'GET', cache: 'no-store',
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
    async createOrder({ idempotencyKey, signal } = {}) {
      if (typeof idempotencyKey !== 'string' || !IDEMPOTENCY_KEY.test(idempotencyKey)) throw new ProductionPaymentError('INVALID_IDEMPOTENCY_KEY');
      const { response, body } = await request('/api/web/create-order', { idempotencyKey }, 'CREATE_UNCERTAIN', signal);
      const code = errorCode(body);
      if (!response.ok || code) throw new ProductionPaymentError(code || 'CREATE_UNCERTAIN', {
        orderId: typeof body?.orderId === 'string' ? body.orderId : '', token: typeof body?.token === 'string' ? body.token : '' });
      if (!body) throw new ProductionPaymentError('CREATE_UNCERTAIN');
      return validateCreate(body);
    },
    async getOrderStatus({ orderId, token, mode, signal, manualConfirm = false } = {}) {
      if (!ORDER_ID.test(orderId || '') || !TOKEN.test(token || '') || !['ACCEPTANCE', 'LIVE'].includes(mode)) throw new ProductionPaymentError('INVALID_ORDER_RESPONSE');
      const payload = manualConfirm ? { orderId, token, manualConfirm: true } : { orderId, token };
      const { response, body } = await request('/api/web/order', payload, 'NETWORK_ERROR', signal, STATUS_TIMEOUT_MS);
      const code = errorCode(body);
      if (!response.ok || code) throw new ProductionPaymentError(code || 'NETWORK_ERROR');
      if (!body) throw new ProductionPaymentError('INVALID_ORDER_RESPONSE');
      return validateStatus(body, orderId, mode);
    },
  });
}
