import {
  TEST_ORDER_AMOUNT_FEN,
  findWebTestEndpoint,
  isExpectedTestMode,
} from './payment-config.mjs';

const REQUEST_TIMEOUT_MS = 15000;

export class WebTestApiError extends Error {
  constructor(code, { orderId = '', token = '', cause } = {}) {
    super(code, cause ? { cause } : undefined);
    this.name = 'WebTestApiError';
    this.code = code;
    this.orderId = orderId;
    this.token = token;
  }
}

function errorCodeFrom(body) {
  const nested = body?.error && typeof body.error === 'object' ? body.error.code : body?.error;
  const value = typeof nested === 'string' ? nested : body?.code;
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

function credentialsFrom(body) {
  return {
    orderId: typeof body?.orderId === 'string' ? body.orderId : '',
    token: typeof body?.token === 'string' ? body.token : '',
  };
}

async function readJson(response) {
  try {
    const text = await response.text();
    if (!text) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isText(value, maxLength) {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength;
}

function isQrCode(value) {
  return isText(value, 600000)
    && (/^data:image\/[a-z0-9.+-]+(?:;[^,]*)?,/i.test(value) || /^https:\/\//i.test(value));
}

function assertCreateOrder(body, endpointId) {
  const credentials = credentialsFrom(body);
  const fail = () => {
    throw new WebTestApiError('INVALID_TEST_RESPONSE', credentials);
  };
  if (!body || typeof body !== 'object') fail();
  if (!isText(body.orderId, 256) || !isText(body.token, 4096)) fail();
  if (!isQrCode(body.qrCode) || !isText(body.status, 32)) fail();
  if (body.amountFen !== TEST_ORDER_AMOUNT_FEN) fail();
  if (!isExpectedTestMode(body.mode)) fail();
  if (body.signatureVerified !== true) fail();
  return {
    orderId: body.orderId,
    token: body.token,
    qrCode: body.qrCode,
    status: body.status,
    signatureVerified: true,
    amountFen: body.amountFen,
    mode: body.mode,
    endpointId,
  };
}

function isUtcTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return false;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return false;
  const fractional = value.match(/\.(\d{1,3})Z$/);
  const canonical = fractional
    ? value.replace(/\.(\d{1,3})Z$/, (_, digits) => `.${digits.padEnd(3, '0')}Z`)
    : value.replace(/Z$/, '.000Z');
  return new Date(timestamp).toISOString() === canonical;
}

function assertOrderStatus(body, requestedOrderId, requiresLicenseDeadline) {
  if (!body || typeof body !== 'object') {
    throw new WebTestApiError('INVALID_ORDER_RESPONSE');
  }
  const licenseCode = body.licenseCode == null ? '' : body.licenseCode;
  const licenseValidUntilUtc = body.licenseValidUntilUtc == null ? '' : body.licenseValidUntilUtc;
  const deliveredWithCode = typeof body.status === 'string' && body.status.toUpperCase() === 'DELIVERED' && Boolean(licenseCode);
  if (body.orderId !== requestedOrderId || !isText(body.status, 32)
    || !isExpectedTestMode(body.mode) || typeof licenseCode !== 'string'
    || licenseCode.length > 8192 || (body.source != null && typeof body.source !== 'string')
    || (licenseValidUntilUtc !== '' && !isUtcTimestamp(licenseValidUntilUtc))
    || (deliveredWithCode && requiresLicenseDeadline && !isUtcTimestamp(licenseValidUntilUtc))) {
    throw new WebTestApiError('INVALID_ORDER_RESPONSE');
  }
  return {
    orderId: body.orderId,
    status: body.status,
    mode: body.mode,
    licenseCode,
    licenseValidUntilUtc,
    source: body.source || '',
  };
}

export function createWebTestPaymentAdapter({ fetchFn = globalThis.fetch, endpointResolver = findWebTestEndpoint } = {}) {
  if (typeof fetchFn !== 'function' || typeof endpointResolver !== 'function') {
    throw new TypeError('fetchFn must be a function');
  }

  const request = async (url, payload, headers, networkCode, signal) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetchFn(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
      });
      return { response, body: await readJson(response) };
    } catch (error) {
      throw new WebTestApiError(networkCode, { cause: error });
    } finally {
      clearTimeout(timeout);
    }
  };

  return Object.freeze({
    async createOrder({ passphrase, endpointId, idempotencyKey } = {}) {
      const endpoint = endpointResolver(endpointId);
      if (!endpoint) throw new WebTestApiError('NOT_CONFIGURED');
      const key = typeof passphrase === 'string' ? passphrase.trim() : '';
      if (!key || key.length > 4096 || /[\r\n]/.test(key)) {
        throw new WebTestApiError('MISSING_TEST_KEY');
      }

      if (typeof idempotencyKey !== 'string' || !/^[a-f0-9]{64}$/.test(idempotencyKey)) {
        throw new WebTestApiError('INVALID_IDEMPOTENCY_KEY');
      }

      const { response, body } = await request(
        `${endpoint.baseUrl}/api/web/create-order`,
        { idempotencyKey },
        {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        'CREATE_UNCERTAIN',
      );
      const code = errorCodeFrom(body);
      if (!response.ok || code) {
        const credentials = credentialsFrom(body);
        throw new WebTestApiError(code || 'INTERNAL_ERROR', credentials);
      }
      if (body === null) {
        throw new WebTestApiError('CREATE_UNCERTAIN');
      }
      return assertCreateOrder(body, endpoint.id);
    },

    async getOrderStatus({ orderId, token, endpointId, signal } = {}) {
      const endpoint = endpointResolver(endpointId);
      if (!endpoint || !isText(orderId, 256) || !isText(token, 4096)) {
        throw new WebTestApiError('INVALID_ORDER_RESPONSE');
      }

      const { response, body } = await request(
        `${endpoint.baseUrl}/api/web/order`,
        { orderId, token },
        { 'Content-Type': 'application/json' },
        'NETWORK_ERROR',
        signal,
      );
      const code = errorCodeFrom(body);
      if (!response.ok || code) {
        throw new WebTestApiError(code || 'INTERNAL_ERROR', credentialsFrom(body));
      }
      if (body === null) {
        throw new WebTestApiError('INVALID_ORDER_RESPONSE');
      }
      return assertOrderStatus(body, orderId, endpoint.requiresLicenseDeadline === true);
    },
  });
}
