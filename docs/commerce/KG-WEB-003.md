# KG-WEB-003｜KeyGuard V0.4.0 真实支付接口集成

> **后续更新（2026-12-02，KG-WEB-004）**：测试模式已收紧为精确 `PAYMENT_TEST`；非白名单来源仅显示界面预览并禁用创建按钮；联调标题、异常提示及 `licenseCode: null` 测试已补充。本文件保留 KG-WEB-003 当时的交付记录，当前行为以 `docs/commerce/KG-WEB-004.md` 为准。

- 执行日期：2026-12-02（Asia/Shanghai）
- 执行权限：L1 · 后台开发
- 状态：代码集成与离线自动化测试完成；**未访问真实支付接口、未创建真实订单、未部署、未执行真实付款验收**。
- 范围：仅修改本 Astro 网站项目；未修改 KeyGuard 客户端、Cloudflare Workers、D1、虎皮椒或代理配置。

## 1. 结果摘要

- 保留 KG-WEB-001 的共享购买弹窗与四类购买入口，不重做页面，不引入新依赖。
- 新增真实支付联调模式，严格使用 V0.4.0 网站测试接口契约，测试金额固定为 0.01 元。
- 普通产品模式继续显示 6.80 元正式售价和“在线支付尚未接入”，不发送任何支付请求。
- 开发 Mock 仍由 `import.meta.env.DEV` 与显式参数双重隔离，生产构建不包含 Mock 数据。
- 临时联调口令仅存在于当前页面内存和遮蔽输入框，创建请求结束后立即清空；不写入源码、环境变量、LocalStorage、sessionStorage、URL、日志或构建产物。
- `sessionStorage` 仅保存订单号、查询 token、入口 ID、创建时间和异常复核标记，不保存口令或授权码。
- 自动查询间隔 3 秒、单飞、最长 5 分钟；超时、网络异常和付款确认延迟都不会触发重新下单。
- 联调交付内容明确标注为“测试交付 · 非正式授权”。
- 已核对 KG-WEB-001 提交 `ebb7d5b` 的共享弹窗、四入口、状态机与 Mock 隔离成果；未发现独立的 KG-WEB-002 文档或实现，必要的 V0.4.0 接口适配合并进本轮 KG-WEB-003。
- 站点版本保持 v1.0.11，未因本轮未部署的代码集成而升级。

## 2. API Service 文件位置

| 文件 | 职责 |
|---|---|
| `src/lib/keyguard-payment/payment-config.mjs` | V0.4.0 入口白名单、测试金额、轮询参数、错误码文案与测试模式判定 |
| `src/lib/keyguard-payment/web-test-adapter.mjs` | 创建订单、查询订单、请求超时、响应契约校验及错误码封装 |
| `src/lib/keyguard-payment/payment-flow.mjs` | 支付状态机、单飞轮询、测试订单会话存取、状态分类与查询窗口计算 |
| `src/components/KeyGuardPaymentModal.astro` | 三模式切换、口令输入、二维码展示、轮询生命周期、恢复与复制交互 |
| `src/lib/keyguard-payment/dev-mock-adapter.mjs` | 原开发 Mock 适配器；Mock 状态文案随动态导入隔离 |
| `src/lib/keyguard-payment/api-adapter.mjs` | KG-WEB-001 默认离线适配边界，保留但不再由弹窗调用 |

### 固定入口

| ID | 地址 |
|---|---|
| `primary` | `https://bunny-10e3q3nv.maozi.io` |
| `backup` | `https://keyguard-pay-test.a2606836819.workers.dev` |

入口由用户在下拉框中显式选择；创建失败后不会自动切换入口，也不会自动重试。

### 实际请求契约

创建订单：

```text
POST /api/web/create-order
Content-Type: application/json
Authorization: Bearer <WEB_TEST_KEY>
Body: {}
```

响应校验：`orderId`、`token` 为非空字符串；`qrCode` 仅接受 `data:image/...` 或 `https://`；`status` 非空；`amountFen === 1`；`mode` 必须是测试模式；`signatureVerified === true`。

查询订单：

```text
POST /api/web/order
Content-Type: application/json
Body: {"orderId":"<orderId>","token":"<token>"}
```

查询请求不发送 `Authorization`，不发送 `WEB_TEST_KEY`。响应必须返回相同 `orderId`、测试模式、字符串 `licenseCode`；`source` 可选。所有请求使用 `cache: no-store`、`credentials: omit`、`redirect: error`、`referrer-policy: no-referrer` 和 15 秒超时。

## 3. 三种运行模式

### 普通产品模式（默认）

- 进入方式：正常访问 `/keyguard/product/`，不附加支付参数，本标签页也没有可恢复的测试订单。
- 行为：显示“在线支付尚未接入”、正式售价 ¥6.80 与“微信联系购买 · bunny1442”；不加载测试面板，不调用支付适配器，不创建订单。

### 开发 Mock 模式

- 进入方式：仅开发服务器下访问 `/keyguard/product/?kg-payment-mock=1`。
- 行为：动态加载本地 Mock；使用 TEST ONLY 占位框，不产生真实订单、不访问真实接口。生产构建不会包含 Mock 标识、模拟付款按钮或 `kg-payment-mock=1` 参数文案。

### 真实支付联调模式

- 进入方式：负责人显式访问 `/keyguard/product/?kg-payment-test=1` 后打开任一购买入口；或当前标签页已存在有效测试订单会话时刷新恢复。
- 行为：显示 0.01 元测试交易面板，必须输入临时联调口令才能创建订单。
- 边界：该模式不是默认模式；普通访客不会看到可用的联调流程。`localhost` 不在支付测试来源白名单，因此本地只能验证界面与离线流程，真实创建请求预计返回 `ORIGIN_DENIED`。

## 4. 临时口令与保存机制

- 口令输入使用 `type="password"`、`autocomplete="off"`、`autocapitalize="none"`、`spellcheck="false"`。
- 提交时从输入框读取并 `trim()`，随即清空输入框；口令只作为本次创建请求的 `Authorization` 头使用。
- 创建成功后不保存口令；新建订单必须重新输入。
- 刷新恢复只需已保存的订单号和查询 token，无需重新输入口令。
- 关闭弹窗、`pagehide` 都会清空口令输入并停止轮询。
- 测试订单会话键为 `keyguard.checkout.test.v1`，只保存 `schema`、`kind`、`orderId`、`token`、`endpointId`、`createdAt`、`reviewRequired`。
- 不使用 `LAB_PASSWORD`；项目源码、构建产物和测试中不存在 `WEB_TEST_KEY` 字面量或真实密钥。

## 5. 轮询与异常恢复

- 自动查询间隔 3 秒，由 single-flight 包装，同一时间最多一个查询请求。
- 自动查询窗口从订单创建时间起计算，最长 5 分钟；关闭弹窗、切换页面（`pagehide`）立即停止。
- `QR`、`CONFIRMING`、`PAID_PENDING_DELIVERY` 为活动状态；关闭后重新打开弹窗且仍处于活动状态时，按剩余窗口恢复自动查询。
- 5 分钟到期只暂停自动查询，不判定订单失败；显示“继续查询原订单”，允许手动查询任意次数。
- `PAID` 或 `DELIVERED` 但授权码为空：显示“付款已确认，等待测试交付”，继续查询，不重新下单。
- `DELIVERED` 且授权码非空：停止轮询，展示测试交付内容与复制按钮。
- `EXPIRED`、`CLOSED`、`CANCELLED`、`CANCELED`、`FAILED`、`REFUNDED`：停止自动查询并提示联系负责人，不自动重新下单。
- `NETWORK_ERROR` / `INTERNAL_ERROR`：暂停自动查询并保留原订单，可手动继续查询。
- `ORDER_NOT_FOUND` / `INVALID_ORDER_RESPONSE`：停止自动查询并保留订单信息。
- `CREATE_UNCERTAIN` 或其他带有效订单号与 token 的下单异常：保存返回凭证并继续查询原订单，绝不自动重新下单。
- 缺少订单号或 token 的不确定结果：只显示错误并提示联系负责人，不重新下单。
- 本地没有“失败后自动换入口”或“自动重试创建”的代码路径。

## 6. 自动化测试结果

执行命令：`npm test`

- Astro 生产构建：成功，生成 `/`、`/keyguard/`、`/keyguard/product/`、`/404.html` 共 4 个页面。
- Node 测试：34 项通过，0 项失败。
- 覆盖范围：原有计算器与站点静态检查；V0.4.0 创建/查询请求契约；Authorization 只用于创建；测试金额、模式、签名与二维码校验；无自动回退或重试；`CREATE_UNCERTAIN` 凭证保留；sessionStorage 不含口令/授权码；状态分类；5 分钟窗口；停止后手动查询；新状态转换。
- 生产产物扫描：未发现 `TEST ONLY`、`MOCK_ONLY_NOT_PAYABLE`、`KG-MOCK-NOT-A-REAL-LICENSE`、`模拟扫码付款`、`kg-payment-mock=1`、`WEB_TEST_KEY`、`LAB_PASSWORD` 或明显 Bearer 密钥。
- `git diff --check`：通过（仅 Git 的 LF/CRLF 提示）。
- 未执行浏览器自动化、截图、录屏、真实接口请求或真实付款。

## 7. 本地预览操作说明

```bash
npm install
npm run dev
```

1. 普通模式：打开 `http://localhost:4321/keyguard/product/`，确认购买弹窗只显示“在线支付尚未接入”和微信购买入口。
2. Mock 模式：打开 `http://localhost:4321/keyguard/product/?kg-payment-mock=1`，验证隔离模拟流程。
3. 联调界面：打开 `http://localhost:4321/keyguard/product/?kg-payment-test=1`，可检查口令输入、入口选择、0.01 元文案与隐藏状态；由于 localhost 不在来源白名单，请勿在本地输入真实联调口令或尝试真实付款。
4. 构建检查：`npm run build` 后检查 `dist/keyguard/product/index.html` 不含 Mock 内容或密钥。

## 8. 真实联调部署步骤（需负责人另行授权）

1. 负责人先确认支付项目已允许当前正式来源：
   - `https://bunny-10e3q3nv.maozi.io`
   - `https://bunny-one-by-one.vercel.app`
2. 确认 Cloudflare Workers 已配置 `WEB_TEST_KEY`、正确回调/查询逻辑、0.01 元测试商品及测试库存；本任务未读取或修改这些配置。
3. 在获得明确部署授权后，执行项目既有部署流程；本轮不执行推送或部署。
4. 使用上述白名单域名打开 `/keyguard/product/?kg-payment-test=1`，打开购买弹窗并输入负责人提供的临时口令。
5. 创建订单后核对：真实微信二维码、金额 ¥0.01、签名通过提示、测试交付标识。
6. 完成一次 0.01 元真实付款，验证 `PAID` 待交付、`DELIVERED` 授权码展示、复制、刷新恢复、5 分钟窗口与继续查询。
7. 记录订单号、时间、结果与异常；测试授权码仅用于联调，不得作为正式客户授权。
8. 若出现 `CREATE_UNCERTAIN`，保留订单号和 token 并查询原订单，不得重新下单。

**在上述验收完成前，不得宣布真实支付联调已经通过。**

## 9. 待支付项目确认的问题

1. 创建接口错误的真实响应结构是否统一为 `error` 或 `code` 字段，`orderId`/`token` 是否总在不确定结果中返回。
2. 测试库存/次数上限的判定与重置方式，以及 `STOCK_OR_TEST_LIMIT` 后是否允许再次创建。
3. `mode` 的实际取值集合，以及是否可能返回未经约定的新模式。
4. `qrCode` 是否始终为 `data:image/...` 或 HTTPS 图片；二维码有效期与订单过期时间。
5. 查询接口的限流策略、`PAID` 到 `DELIVERED` 的预期延迟及授权码为空时的处理。
6. 模拟授权码格式、长度、有效期，以及是否可能包含特殊字符影响复制展示。
7. 两个入口是否指向同一后端数据；故障切换是否由负责人手工选择，而非前端自动回退。
8. 生产来源白名单与 CORS 的最终配置，以及 `bunny-one-by-one.vercel.app` 的部署状态。
9. 真实付款验收的金额上限、退款方式、测试订单标识与对账方式。
10. 是否需要在联调通过后提供独立的正式支付模式，而非直接复用当前测试入口。

## 10. 修改文件清单

- `src/components/KeyGuardPaymentModal.astro`
- `src/lib/keyguard-payment/payment-config.mjs`（新增）
- `src/lib/keyguard-payment/web-test-adapter.mjs`（新增）
- `src/lib/keyguard-payment/payment-flow.mjs`
- `src/lib/keyguard-payment/dev-mock-adapter.mjs`
- `tests/unit/keyguard-payment.test.mjs`
- `tests/static/site-static.test.mjs`
- `public/styles/learning-logs.css`（构建脚本重新生成）
- `docs/commerce/KG-WEB-003.md`（新增）
- `docs/commerce/KG-WEB-001.md`
- `docs/keyguard-commerce-api-plan.md`
- `CHANGELOG.md`
- 未修改 `package.json`，未安装或升级依赖。

## 11. 独立 Git 提交

- 代码与文档提交：`2d41a05`（`feat: integrate KeyGuard V0.4.0 web test payments`）。
- 本文件随后仅补记提交编号，代码内容未再改变。
- 提交范围仅包含本任务文件；不包含推送、部署或真实接口访问。
