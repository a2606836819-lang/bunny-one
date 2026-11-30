# WEB-PERF-001｜外部资源依赖与访问可靠性检查

日期：2026-11-30  
范围：指定 Astro 项目内 `src/`、`public/`、`package.json`、`package-lock.json` 与既有静态测试结果。没有访问外网，也没有控制浏览器或桌面。

## 总结

自动加载的第三方资源集中在三类：Google Fonts 字体样式、cdnjs Font Awesome 图标样式，以及两篇旧学习日志加载的 Tailwind 浏览器端脚本。主页、KeyGuard 产品页、参数计算器及学习日志的图片/音频素材都使用项目本地路径；学习日志里的第三方资料链接是普通超链接，点击前不会自动加载目标网站。

Google Fonts 已有系统字体回退，失败时主要影响字体外观。Font Awesome 失败会使依赖图标字体的图标消失，但大多数按钮仍有文字。Tailwind CDN 用于运行时生成样式；若不可用，`second-curve.html` 和 `web-haptics.html` 的大量 Tailwind utility class 将没有对应 CSS，页面布局和视觉会明显退化，属本清单最高风险项。

本轮没有网络环境验证，因此不能判断这些服务在中国大陆当前是否能访问或速度如何。没有发现适合在“不下载资源、不升级依赖、不重构页面”的约束下直接实施的低风险代码修复；本轮只增加本报告和 changelog 记录。

## 外部资源清单

| 资源与位置 | 用途/作用 | 失败时影响 | 风险 | 回退及替代方向 |
|---|---|---|---|---|
| `src/pages/index.astro:21` — cdnjs Font Awesome 6.4.0 CSS | 首页导航、社交、栏目及若干按钮图标 | 相关图标字体可能不可见；链接和有文字的按钮仍可工作。依赖跨源 CSS 与其后续字体文件。 | 中 | 页面已有不少内联 SVG，可逐步用内联 SVG 替换关键导航/社交图标；或将实际用到的 Free 子集与字体按许可自托管。项目内没有 Font Awesome 本地包/资产。 |
| `src/pages/index.astro:24-26` — `fonts.googleapis.com`、`fonts.gstatic.com` | 首页加载 Caveat、Inter、Noto Sans SC 字体样式及字体文件；使用 `display=swap` | 已有 CSS 系统字体栈会回退；字体风格变化，但核心内容和功能通常仍可用。远端样式表和字体文件可能分别失败。 | 低到中 | 保留当前系统字体 fallback；如要自托管，按实际用字与 weight 子集化，只添加已核对许可的必要文件。 |
| `src/pages/keyguard/product.astro:18-20` — Google Fonts | KeyGuard 产品详情使用 Inter、Noto Sans SC | 组件声明了本地/系统 fallback；主要影响字形和间距，不影响授权购买链接等功能。 | 低到中 | 已有 fallback 可作为降级；可在获得字体文件及许可核验后自托管。 |
| `public/logs/second-curve.html:7` — `cdn.tailwindcss.com` | 浏览器端解析 Tailwind utility class 并注入样式。旧日志 HTML 未进入 Astro/Tailwind 构建管线。 | 断网或 CDN 失败时，文档大部分布局、间距、字体及响应式 utility 样式缺失；虽有自定义 CSS，不能覆盖全部 utility。脚本还在浏览器中运行第三方代码。 | **高** | 优先在构建阶段为该日志生成并随站点发布的静态 CSS，或迁移进 Astro 受 Vite/Tailwind 管理的样式管线。现有项目有 Tailwind 4，但 `public/` 直出的 HTML 不会由当前 Astro 页面构建自动扫描/打包。迁移需做页面回归，未在本轮实施。 |
| `public/logs/second-curve.html:9` — Google Fonts | Inter、Noto Serif SC 字体 | 页面可使用其声明的系统字体 fallback；主要视觉变化。 | 低到中 | 系统字体 fallback 已提供；可在授权核验后自托管小范围字体子集。 |
| `public/logs/web-haptics.html:7` — `cdn.tailwindcss.com` | 浏览器端生成 utility CSS | 与上项相同，CDN 不可用时主要内容仍在，但版式显著退化。 | **高** | 与上项一致：纳入构建产物而非浏览时依赖 CDN；需要独立回归。 |
| `public/logs/web-haptics.html:9` — Google Fonts | Inter、Noto Serif SC 字体 | 系统字体 fallback 接管，样式变化。 | 低到中 | 系统字体 fallback；如本地化，验证字体 family/weight 与许可。 |

### 其他外链

- 首页有 1 个 GitHub 外链；《AI 协同研发》日志有 34 个参考来源链接，分布在 Qwen、阿里云、arXiv、OpenAI、Anthropic、DeepSeek、Google 等来源。
- 这些是用户主动点击的 `<a href>`，不是自动图片、脚本、音频或 iframe 请求；其目标网站自身的可用性和内容不在本轮测试范围。
- 未发现外链图片、外链音频、外链视频/iframe、`fetch`、XHR、WebSocket 或脚本创建外部媒体的代码。`src/` 与 `public/` 中的页面图像、图标和音频均为本地资源。

## 分页面降级判断

- **首页**：字体有 fallback；Font Awesome 失败主要损失图标，栏目文字、SPA 交互由本地代码控制。背景 WebP、KeyGuard 截图、二维码、个人简介 MP3 均走本地路径。
- **KeyGuard 产品页**：字体有 fallback；产品图标、客服二维码均本地。没有依赖第三方支付脚本或在线授权 API。
- **参数计算器**：独立 HTML、CSS、计算逻辑和历史记录在本地运行；本轮未发现第三方运行时资源依赖。
- **学习日志**：`second-curve` 和 `web-haptics` 同时依赖 Tailwind CDN 与 Google Fonts，Tailwind 故障的视觉退化明显；`ai-collaborative-rd` 的排版、图表、动画与交互主要是内联 HTML/CSS/JavaScript，资料来源为普通外链，页面本身未发现自动拉取第三方资源。

## 字体、图片、音频和动画

- `public/` 总计约 2,557,193 字节；主要资源：个人介绍 MP3 1,661,188 字节、KeyGuard 图标 JPG 330,196 字节、AI 协同日志 HTML 144,473 字节、微信二维码 PNG 137,431 字节、计算器小程序码 JPG 101,194 字节。上次静态校验未发现内容完全相同的重复公开文件。
- 个人介绍音频使用 `preload="metadata"` 且只在“关于我”内容中出现；浏览器可只取元数据/按需播放，暂时没有证据表明整段音频会阻塞首屏，不建议在本轮直接删除。
- 背景图主要为本地 WebP/JPG；常见内容图片走本地路径。KeyGuard 图标 JPEG 的体积对于 36px 显示尺寸偏大，存在后续生成小尺寸 WebP/PNG 变体的空间，但这需要图像转换、视觉验收并保留原图，本轮未处理。
- 动效由 CSS、Canvas/本地脚本实现，不使用远端动画库。全站有 reduced-motion 样式，专题日志也为部分动画提供减弱/关闭规则。远端资源断开不会直接停止这些本地动画。

## 许可与本地化注意事项

- `package-lock.json` 显示本地 `tailwindcss` 包许可为 MIT；这不代表当前 CDN 响应与本地依赖锁定为同一个版本，也不应据此认定 CDN 内容已审计。
- 项目目录中没有 Font Awesome 安装包/许可文本，也没有下载的 Google Fonts 字体及其许可证。因此本轮无法从仓库验证在线引用版本的完整再分发条款。Font Awesome Free 的代码、图标与字体可能适用不同许可；Google 字体需要按每个具体 family/文件核实授权。**自托管前应下载官方许可证文本并随资源保留，核对具体版本、字体文件及署名要求。**当前未下载任何资源。
- Tailwind CDN 若纳入本地构建，应核对实际生成/发布版本，并保留对应 MIT 许可与版权声明。当前页面使用链接的外部脚本，不等于本仓库已经包含 CDN 许可副本。
- Google Fonts/CDN 请求会把浏览者的网络请求发送给第三方服务商；本轮没有分析服务商端数据保留政策，也没有外网验证。字体与图标本地化可减少这类第三方请求，但需权衡资源体积、许可及更新责任。

## 推荐顺序

1. **优先处理两篇日志的 Tailwind CDN 运行时依赖**：制作构建时静态 CSS 并随站点发布，确保断网时保留样式；迁移前后对照页面及手机端回归。不要简单删掉 script，否则 utility 样式会失效。
2. **保留当前字体 fallback**；等确认各字体文件许可和实际字符覆盖后，再决定自托管中文子集与权重，不改变现有视觉字体选择。
3. **评估 Font Awesome 图标本地化/替换**：先盘点页面实际使用的 icon class，优先替换关键导航和无文字控件；避免全库拷贝或未经许可复制字体文件。
4. **后续单独评估图片资源变体与 MP3 编码**，通过相同素材的尺寸/编码变体和页面视觉/听感验收来决定，避免本轮直接重压缩导致质量损失。
5. 在获得授权后再做真实网络/大陆环境 CDN 可用性测试；本报告只陈述代码引用与降级，不宣称网络可靠性已改善。

## 本轮修改与测试

- 业务代码修改：无。没有明确且可零下载、低风险处理的外部依赖缺陷；Tailwind CDN 的替换涉及构建/样式迁移与视觉回归，按工作单保留为后续建议。
- 新增 `docs/audits/WEB-PERF-001.md`，更新 `CHANGELOG.md`。
- 执行 `npm test`：通过。Astro 生产构建成功（4 个路由），Node 测试 13 项通过、0 项失败。该命令运行静态构建及 Node 内置测试，没有启动浏览器或常驻服务。
- 未安装依赖，未访问外网，未启动浏览器/服务，未进行线上或大陆网络测试；未推送、未部署。
- 初始 Git 状态：`main...origin/main [ahead 5]`，工作区干净。审计提交：`f4c462b`；本行提交号由后续文档记录提交补充。
