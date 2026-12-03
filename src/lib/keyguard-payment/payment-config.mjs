export const TEST_ENTRY_PARAM = 'kg-payment-test';
export const TEST_ORDER_SESSION_KEY = 'keyguard.checkout.test.v1';
export const TEST_ORDER_ATTEMPT_KEY = 'keyguard.checkout.test.attempt.v1';
export const TEST_ORDER_AMOUNT_FEN = 1;
export const TEST_POLL_INTERVAL_MS = 3000;
export const TEST_POLL_WINDOW_MS = 5 * 60 * 1000;

export const WEB_TEST_ENDPOINTS = Object.freeze([
  Object.freeze({
    id: 'primary',
    label: '主入口',
    baseUrl: 'https://bunny-10e3q3nv.maozi.io',
    idempotentOrderRetry: false,
    requiresLicenseDeadline: false,
  }),
  Object.freeze({
    id: 'backup',
    label: '备用 Worker',
    baseUrl: 'https://keyguard-pay-test.a2606836819.workers.dev',
    idempotentOrderRetry: false,
    requiresLicenseDeadline: false,
  }),
]);

export const TEST_MODE_VALUE = 'PAYMENT_TEST';

export const TEST_PAGE_ORIGINS = Object.freeze([
  'https://bunny-10e3q3nv.maozi.io',
  'https://bunny-one-by-one.vercel.app',
]);

export function findWebTestEndpoint(endpointId) {
  return WEB_TEST_ENDPOINTS.find((endpoint) => endpoint.id === endpointId) || null;
}

export function hasTestEntry(search, hash = '') {
  const query = new URLSearchParams(typeof search === 'string' ? search : '');
  if (query.get(TEST_ENTRY_PARAM) === '1') return true;
  const fragment = typeof hash === 'string' ? hash.replace(/^#/, '') : '';
  return fragment ? new URLSearchParams(fragment).get(TEST_ENTRY_PARAM) === '1' : false;
}

export function isExpectedTestMode(mode) {
  return mode === TEST_MODE_VALUE;
}

export function isAllowedTestOrigin(origin) {
  return typeof origin === 'string' && TEST_PAGE_ORIGINS.includes(origin);
}

export const TEST_ERROR_MESSAGES = Object.freeze({
  MISSING_TEST_KEY: '请输入负责人提供的临时联调口令。',
  ORIGIN_DENIED: '当前页面来源未获支付测试授权。请使用负责人允许的正式域名；localhost 仅供界面预览。',
  TEST_ACCESS_DENIED: '临时联调口令不正确或已失效。请重新输入负责人提供的口令，页面不会因此创建订单。',
  NOT_CONFIGURED: '支付测试接口尚未完成配置，请联系负责人。',
  STOCK_OR_TEST_LIMIT: '测试库存或测试次数已达上限，请稍后联系负责人。',
  CREATE_UNCERTAIN: '下单结果不确定，可能已产生订单。请勿重复付款或重新下单，需联系负责人核实。',
  ORDER_NOT_FOUND: '未找到原测试订单，请核对订单信息并联系负责人。',
  INTERNAL_ERROR: '支付测试接口暂时异常，订单不会被自动关闭；请稍后继续查询。',
  NETWORK_ERROR: '网络异常，暂时无法确认订单状态。请勿重复付款，稍后继续查询。',
  INVALID_TEST_RESPONSE: '接口返回不符合 0.01 元测试契约，已停止展示付款码。',
  INVALID_ORDER_RESPONSE: '订单查询响应异常，已停止自动查询并保留原订单信息。',
});

export function testErrorMessage(code) {
  return TEST_ERROR_MESSAGES[code] || '支付联调接口返回未知错误，请保留订单信息并联系负责人。';
}
