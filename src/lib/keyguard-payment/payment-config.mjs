export const TEST_ENTRY_PARAM = 'kg-payment-test';
export const TEST_ORDER_SESSION_KEY = 'keyguard.checkout.test.v1';
export const TEST_ORDER_AMOUNT_FEN = 1;
export const TEST_POLL_INTERVAL_MS = 3000;
export const TEST_POLL_WINDOW_MS = 5 * 60 * 1000;

export const WEB_TEST_ENDPOINTS = Object.freeze([
  Object.freeze({
    id: 'primary',
    label: '主入口',
    baseUrl: 'https://bunny-10e3q3nv.maozi.io',
  }),
  Object.freeze({
    id: 'backup',
    label: '备用 Worker',
    baseUrl: 'https://keyguard-pay-test.a2606836819.workers.dev',
  }),
]);

const TEST_MODE_TOKENS = new Set(['test', 'sandbox']);
const LIVE_MODE_TOKENS = new Set(['live', 'prod', 'production']);

export function findWebTestEndpoint(endpointId) {
  return WEB_TEST_ENDPOINTS.find((endpoint) => endpoint.id === endpointId) || null;
}

export function isExpectedTestMode(mode) {
  if (typeof mode !== 'string' || !mode.trim()) return false;
  const tokens = mode.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return tokens.some((token) => TEST_MODE_TOKENS.has(token))
    && !tokens.some((token) => LIVE_MODE_TOKENS.has(token));
}

export const TEST_ERROR_MESSAGES = Object.freeze({
  MISSING_TEST_KEY: '请输入负责人提供的临时联调口令。',
  ORIGIN_DENIED: '当前页面来源不在支付测试白名单内，本地 localhost 无法进行真实联调。',
  TEST_ACCESS_DENIED: '临时联调口令无效或已失效，请刷新页面后重新输入。',
  NOT_CONFIGURED: '支付测试接口尚未完成配置，请联系负责人。',
  STOCK_OR_TEST_LIMIT: '测试库存或测试次数已达上限，请稍后联系负责人。',
  CREATE_UNCERTAIN: '下单结果不确定。请勿重复付款或重新下单，先联系负责人核实。',
  ORDER_NOT_FOUND: '未找到原测试订单，请核对订单信息并联系负责人。',
  INTERNAL_ERROR: '支付测试接口暂时异常，订单不会被自动关闭；请稍后继续查询。',
  NETWORK_ERROR: '网络异常，暂时无法确认订单状态。请勿重复付款，稍后继续查询。',
  INVALID_TEST_RESPONSE: '接口返回不符合 0.01 元测试契约，已停止展示付款码。',
  INVALID_ORDER_RESPONSE: '订单查询响应异常，已停止自动查询并保留原订单信息。',
});

export function testErrorMessage(code) {
  return TEST_ERROR_MESSAGES[code] || '支付联调接口返回未知错误，请保留订单信息并联系负责人。';
}
