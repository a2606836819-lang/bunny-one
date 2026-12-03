# KG-WEB-006｜KeyGuard 软件下载安装接入报告

日期：2026-12-03  
状态：候选版本信息已接入；公开下载受控关闭，等待 KG-REL-001 与负责人发行批准。  
范围：网站产品页、发行信息配置及静态回归测试；未修改客户端工程、支付组件或后端。

## 发行包核对

- 来源：`C:\Users\bunny\PycharmProjects\pythonProject\KeyGuard\KeyGuard_V1.0\dist\client\KeyGuard_1.0.0_rc.3_candidate.zip`
- 文件大小：20,216,623 字节（约 20.22 MB / 19.28 MiB）。
- SHA-256：`0627BEA584B6FCA94E5F617B41FA5C9AB91F5804C828A4E4DD36DF075D23977C`
- 实际 ZIP 成员：
  - `KeyGuard.exe`（20,497,013 字节）
  - `docs/DISCLAIMER.md`
  - `docs/LICENSE_AGREEMENT.md`
  - `docs/PRIVACY.md`
  - `docs/USER_GUIDE.md`
- ZIP 成员清单没有管理员工具、内部测试工具、单独的 PEM/KEY/PRIV 文件或敏感配置文件名。网站自动化测试已从原始路径重新读取 ZIP，并确认大小和 SHA-256 与发行配置一致。
- 客户端的 `docs/release/TEST_RESULTS.md` 记录了候选包归档检查及 39 项客户端测试，但未找到正式的 `KG-REL-001` 报告（已检查客户端工程和当前 Codex 文档工作目录）。该测试记录也指出：首启/免责声明、托盘、开机启动注册表及键盘钩子等仍需人工验收，测试环境为 Windows 11 x64，Windows 10 和其他环境未验证。
- 本轮只检查 ZIP 中央目录清单及归档哈希；未解包、反汇编或对 EXE 内部资源做独立秘密扫描。因此不能据此宣称二进制内部已通过完整安全审计。

## 下载接入状态

- 预留下载 URL：`/downloads/keyguard/KeyGuard_1.0.0_rc.3_candidate.zip`
- 公开文件位置：`public/downloads/keyguard/KeyGuard_1.0.0_rc.3_candidate.zip` **当前不存在**；没有将未完成发行检查的候选包复制进网站，也没有进入 `dist` 构建产物。
- 产品页当前将其标记为 **v1.0.0-rc.3 候选测试版本**，显示实际 ZIP 文件名、大小、SHA-256、Windows 10/11 64 位目标要求、3 天试用和解压/首次运行说明。页面注明兼容性仍待实机验收。
- `src/lib/keyguard-release.mjs` 集中管理发行信息。`downloadApproved` 当前为 `false`，页面显示禁用的“候选包待发行检查”按钮和微信咨询入口；只有完成发行检查、负责人批准并把同哈希文件放入公开目录后，设置为 `true` 才会生成下载链接。

## 修改文件

- `src/lib/keyguard-release.mjs`：新增 RC3 发行元数据、预留 URL 和下载发布门闩。
- `src/components/KeyGuardProduct.astro`：更新产品页下载信息卡；未审核时不生成 ZIP 下载链接。
- `tests/static/site-static.test.mjs`：增加候选元数据、下载隔离、构建文件与 SHA-256 校验；`KEYGUARD_CANDIDATE_ARCHIVE` 环境变量可选地校验原始候选包。
- `CHANGELOG.md`：记录核验结果、未公开原因及测试结果。
- `KG-WEB-006-REPORT.md`：本报告。

## 测试结果

- `npm test`：Astro 生产构建成功；40 项测试通过，0 项失败。
- 在设置 `KEYGUARD_CANDIDATE_ARCHIVE` 指向原始客户端 ZIP 的情况下，测试确认 ZIP 实际字节数和 SHA-256 与页面配置一致。
- 测试同时确认：候选包未进入 `public` 或生产 `dist`；页面显示候选状态和检查提示，不包含候选 ZIP 的可点击下载链接。
- 现有支付功能回归检查包含在这 40 项测试中，全部通过；未调用支付接口、未创建订单。
- 未执行浏览器视觉验收、公开站点下载验收或 Windows 客户端人工验收；本轮没有推送或部署。

## 后续发行步骤

1. 负责人提供并验收 KG-REL-001，完成其列明的人工发行检查；特别确认首次启动、托盘、开机启动和钩子行为，并决定 Windows 10/11 兼容性表述。
2. 完成 EXE 内部安全检查后，将原候选 ZIP 原样复制到 `public/downloads/keyguard/` 预留路径。
3. 确认配置中的文件大小和 SHA-256 与复制后的文件一致，再将 `downloadApproved` 改为 `true`。
4. 运行 `npm test`，检查 `dist/downloads/keyguard/` 中的 ZIP 字节数和 SHA-256，并人工确认产品页下载链接与解压说明。
5. 负责人验收后另行批准推送/部署；部署后从两个站点下载文件并复核 SHA-256。

## Git

- 独立实现提交：`7e90b5ba2c3aa66ab3ee23ca42a8dde50a2780e3`
- 本轮未推送、未部署。
