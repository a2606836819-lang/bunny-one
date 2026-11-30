# WEB-TEST-001｜北辰实验室自动化回归测试体系

日期：2026-11-30  
范围：指定 Astro 网站目录。按工作单限制，本轮没有控制桌面/浏览器、访问外部网站或安装依赖。

## 结果摘要

- 已建立可复用的 Node 内置单元/静态测试，以及仅供之后获授权时运行的 Playwright E2E 套件。
- `npm test` 实际执行成功：13 项通过，0 项失败。该命令会先运行 Astro 生产构建。
- Playwright 与浏览器未安装；没有启动浏览器，所以 E2E 测试是“已编写、语法检查通过、未执行”，不能视为浏览器验证通过。
- 未修改网站业务 UI、支付流程或 KeyGuard 客户端；未升级/安装依赖。

## 测试代码与覆盖

| 文件 | 覆盖 |
|---|---|
| `tests/unit/calculator.test.mjs` | 通过 Node VM 执行实际计算器内联脚本：公式结果、溢出值显示、损坏历史、历史数据 HTML 转义、localStorage 读/写/删除异常。 |
| `tests/static/site-static.test.mjs` | 构建路由、生成 HTML 的绝对站内链接/媒体资源、图标与二维码文件、计算器标签/缩放、学习日志及 8×6 矩阵基线、静态 HTML 内联脚本语法、公开资源大小/重复内容/CDN 主机盘点。 |
| `tests/e2e/site.spec.mjs` | 后续浏览器回归：首页及项目目录、KeyGuard 故事到产品页、刷新/前进/后退、首页和产品页手机菜单、计算器运算/异常/刷新历史、小程序码图像、学习日志矩阵/目录/筛选及另外两篇日志、404、控制台错误、1920/1440/768/390/360px 页面溢出。 |
| `playwright.config.mjs` | 桌面 Chromium 与 iPhone 13 模拟项目；E2E 执行时启动短期 Astro 开发服务器，配置复用现有服务选项。 |

### 统一命令

- `npm test`：执行 `npm run build`，然后跑静态与单元测试；不启动浏览器。
- `npm run test:e2e`：执行 Playwright E2E。当前未安装 `@playwright/test` 和 Chromium，因此本轮不运行。
- Playwright 已安装授权后的操作步骤已写入根目录 README：本地安装 `@playwright/test` 与 Chromium 后运行 `npm run test:e2e`。它会启动为单次测试服务的 Astro dev server，不应在本轮限制下执行。
- E2E 与配置/测试源文件用 `node --check` 做过语法检查；该检查不加载 Playwright，也不执行浏览器用例。

## 本轮实际执行的检查

| 检查 | 结果 |
|---|---|
| `npm test` / Astro production build | 通过。构建输出首页、`/keyguard/`、`/keyguard/product/`、`/404.html` 共 4 个页面。 |
| Node 静态/单元测试 | 13 通过，0 失败；耗时约 0.17 秒（仅单次本机运行）。 |
| E2E 配置与用例语法 | `node --check` 对 4 个测试/配置文件通过。 |
| 站内资源链接 | 构建输出内绝对 `href`、`src`、`poster` 引用均可映射到生成文件。 |
| Playwright 测试 | 未执行（遵守禁止浏览器自动化的限制，且依赖未安装）。 |
| 桌面/手机现场布局与截图 | 未执行（遵守禁止桌面控制、浏览器操作及截图的限制）。 |
| Lighthouse / 线上 URL / 网络 CDN 可用性 | 未执行；未访问外部网站。 |

## 资源与性能静态分析

本次测试命令自动输出资源清单：

- `public/` 总大小：2,557,193 字节；`dist/` 构建产物合计：2,924,260 字节。
- 最大资源：介绍音频 1,661,188 字节；KeyGuard 图标 JPG 330,196 字节；AI 协同研发日志 HTML 144,473 字节；微信二维码 PNG 137,431 字节；参数计算器小程序码 JPG 101,194 字节。
- SHA-256 内容相同的重复公开资源组：0。
- 静态脚本/样式外部主机：`cdnjs.cloudflare.com`、`fonts.googleapis.com`、`fonts.gstatic.com`、`cdn.tailwindcss.com`。其中 Tailwind CDN 来自独立学习日志 HTML。该检查只从源码标签清单得出，不代表网络请求成功或访问速度。

上述大小是源码/产物字节统计，不是传输压缩后大小、首屏性能或 Lighthouse 指标。

## 尚未执行的浏览器回归

获得明确授权并安装 Playwright/Chromium 后，再运行 E2E 覆盖：

1. 首页菜单、我的项目及项目卡片切换；KeyGuard 项目介绍和产品详情入口。
2. 浏览器刷新、前进、后退时页面与 hash 状态一致。
3. 首页与产品页移动菜单开关、Escape 关闭；产品 FAQ 展开。
4. 计算器计算公式、非法/溢出输入、隔离上下文的历史保存及刷新恢复。
5. 参数计算器小程序码图像 `naturalWidth` 大于 0。
6. AI 专题的 8 个工具、48 个能力点、岗位说明、目录和时间线筛选；两篇其他学习日志正常加载。
7. 自定义 404、核心路由控制台错误与 uncaught page errors。
8. 首页、KeyGuard 故事/详情、计算器和专题日志在 1920、1440、768、390、360px 视口无页面级水平溢出。

本轮不得把上述项目写为已通过。WebKit/Firefox、真实 iOS/Android、托管平台 404 与实际 CDN 可用性仍未纳入当前 Chromium 方案。

## 文件改动

- `package.json`：增加 `npm test` 和 `npm run test:e2e` 命令；没有增加依赖。
- `tests/unit/calculator.test.mjs`：真实内联计算器逻辑的隔离 VM 测试。
- `tests/static/site-static.test.mjs`：构建输出、资源、学习日志及静态 JavaScript 检查。
- `tests/e2e/site.spec.mjs`、`playwright.config.mjs`：未来获授权后运行的桌面/手机浏览器测试套件及配置。
- `AGENTS.md`：补充 Git 状态、工作单、多 AI 同目录、回归标准、浏览器授权和测试报告约定。
- `README.md`：写入测试命令、覆盖范围和 Playwright 安装/执行前置条件。
- `CHANGELOG.md`：追加 WEB-TEST-001 记录。
- `docs/audits/WEB-TEST-001.md`：本报告。

没有 `TASKS.md` 等现成项目任务台账需要同步；本任务记录写入本报告及 changelog。

## Git 与剩余建议

- 初始 Git 状态：分支 `main`，相对 `origin/main` ahead 3，工作区干净；本轮不推送、不部署。
- 本轮自动化测试体系 Git commit：`c9c0aacdf495a982b33a671f3dfc623bedc98933`（`test: add website regression suite`）。
- 后续建议：负责人确认后本地安装 Playwright/Chromium，运行两项目桌面/移动 E2E；任何失败需按根因修复并保持断言标准。当前浏览器依赖接入还需同步评估其锁文件、浏览器存储位置及大陆下载网络条件。
