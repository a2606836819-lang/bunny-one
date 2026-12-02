# KG-WEB-004｜支付联调验收前最小修复

- 执行日期：2026-12-02（Asia/Shanghai）
- 执行权限：L1 · 后台开发
- 状态：最小修复完成，自动化测试通过；**未访问真实支付接口、未创建订单、未读取真实联调口令、未部署**。
- 基线：KG-WEB-003 提交 `2d41a05`。

## 修改内容

### 1. 测试模式精确匹配 `PAYMENT_TEST`

`src/lib/keyguard-payment/payment-config.mjs`：

```js
export const TEST_MODE_VALUE = 'PAYMENT_TEST';

export function isExpectedTestMode(mode) {
  return mode === TEST_MODE_VALUE;
}
```

创建和查询响应都通过该函数校验。`web-test`、`sandbox`、`not-test`、`test`、大小写变体、前后空格变体均不再接受。

### 2. 测试数据更新

- `webTestOrder()` 默认响应改为 `mode: 'PAYMENT_TEST'`。
- 创建与查询测试夹具全部切换为 `PAYMENT_TEST`。
- 新增拒绝 `web-test`、`sandbox`、`not-test`、`PAYMENT_TEST ` 等非契约模式的断言。
- 查询响应使用非 `PAYMENT_TEST` 模式时返回 `INVALID_ORDER_RESPONSE`。

### 3. PENDING / PAID 的 `licenseCode: null`

- 适配器继续将 `null`/`undefined` 归一化为空字符串。
- 新增直接测试，同时覆盖 `PENDING` 与 `PAID`：
  - 查询请求成功；
  - 返回 `licenseCode === ''`；
  - 分类分别为 `pending` 与 `paid-pending`；
  - 两者都不会进入交付或过期终止分支。

### 4. localhost / 非白名单来源仅预览

`payment-config.mjs` 新增：

```js
export const TEST_PAGE_ORIGINS = [
  'https://bunny-10e3q3nv.maozi.io',
  'https://bunny-one-by-one.vercel.app',
];

export function isAllowedTestOrigin(origin) {
  return typeof origin === 'string' && TEST_PAGE_ORIGINS.includes(origin);
}
```

联调弹窗在非允许来源显示“当前环境仅供界面预览”，真实订单创建按钮禁用；`createTestOrder()` 内部也有同样的来源守卫：

```js
testCreateButton.disabled = formDisabled || !testOriginAllowed;
```

来源只做精确匹配，协议、端口、尾斜杠或大小写不一致均视为未授权。非白名单来源只显示界面预览：不创建订单，也不恢复或查询真实测试订单，不发送任何创建/查询请求。

### 5. 异常提示区分

- `ORIGIN_DENIED`：说明页面来源未获支付测试授权，`localhost` 仅供预览。
- `TEST_ACCESS_DENIED`：说明临时口令不正确或已失效，需重新输入，页面不会因此创建订单。
- `CREATE_UNCERTAIN`：说明下单结果不确定、可能已产生订单，禁止重复付款或重新下单，需联系负责人核实。

`ORIGIN_DENIED`、`TEST_ACCESS_DENIED` 等明确拒绝类错误不会进入可恢复订单流程；带有效订单凭证的不确定响应仍会保存并查询原订单。

### 6. 原订单恢复与禁止自动重下单

- 允许来源保留 `sessionStorage` 恢复、3 秒轮询、single-flight、5 分钟窗口和“继续查询原订单”。
- 非白名单来源不恢复旧会话，不启动轮询，也不发送订单查询请求。
- 未增加任何自动重试或自动切换入口路径。
- 创建入口仍只在 `IDLE` 状态可用。

### 7. 联调标题

联调模式下弹窗标题动态显示：

```text
KeyGuard 支付联调 · ¥0.01 测试交易
```

普通模式仍为“购买 KeyGuard · ¥6.8”；测试面板继续注明正式商品售价为 ¥6.80，避免与 0.01 元测试交易混淆。

### 8. KG-HO-WEB-004 补充确认

支付项目确认：正常响应 `mode` 均为 `PAYMENT_TEST`；`localhost` 仅允许 Mock 与界面预览；错误响应不保证包含 `mode`；同意本轮全部最小修复。据此补充回归：

- 保持 `isExpectedTestMode()` 严格相等判断；正常响应缺失 `mode`、`mode: null`、空字符串及非字符串值时均拒绝。
- 错误响应先按 HTTP 状态与业务错误码处理，再校验成功响应契约；`403 ORIGIN_DENIED`、HTTP 200 业务错误 `TEST_ACCESS_DENIED`、`500` 无错误码和 `404 ORDER_NOT_FOUND` 均不会误报 `INVALID_TEST_RESPONSE` 或 `INVALID_ORDER_RESPONSE`。
- 查询成功响应缺失 `mode` 时返回 `INVALID_ORDER_RESPONSE`。
- 上述错误响应不触发重试、入口切换或新订单创建。

### 9. D1 核查与 localhost 收口

支付项目完成 D1 实际核查，确认此前 localhost 联调失败未产生订单、未占用库存。本轮据此完成 localhost 收口：

- 非白名单来源即使存在旧测试会话，也不恢复订单、不启动轮询、不发送查询请求，只显示“仅供界面预览”。
- 创建入口在按钮禁用之外仍有提交守卫，未授权来源不会触达创建接口。
- 静态回归锁定恢复、轮询、查询和创建四条路径的来源限制。
- 未修改支付后端、D1、CORS 或库存；剩余一份模拟授权库存未使用，保留给负责人最终验收。

## 修改文件

- `src/lib/keyguard-payment/payment-config.mjs`
- `src/components/KeyGuardPaymentModal.astro`
- `tests/unit/keyguard-payment.test.mjs`
- `tests/static/site-static.test.mjs`
- `docs/keyguard-commerce-api-plan.md`
- `docs/commerce/KG-WEB-003.md`
- `docs/commerce/KG-WEB-004.md`
- `CHANGELOG.md`
- `public/styles/learning-logs.css`（构建脚本重新生成）

未修改 `src/lib/keyguard-payment/web-test-adapter.mjs`：它已通过 `isExpectedTestMode()` 自动继承精确匹配。未修改支付后端、CORS、Cloudflare Workers、D1 或虎皮椒配置。

## 自动化测试

执行 `npm test`：

- Astro 生产构建成功，4 个页面。
- Node 测试：**38 项通过，0 项失败**（KG-WEB-003 为 34 项，本轮共新增 4 项）。
- 新增测试：
  1. `PENDING`/`PAID` + `licenseCode: null` 直接查询与分类。
  2. 允许来源白名单及 localhost/协议/尾斜杠拒绝。
  3. `ORIGIN_DENIED`、`TEST_ACCESS_DENIED`、`CREATE_UNCERTAIN` 提示互不相同。
  4. 错误响应不含 `mode` 时按 HTTP 状态与业务错误码处理，正常响应缺失或非 `PAYMENT_TEST` 模式时拒绝。
- 既有恢复、轮询、禁止重复创建、0.01 元金额、签名、二维码及生产构建隔离测试继续通过。
- 未进行浏览器视觉或交互测试；未访问真实接口。

## 未执行

- 未访问真实支付接口，未创建真实订单，未扫码付款。
- 未读取临时联调口令或支付密钥。
- 未推送、未部署。
- 真实支付联调通过与否仍未确认，等待负责人部署验收。

## 独立 Git 提交

- 代码与文档提交：`dbff472`。
- KG-HO-WEB-004 补充测试提交：`c09f8f3`。
- D1 核查与 localhost 收口提交：`2d71e5d`。
- 本记录随后仅补记提交编号，代码不再变化。
