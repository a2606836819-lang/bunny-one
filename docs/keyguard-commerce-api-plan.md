# KeyGuard 商业支付接口说明

> **当前状态（2026-12-02，KG-WEB-003）**：网站前端已按 Northstar Pay V0.4.0 网站测试接口完成集成与离线自动化测试。正式在线支付仍未开放；本轮未访问真实接口、未创建真实订单、未部署、未执行真实付款验收。后端 Worker、D1、虎皮椒、CORS 与来源校验均未修改。

## 当前接口契约

### 创建测试订单

```text
POST /api/web/create-order
Content-Type: application/json
Authorization: Bearer <WEB_TEST_KEY>
Body: {}
```

响应字段：`orderId`、`token`、`qrCode`、`status`、`signatureVerified`、`amountFen`、`mode`。

前端接受条件：

- `orderId`、`token` 为非空字符串；
- `qrCode` 为 `data:image/...` 或 HTTPS 图片地址；
- `status` 非空；
- `amountFen === 1`；
- `mode` 必须精确等于 `PAYMENT_TEST`，不接受 `web-test`、`sandbox`、`not-test` 或其他大小写/空格变体；
- `signatureVerified === true`。

### 查询测试订单

```text
POST /api/web/order
Content-Type: application/json
Body: {"orderId":"<orderId>","token":"<token>"}
```

查询不发送 `WEB_TEST_KEY`，也不发送 `Authorization`。响应字段：`orderId`、`status`、`mode`、`licenseCode`、`source`；前端要求返回的 `orderId` 与请求一致，且 `mode` 必须精确等于 `PAYMENT_TEST`。`licenseCode` 为 `null` 时按空授权码处理，`PENDING`、`PAID` 会继续查询原订单。

错误响应不保证包含 `mode`。客户端先处理 HTTP 状态和业务错误码，仅对成功响应校验上述字段；错误响应不会触发重试、入口切换或新订单创建。

### 固定入口

| ID | 地址 |
|---|---|
| `primary` | `https://bunny-10e3q3nv.maozi.io` |
| `backup` | `https://keyguard-pay-test.a2606836819.workers.dev` |

入口由负责人显式选择；创建失败后前端不自动切换入口、不自动重试。当前允许来源为 `https://bunny-10e3q3nv.maozi.io` 和 `https://bunny-one-by-one.vercel.app`；`localhost` 不在白名单内。页面来源未获允许时只显示“仅供界面预览”，禁用真实订单创建按钮，并且不恢复旧会话、不轮询、不发送订单查询请求，避免在本地误触真实联调流程。

帽子云静态托管对带查询字符串的页面返回 404，因此联调入口同时支持同页 hash：`/keyguard/product/#kg-payment-test=1`。Vercel 可使用 `/keyguard/product/?kg-payment-test=1`，两种入口只影响前端模式选择，不改变来源白名单或支付接口契约。

## 三种运行模式

| 模式 | 进入方式 | 行为 |
|---|---|---|
| 普通产品模式 | 正常访问产品页 | 显示 ¥6.80 正式售价和“在线支付尚未接入”，不发送支付请求 |
| 开发 Mock | 开发环境加 `?kg-payment-mock=1` | 本地模拟交互，不产生真实订单，生产构建不包含 Mock 数据 |
| 真实支付联调 | 显式加 `?kg-payment-test=1`，或恢复当前标签页已有测试订单 | 0.01 元真实微信测试交易，交付模拟授权码；必须输入临时口令才能新建订单 |

真实联调不是默认模式。普通访客不会看到可用的联调流程。进入联调模式后，弹窗标题显示“KeyGuard 支付联调 · ¥0.01 测试交易”，与正式 ¥6.80 商品售价明确区分。

## 客户端安全边界

- `WEB_TEST_KEY` 只作为创建请求的 Bearer 口令，仅存在于当前页面内存；不写入源码、环境变量、LocalStorage、sessionStorage、URL、日志或构建产物。
- 口令输入使用遮蔽框，提交后立即清空；刷新恢复不需要口令，但新建订单必须重新输入。
- `ORIGIN_DENIED`、`TEST_ACCESS_DENIED` 与 `CREATE_UNCERTAIN` 使用不同提示：分别说明来源未授权、口令错误/失效、下单结果不确定，避免把不同异常混为一类。
- 测试订单的 `sessionStorage` 仅保存订单号、查询 token、入口 ID、创建时间和异常复核标记，不保存口令或授权码。
- 自动查询每 3 秒一次，single-flight，自动窗口最长 5 分钟；超时只暂停自动查询，允许手动继续查询原订单。
- 网络错误、查询超时、付款确认延迟或 `CREATE_UNCERTAIN` 均不得触发自动重新下单；有订单号与 token 时保留并查询原订单，缺少凭证时提示联系负责人。
- 授权码仅在 `DELIVERED` 且非空时展示，并明确标记为“测试交付 · 非正式授权”。
- 关闭弹窗、页面切换和刷新均会停止轮询；刷新后通过已保存的订单凭证恢复查询。

## 前端文件

- `src/lib/keyguard-payment/payment-config.mjs`：入口白名单、金额、轮询参数、错误文案。
- `src/lib/keyguard-payment/web-test-adapter.mjs`：V0.4.0 创建/查询请求与响应校验。
- `src/lib/keyguard-payment/payment-flow.mjs`：状态机、轮询、会话恢复、状态分类。
- `src/components/KeyGuardPaymentModal.astro`：三模式界面与轮询生命周期。
- `src/lib/keyguard-payment/api-adapter.mjs`：KG-WEB-001 默认离线适配边界；保留，但弹窗的普通模式不再调用它。

详细交付记录见 `docs/commerce/KG-WEB-003.md`。

## 历史候选接口（KG-WEB-001 之前）

以下路径仅为早期规划记录，不是当前 V0.4.0 契约：

| 方法 | 路径 | 早期预期职责 |
|---|---|---|
| POST | `/api/v1/keyguard/orders` | 创建待支付订单 |
| GET | `/api/v1/keyguard/orders/{orderId}/status` | 查询订单状态 |
| GET | `/api/v1/keyguard/licenses/retrieve` | 经订单核验后取回授权材料 |
| GET | `/api/v1/keyguard/release/latest` | 获取正式版本元数据 |

## 待支付项目确认

1. 错误响应的统一字段结构，以及不确定结果是否总返回 `orderId`/`token`。
2. 测试库存/次数上限、限流策略和重置方式。
3. `mode` 的完整取值集合与测试/正式模式切换方案。
4. 二维码有效期、订单过期时间、`PAID` 到 `DELIVERED` 的预期延迟。
5. 模拟授权码格式、长度和有效期；空授权码的最终处理。
6. 两个入口是否共享同一订单存储，以及故障切换流程。
7. CORS、来源白名单和 `bunny-one-by-one.vercel.app` 的实际部署状态。
8. 真实付款验收的退款、对账和测试订单标识方案。
9. 联调通过后是否提供独立正式支付模式。

## 隐私边界

若未来正式接入购买、支付或订单查询，服务端可能处理完成交易所必要的订单标识、支付状态及用户主动提供的联系方式。上线前需由负责人确认并发布相应隐私说明；本轮未新增隐私数据处理。
