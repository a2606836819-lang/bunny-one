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

来源只做精确匹配，协议、端口、尾斜杠或大小写不一致均视为未授权。查询恢复逻辑不变；限制目标是禁止在该环境创建新订单。

### 5. 异常提示区分

- `ORIGIN_DENIED`：说明页面来源未获支付测试授权，`localhost` 仅供预览。
- `TEST_ACCESS_DENIED`：说明临时口令不正确或已失效，需重新输入，页面不会因此创建订单。
- `CREATE_UNCERTAIN`：说明下单结果不确定、可能已产生订单，禁止重复付款或重新下单，需联系负责人核实。

`ORIGIN_DENIED`、`TEST_ACCESS_DENIED` 等明确拒绝类错误不会进入可恢复订单流程；带有效订单凭证的不确定响应仍会保存并查询原订单。

### 6. 原订单恢复与禁止自动重下单

- 保留 `sessionStorage` 恢复、3 秒轮询、single-flight、5 分钟窗口和“继续查询原订单”。
- 未增加任何自动重试或自动切换入口路径。
- 创建入口仍只在 `IDLE` 状态可用。

### 7. 联调标题

联调模式下弹窗标题动态显示：

```text
KeyGuard 支付联调 · ¥0.01 测试交易
```

普通模式仍为“购买 KeyGuard · ¥6.8”；测试面板继续注明正式商品售价为 ¥6.80，避免与 0.01 元测试交易混淆。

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
- Node 测试：**37 项通过，0 项失败**（KG-WEB-003 为 34 项，本轮新增 3 项）。
- 新增测试：
  1. `PENDING`/`PAID` + `licenseCode: null` 直接查询与分类。
  2. 允许来源白名单及 localhost/协议/尾斜杠拒绝。
  3. `ORIGIN_DENIED`、`TEST_ACCESS_DENIED`、`CREATE_UNCERTAIN` 提示互不相同。
- 既有恢复、轮询、禁止重复创建、0.01 元金额、签名、二维码及生产构建隔离测试继续通过。
- 未进行浏览器视觉或交互测试；未访问真实接口。

## 未执行

- 未访问真实支付接口，未创建真实订单，未扫码付款。
- 未读取临时联调口令或支付密钥。
- 未推送、未部署。
- 真实支付联调通过与否仍未确认，等待负责人部署验收。

## 独立 Git 提交

- 代码与文档提交：`dbff472`。
- 本记录随后仅补记提交编号，代码不再变化。
