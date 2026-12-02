const unavailable = Object.freeze({ status: 'unavailable', reason: 'payment-interface-not-configured' });

// 只定义内部适配边界，不包含最终 URL、HTTP 字段或支付平台参数。
// 接口冻结前，默认实现不会发起网络请求，也不会创建订单。
export function createPaymentApiAdapter(transport = null) {
  const invoke = (method) => async (...args) => {
    if (typeof transport?.[method] !== 'function') return unavailable;
    return transport[method](...args);
  };

  return Object.freeze({
    createOrder: invoke('createOrder'),
    getOrderStatus: invoke('getOrderStatus'),
    deliverLicense: invoke('deliverLicense'),
  });
}