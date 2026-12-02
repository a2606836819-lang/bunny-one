# KG-WEB-001｜KeyGuard 现有产品页商业化集成

> **后续更新（2026-12-02）**：本任务的共享弹窗、状态机与 Mock 隔离成果已在 KG-WEB-003 中扩展为 V0.4.0 真实支付联调模式。以下“正式支付未接入”等描述为 KG-WEB-001 当时状态；当前实现与未部署状态以 `docs/commerce/KG-WEB-003.md` 为准。

- 执行日期：2026-12-02（Asia/Shanghai）
- 状态：前端支付体验与隔离 Mock 已实现；正式支付未接入；等待视觉验收及支付项目最终接口契约。
- 范围：只修改指定 Astro 网站项目；未访问真实 Worker、支付平台或浏览器；未部署。

## 结果

- 复用 KeyGuard 产品页原有的四个“微信联系购买”入口，统一打开一个响应式购买弹窗。
- 生产构建显示在线支付未接入，并提供微信联系购买；默认适配器不发送 HTTP 请求、不创建订单、不展示真实支付二维码、不生成真实授权材料。
- 开发环境只有显式使用 `?kg-payment-mock=1` 才加载 Mock。它以 TEST ONLY 占位图代替二维码，提供状态转换、异常模拟、模拟内容复制及当前标签页刷新恢复。
- Mock 标识 `KG-MOCK-` 不是客户端可用激活码；Production build 测试会扫描构建文件，拒绝输出 Mock 标识、假付款内容或开发控件。
- 订单创建只允许 idle 状态，创建中防重；单定时器 single-flight 轮询；关闭弹窗会停止轮询。异常后不提供直接重复付款操作，提示先通过微信核实。
- API 适配器仅定义前端调用边界，不定义请求/响应字段、后端 URL、支付平台参数或订单 ID 格式。现有计划接口保持候选状态。

## 修改文件

- `src/components/KeyGuardProduct.astro`：给现有购买入口添加弹窗触发属性并引入共享弹窗。
- `src/components/KeyGuardPaymentModal.astro`：新增购买弹窗、生产微信兜底及开发态流程交互。
- `src/lib/keyguard-payment/api-adapter.mjs`：新增默认离线适配边界与未来注入传输层的接口位置。
- `src/lib/keyguard-payment/payment-flow.mjs`：状态转换、防重复创建、single-flight 轮询和仅开发会话存取。
- `src/lib/keyguard-payment/dev-mock-adapter.mjs`：隔离模拟订单、过期、状态查询、网络/交付异常及无效模拟授权值。
- `tests/unit/keyguard-payment.test.mjs`：新增授权适配器、状态机、重复创建/轮询、恢复及异常测试。
- `tests/static/site-static.test.mjs`：新增生产构建 Mock 隔离及微信回退检查。
- `package.json`：将新增单元测试纳入 `npm test`。
- `docs/keyguard-commerce-api-plan.md`：更新当前支付前端边界，保留候选接口而不冻结字段。
- `docs/commerce/KG-WEB-001.md`：记录本任务范围、实现和待交付信息。
- `CHANGELOG.md`：追加任务记录。

## 待接口项目提供

1. 冻结的创建订单、状态查询、授权交付请求/响应契约及版本兼容方式。
2. 后端支付通知验签、重复通知幂等、客户端状态查询与交付凭证核验方案。
3. 订单恢复所需的安全身份凭证或查询方式；不得仅凭浏览器可伪造的订单号交付授权。
4. 正式回调/支付平台配置及隐私说明；这些均不属于本工作单实施范围。

## 验证

- `npm test`：通过。Astro 生产构建成功；Node 测试 24 项通过、0 项失败（含现有计算器及站点静态检查，以及 9 项支付流程测试）。
- `node --check`：3 个新增运行模块及支付单元测试语法检查通过。
- `git diff --check`：通过。
- 生产产物扫描：确认产品页与 `dist` 中的 HTML/JS/MJS/CSS/JSON 不含 Mock 激活码、不可付款标识、模拟支付按钮或开发参数。
- 桌面/移动端视觉和交互浏览器测试、支付平台与真实 Worker：按权限限制未操作、未验证；需后续视觉验收及真实接口联调。
- 发布与部署：未执行。
