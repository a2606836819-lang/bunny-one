# KG-WEB-007｜网站下单幂等与发行包接入准备

日期：2026-12-03  
状态：前端接入准备完成；等待支付模块新版 API 地址及 KG-REL-004 发行批准。

## 目标与边界

保留现有 KeyGuard 产品页、购买弹窗和显式支付测试入口。普通购买仍走微信咨询；本次不开放正式收款、不发布未批准发行包、不推送、不部署。

## 下单幂等请求

测试下单 `POST /api/web/create-order` 请求 JSON：

```json
{"idempotencyKey":"<64 位小写十六进制字符>"}
```

`idempotencyKey` 由浏览器 Web Crypto 生成 32 个随机字节，首次请求前写入 `sessionStorage`。刷新后只允许沿用相同键，不自动重试、不切换接口入口。订单查询仍使用原订单号和查询凭证；临时联调口令不会写入存储。

现有两个测试接口地址保留原值，配置 `idempotentOrderRetry: false`。支付请求可以继续用于原有显式测试入口，但在新版 API 地址及幂等契约尚未确认前，遇到下单结果不明时会阻止重复提交。接入新 Worker 时，支付模块负责人需提供地址；确认其幂等键持久化及同键返回原订单行为后，再更新 `WEB_TEST_ENDPOINTS` 的 URL 和 `idempotentOrderRetry: true`。幂等键应按支付环境隔离，服务端需约束同一环境内唯一，并保证网关结果不确定时不再次创建网关订单。

## 授权有效截止时间

订单查询成功响应新增：

```json
{"licenseValidUntilUtc":"2026-12-03T08:30:00.000Z"}
```

该值为 UTC ISO-8601 时间。收到交付码时，网站严格校验其 UTC 格式及实际日历时间，在测试交付区显示本地时间和原 UTC 值。支付配置 `requiresLicenseDeadline` 可为新版接口启用“已交付且返回激活码时必须有合法截止时间”校验。当前旧测试端点保持 `false`，避免假设尚未部署的接口响应能力。

截止时间只展示支付后端返回值；网页不自行推算授权窗口。动态码交付仍是测试流程，界面继续注明模拟授权不可用于正式激活。

## 发行 ZIP 接入闸门

`src/lib/keyguard-release.mjs` 仍保持原候选发行配置及 `downloadApproved: false`。本轮不把候选 ZIP 复制至 `public/downloads`，不更改产品页版本、下载地址、文件大小或 SHA-256。

获得 KG-REL-004 发行验收批准后，执行者才可：

1. 按正式验收记录核对发行 ZIP 文件名、字节数及 SHA-256。
2. 将批准文件复制到 `public/downloads/keyguard/`。
3. 同步更新 `keyguardRelease` 的版本、文件名、下载路径、大小、SHA-256、发行状态和审批说明。
4. 将 `downloadApproved` 设为 `true` 并运行完整网站测试，确认 HTML 链接和构建产物哈希一致。
5. 另行取得负责人部署批准后再发布网站。

不得从候选包文件名推断正式版状态；包的接入和网站部署是两个独立批准点。

## 本次改动

- `src/lib/keyguard-payment/payment-config.mjs`：记录幂等重试与截止时间契约能力；旧端点标记为未确认。
- `src/lib/keyguard-payment/payment-flow.mjs`：生成、保存、恢复及清理幂等键；兼容既有 schema 1 测试订单会话。
- `src/lib/keyguard-payment/web-test-adapter.mjs`：下单传递幂等键；读取并校验 `licenseValidUntilUtc`。
- `src/components/KeyGuardPaymentModal.astro`：保留测试入口，安全显示截止时间，并阻止对未确认支持幂等的旧入口重复提交。
- `tests/unit/keyguard-payment.test.mjs`：新增幂等键、会话恢复、截止时间及旧端点能力测试。

## 测试结果

- `npm test`：Astro 静态生产构建成功；单元及静态回归测试 46 项通过、0 项失败。
- `npm run test:e2e`：尝试运行，但当前工程没有安装 Playwright CLI，命令在启动阶段以“playwright is not recognized”退出；未启动浏览器，也未安装新依赖。
- `git diff --check`：通过。

## 未完成及验收边界

- 新版支付 Worker 地址、部署状态及实际幂等 API 行为待支付模块提供；本地 mock 单测不能代替线上契约联调。
- KG-REL-004 正式发行批准尚未提供，故正式下载链接、版本、文件大小和 SHA-256 未更改。
- 浏览器 E2E 未实际执行（项目未安装 Playwright）；未真实付款、未使用真实授权码、未构建发行包、未部署网站。
