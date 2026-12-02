# KG-WEB-005｜网站部署及真实支付闭环验收报告

- 执行日期：2026-12-02（Asia/Shanghai）
- 执行人：Qwen Code
- 状态：部署与非交易自动化检查完成；**真实付款、授权交付、刷新恢复及浏览器实机验收待负责人执行**。
- 部署版本：`ae0b71916d87732cefdf7214438d893c8cdd8cbd`

## 1. 实际部署地址

主地址（帽子云）：

- 普通产品页：https://bunny-10e3q3nv.maozi.io/keyguard/product/
- 测试联调页：https://bunny-10e3q3nv.maozi.io/keyguard/product/#kg-payment-test=1

备用地址（Vercel）：

- 普通产品页：https://bunny-one-by-one.vercel.app/keyguard/product/
- 测试联调页：https://bunny-one-by-one.vercel.app/keyguard/product/?kg-payment-test=1

说明：帽子云对带查询字符串的静态页面返回 404，因此主地址使用同页 hash 入口；Vercel 继续使用查询参数入口。两种入口只影响前端测试模式选择，不改变支付接口、来源白名单或后端配置。

## 2. 部署 Git 提交

已推送 `main`，部署验证脚本为：

```text
KeyGuardPaymentModal.astro_astro_type_script_index_0_lang.DpyR__JP.js
```

两个固定地址均已引用该脚本。部署提交包含：

- `dbff472`：PAYMENT_TEST 精确匹配、来源预览、错误提示区分。
- `c09f8f3`：错误优先与正常响应模式回归。
- `2d71e5d`：非白名单来源不恢复、不轮询、不查询真实订单。
- `12d7305`：localhost 收口记录。
- `ae0b719`：帽子云查询参数 404 的 hash 入口兼容。

## 3. 自动化测试结果

执行 `npm test`：

- Astro 生产构建成功，4 个页面。
- Node 测试：**39 项通过，0 项失败**。
- `git diff --check`：无空白错误。
- 生产构建敏感值扫描：未发现 `WEB_TEST_KEY`、`LAB_PASSWORD`、真实 Bearer 凭证、Mock 授权码或正式商品支付数据。

## 4. 非交易接口检查结果

健康检查（主入口与备用 Worker 的 `/api/health` 均返回）：

```json
{"version":"0.4.0-test","configured":true,"dbBound":true,"availableStock":1,"labPasswordConfigured":true,"webTestConfigured":true}
```

CORS 与 OPTIONS：

- `POST /api/web/create-order` 与 `POST /api/web/order` 的 OPTIONS 预检，在两个入口上对两个允许来源均返回 `204`。
- 允许来源响应包含精确 `Access-Control-Allow-Origin`、`Vary: Origin`、`Access-Control-Allow-Methods: POST, OPTIONS`、`Access-Control-Allow-Headers: Content-Type, Authorization`。
- `http://localhost:4321` 的预检返回 `403`，未获得 CORS 授权。

虚假订单查询：

- 使用虚假订单号与虚假查询凭证请求两个入口的 `/api/web/order`。
- 均返回 HTTP `404`，响应体为 `{"code":"ORDER_NOT_FOUND","error":"订单或凭证无效"}`。
- 查询未创建订单；查询后健康检查 `availableStock` 仍为 `1`。
- localhost 来源查询返回 `403 ORIGIN_DENIED`，未进入业务查询。

页面与部署内容：

- 两个地址的 `/`、`/keyguard/`、`/keyguard/product/` 均返回 `200`。
- 普通产品页包含“在线支付尚未接入”“微信联系购买 · bunny1442”“购买 KeyGuard · ¥6.8”，4 个购买入口均打开共享弹窗；测试面板默认 `hidden`，页面没有可见的测试入口链接。
- 线上脚本包含 `PAYMENT_TEST`、0.01 元联调标题、非白名单来源预览提示、创建/查询接口地址及 hash 入口判断。
- Vercel 查询参数入口返回 `200`；帽子云查询参数入口返回 `404`，hash 入口返回 `200`。
- 未发送任何创建订单 POST，未调用真实支付网关，未占用或消耗授权库存。

## 5. 浏览器实机验收结果

**未执行。** 本轮禁止控制负责人正在使用的桌面、浏览器、鼠标和键盘，因此未进行可见浏览器交互或截图验收。已完成部署页面、线上脚本和接口层面的静态/HTTP 检查；测试弹窗实际打开与视觉表现需负责人在付款验收时确认。

## 6. 真实付款及授权交付结果

**待负责人执行。** 本轮未读取或使用真实 `WEB_TEST_KEY`，未创建真实支付订单，未扫码、付款或消耗授权库存。

## 7. 刷新恢复验收结果

**待负责人执行。** 真实订单创建并付款后，需验证刷新页面是否恢复原订单、继续查询、显示模拟授权码并支持复制；本轮没有可用真实订单，不能宣称该项已通过。

## 8. 负责人验收步骤

1. 打开主地址测试联调页：`https://bunny-10e3q3nv.maozi.io/keyguard/product/#kg-payment-test=1`（备用：`https://bunny-one-by-one.vercel.app/keyguard/product/?kg-payment-test=1`）。
2. 点击任一购买入口，确认弹窗标题为“KeyGuard 支付联调 · ¥0.01 测试交易”，正式售价仍标注 ¥6.80。
3. 输入负责人保管的 `WEB_TEST_KEY`，选择入口，创建**唯一一笔** 0.01 元测试订单。
4. 微信扫码支付 0.01 元，观察页面从待支付到付款确认、模拟授权码展示；测试授权码仅用于联调，不是正式授权。
5. 复制授权码，刷新页面，确认恢复原订单并继续查询；不要创建第二笔订单。
6. 若出现 `CREATE_UNCERTAIN`、网络异常或轮询暂停，立即停止，不重新下单；仅记录订单号并联系支付项目核实，不记录口令或查询 token。

## 9. 尚未解决的问题

- 帽子云静态托管对任意带查询字符串的页面返回 404；已用 hash 入口兼容，底层托管行为未修改，验收请使用 hash 地址。
- 浏览器实机交互、真实付款、授权交付与刷新恢复尚未由负责人完成，不能视为支付闭环已最终通过。
- 正式 ¥6.80 在线商业收款仍未开启；未经负责人确认不得开启。
