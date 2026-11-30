# WEB-PERF-002｜学习日志外部资源本地化

日期：2026-11-30  
范围：指定 Astro 项目中的两篇独立学习日志及现有 Tailwind/Vite 构建配置。遵守不访问外网、不启动浏览器或服务、不安装依赖的限制。

## 结果摘要

已移除 `second-curve.html` 与 `web-haptics.html` 对 `https://cdn.tailwindcss.com` 的运行时脚本依赖。构建时使用项目现有 Tailwind 4 与 Vite 插件，扫描 HTML 中的静态 utility class，生成本地共享样式表。原 HTML 的结构、utility class、内联交互和自定义 CSS 均保留。

没有进行浏览器视觉对比，因此不能确认最终显示与原 CDN 版本完全一致。两篇日志使用的 Google Fonts 仍为外部资源；项目没有可直接替代的本地字体，本轮未下载字体或改变字体方案。

## 本次处理

- `src/styles/learning-logs.css`：Tailwind 构建入口，通过 `@source` 明确扫描两篇 `public/logs/` HTML。
- `scripts/build-learning-log-css.mjs`：调用现有 Vite 与 `@tailwindcss/vite` 插件单独编译 CSS，并复制到公开静态资源目录。构建脚本关闭 Vite 的 public 目录复制，避免将其他公开资产重复复制到样式目录。
- `package.json`：`build` 先生成学习日志样式，再执行 `astro build`；没有新增依赖。
- `public/logs/second-curve.html`、`public/logs/web-haptics.html`：删除 Tailwind CDN `<script>`，改为加载 `/styles/learning-logs.css`。保留各自 Google Fonts `@import` 和页面交互。
- `public/styles/learning-logs.css`：构建生成并随静态站点发布的 Tailwind CSS，大小 40,566 字节。
- `tests/static/site-static.test.mjs`：新增检查，确认两篇日志不再引用 Tailwind CDN、都引用本地 CSS，且生产 CSS 中存在代表性的任意值、响应式、selection 与间距工具类。
- `CHANGELOG.md`：记录本次依赖本地化和验证边界。

## 构建和依赖分析

两篇日志分别有 79 和 81 个唯一静态 class token。静态检查未发现 `classList`、`className` 或 `setAttribute('class', ...)` 形式的运行时类名修改，也未发现 iframe。页面的阅读进度等内联脚本不依赖 Tailwind CDN。

Astro/Vite 仍按原方式把 `public/` HTML 原样复制发布；新构建脚本借用本地已安装的 `vite` 和 `@tailwindcss/vite`，并通过 `@source` 扫描源 HTML。页面无需迁移到 Astro 组件，也没有修改 Tailwind 全站样式入口或配置主题。

移除的自动加载外部依赖：两条 Tailwind CDN 脚本引用。保留的外部引用：两篇日志各自的 Google Fonts 样式导入，以及网站其他页面已有的 Google Fonts、cdnjs Font Awesome。没有发现可复用的本地字体文件；许可与字体文件未做网络核验，因此没有自行下载或本地化字体。

生成 CSS 当前约 40.6 KB（未压缩）；它仅由这两篇日志引用。Tailwind 本地包许可信息见项目依赖，实际构建版本为锁定依赖中的 Tailwind 4.3.3。该离线检查没有审查外部字体的供应商隐私政策或许可证。

## 测试结果

- `npm run build`：通过。先生成 `public/styles/learning-logs.css`，再由 Astro 成功构建 4 个页面路由。
- `npm test`：通过，14 项测试通过、0 项失败；包括新增的本地样式引用与生产产物检查。
- 静态资源检查报告：现存自动加载外部脚本/样式主机为 `cdnjs.cloudflare.com`、`fonts.googleapis.com`、`fonts.gstatic.com`；`cdn.tailwindcss.com` 已不在扫描结果中。
- 未运行 Playwright、浏览器或开发服务器；未访问网络。浏览器视觉、手机布局和真实字体加载情况均未测试。

## 待实机验证

1. 在线下或允许的本地浏览器中分别检查两篇日志桌面端和手机端：标题、间距、排版、响应式断点、selection 样式、阅读进度条和页面交互。
2. 对照原页面检查 Tailwind 4 生成样式与此前 Tailwind CDN 的细微差异；如发现视觉回归，针对差异调整静态样式或 utility 输出，不恢复运行时 CDN 依赖。
3. 另外验证 Google Fonts 无法加载时的系统字体回退。当前更改没有解决外部字体可用性。

## Git

- 修改前：`main...origin/main [ahead 7]`，工作区干净。
- 本次实现及审计主提交编号：`026facc`。
- 未推送、未部署。
