import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { keyguardRelease } from '../../src/lib/keyguard-release.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dist = path.join(root, 'dist');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

function outputPathFor(urlPath) {
  const pathname = decodeURIComponent(urlPath.split(/[?#]/, 1)[0]);
  if (pathname === '/') return path.join(dist, 'index.html');
  const candidate = path.join(dist, pathname.replace(/^\/+/, ''));
  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  if (fs.existsSync(path.join(candidate, 'index.html'))) return path.join(candidate, 'index.html');
  if (fs.existsSync(`${candidate}.html`)) return `${candidate}.html`;
  return null;
}

test('Astro build emits the main routes and 404 document', () => {
  for (const route of ['/', '/keyguard/', '/keyguard/product/', '/404.html']) {
    assert.ok(outputPathFor(route), `missing generated route: ${route}`);
  }
});

test('absolute internal links and media references resolve in the build', () => {
  const htmlFiles = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(target);
      else if (entry.name.endsWith('.html')) htmlFiles.push(target);
    }
  };
  walk(dist);

  const unresolved = [];
  for (const file of htmlFiles) {
    const html = fs.readFileSync(file, 'utf8');
    for (const match of html.matchAll(/\b(?:href|src|poster)=["']([^"']+)["']/gi)) {
      const value = match[1];
      if (!value.startsWith('/') || value.startsWith('//')) continue;
      if (!outputPathFor(value)) unresolved.push(`${path.relative(dist, file)} -> ${value}`);
    }
  }
  assert.deepEqual(unresolved, [], `unresolved internal references:\n${unresolved.join('\n')}`);
});

test('required public images and site icons exist', () => {
  for (const relative of [
    'public/favicon.svg',
    'public/favicon.ico',
    'public/images/parametric-calculator-wechat.jpg',
    'public/images/wechat-bunny1442.png',
  ]) {
    assert.ok(fs.statSync(path.join(root, relative)).size > 0, `empty or missing: ${relative}`);
  }
});

test('calculator exposes accessible labels and does not disable browser zoom', () => {
  const html = read('public/projects/parametric-calculator.html');
  assert.ok(read('dist/index.html').includes('/projects/parametric-calculator.html?v=2.1'));
  assert.ok(html.includes('<label for="alpha">α / β 组合</label>'));
  assert.doesNotMatch(html, /id="review"/);
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1\.0">/);
  for (const id of ['A', 'G', 'B', 'alpha', 'K', 'limitA', 'limitG', 'bid', 'evaluation']) {
    assert.match(html, new RegExp(`<label for="${id}">`), `label missing for ${id}`);
  }
});

test('AI collaboration log retains 8 tools, 48 interactive matrix cells, and a TOC', () => {
  const html = read('public/logs/ai-collaborative-rd.html');
  const matrix = html.match(/<table[^>]*id="productMatrix"[\s\S]*?<\/table>/)?.[0];
  assert.ok(matrix, 'capability matrix not found');
  assert.equal((matrix.match(/class="capability-dot /g) || []).length, 48);
  assert.equal((matrix.match(/class="capability-name"/g) || []).length, 8);
  assert.match(html, /id="tocBtn"/);
  assert.match(html, /id="tocOverlay"/);
});

test('static learning-log pages exist and remain non-empty', () => {
  const homeSource = read('src/pages/index.astro');
  assert.match(homeSource, /logPath\.endsWith\('\/logs\/from-one-cent\.html'\)/, 'new full-layout log must bypass generic iframe header overrides');
  assert.match(homeSource, /openLearningLogArticle\('\/logs\/from-one-cent\.html'/, 'learning-log list entry is missing');
  const paymentLog = read('public/logs/from-one-cent.html');
  assert.match(paymentLog, /max-w-\[1400px\]/, 'article text column should use the expanded reading width');
  assert.match(paymentLog, /max-w-\[1680px\]/, 'article figures and appendix should use the expanded screen width');
  for (const file of ['public/logs/second-curve.html', 'public/logs/web-haptics.html', 'public/logs/ai-collaborative-rd.html', 'public/logs/from-one-cent.html']) {
    assert.ok(fs.statSync(path.join(root, file)).size > 0, `empty or missing log: ${file}`);
  }
});

test('standalone learning logs use the generated local Tailwind stylesheet', () => {
  for (const file of ['public/logs/second-curve.html', 'public/logs/web-haptics.html', 'public/logs/from-one-cent.html']) {
    const html = read(file);
    assert.doesNotMatch(html, /https:\/\/cdn\.tailwindcss\.com/i, `${file} still loads Tailwind from a CDN`);
    assert.match(html, /<link\s+rel="stylesheet"\s+href="\/styles\/learning-logs\.css"\s*>/i, `${file} is missing the local utility stylesheet`);
  }

  const cssPath = path.join(dist, 'styles', 'learning-logs.css');
  assert.ok(fs.statSync(cssPath).size > 0, 'generated learning-log stylesheet missing from production output');
  const css = fs.readFileSync(cssPath, 'utf8');
  for (const selector of ['.max-w-\\[800px\\]', '.md\\:pt-48', '.selection\\:bg-\\[\\#1d1d1f\\]', '.space-y-20', '.text-ink', '.bg-surface']) {
    assert.ok(css.includes(selector), `generated learning-log stylesheet is missing ${selector}`);
  }
});

test('inline JavaScript in standalone project and log pages is syntactically valid', () => {
  const files = [
    'public/projects/parametric-calculator.html',
    'public/logs/second-curve.html',
    'public/logs/web-haptics.html',
    'public/logs/ai-collaborative-rd.html',
    'public/logs/from-one-cent.html',
  ];
  for (const file of files) {
    const html = read(file);
    const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)];
    for (const [index, match] of scripts.entries()) {
      const attributes = match[1];
      const source = match[2].trim();
      if (!source || /\bsrc\s*=|\btype\s*=\s*["']module["']/i.test(attributes)) continue;
      assert.doesNotThrow(() => new vm.Script(source, { filename: `${file}#script-${index + 1}` }), `${file} inline script ${index + 1}`);
    }
  }
});

test('asset sizes, duplicate content, and external resource hosts are inventoried', () => {
  const assets = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(target);
      else assets.push({ file: path.relative(root, target), bytes: fs.statSync(target).size });
    }
  };
  walk(path.join(root, 'public'));
  const largest = assets.sort((a, b) => b.bytes - a.bytes).slice(0, 5);
  assert.ok(largest.length > 0);
  const duplicateGroups = new Map();
  for (const asset of assets) {
    const absolute = path.join(root, asset.file);
    const digest = createHash('sha256').update(fs.readFileSync(absolute)).digest('hex');
    const paths = duplicateGroups.get(digest) || [];
    paths.push(asset.file);
    duplicateGroups.set(digest, paths);
  }
  const duplicates = [...duplicateGroups.values()].filter((paths) => paths.length > 1);

  const externalRefs = [];
  for (const file of [
    'src/pages/index.astro',
    'src/pages/keyguard/product.astro',
    'public/logs/second-curve.html',
    'public/logs/web-haptics.html',
    'public/logs/ai-collaborative-rd.html',
    'public/logs/from-one-cent.html',
  ]) {
    const contents = read(file);
    for (const tag of contents.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
      const urlMatch = tag[0].match(/\b(?:src|href)=["'](https?:\/\/[^"']+)["']/i);
      if (urlMatch) externalRefs.push({ file, host: new URL(urlMatch[1]).host });
    }
  }
  assert.ok(externalRefs.length > 0, 'expected external dependencies to review');
  const distAssets = [];
  const walkDist = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) walkDist(target);
      else distAssets.push({ file: path.relative(dist, target), bytes: fs.statSync(target).size });
    }
  };
  walkDist(dist);
  const largestBuildFiles = distAssets.sort((a, b) => b.bytes - a.bytes).slice(0, 5);
  console.log(`Public assets: ${assets.reduce((sum, asset) => sum + asset.bytes, 0)} bytes; top 5: ${JSON.stringify(largest)}; duplicate-content groups: ${JSON.stringify(duplicates)}. Build output: ${distAssets.reduce((sum, asset) => sum + asset.bytes, 0)} bytes; top 5: ${JSON.stringify(largestBuildFiles)}. External script/stylesheet hosts: ${[...new Set(externalRefs.map((x) => x.host))].join(', ')}`);
});
test('KeyGuard checkout uses the production Worker and keeps legacy low-price testing build-gated', () => {
  const productSource = read('src/components/KeyGuardProduct.astro');
  assert.equal((productSource.match(/data-keyguard-purchase/g) || []).length, 4, 'all four existing purchase entries should open the shared dialog');
  assert.match(productSource, /KeyGuardPaymentModal/);
  assert.match(productSource, /data-keyguard-product-price/);

  const modalSource = read('src/components/KeyGuardPaymentModal.astro');
  assert.doesNotMatch(modalSource, /getHealth\(|refreshDisplayedPrice/, 'an idle product page makes no payment requests');
  assert.match(modalSource, /clearLegacyCheckoutStorage\(window\)/);
  assert.match(modalSource, /id="kg-payment-test-panel" class="hidden" data-test-only/, 'test panel must stay hidden by default');
  assert.match(modalSource, /type="password"[^>]*autocomplete="off"/, 'test passphrase input must be masked');
  assert.match(modalSource, /真实支付联调 · 0\.01 元测试交易/);
  assert.match(modalSource, /测试金额：¥0\.01（1 分）/);
  assert.match(productSource, /¥6\.80/);
  assert.match(modalSource, /id="kg-payment-production-create"/);
  assert.match(modalSource, /id="kg-payment-production-qr-fallback"/);
  assert.match(modalSource, /qrCodeExpiresAtUtc/);
  assert.match(modalSource, /target="_blank" rel="noopener noreferrer" id="kg-payment-production-pay-link"/);
  assert.match(modalSource, /productionPayLink.href = payUrl/, 'use the signed provider URL and keep the current page open');
  assert.match(modalSource, /INVENTORY_NOT_READY/);
  assert.match(modalSource, /productionQr\?\.addEventListener\('error'/);
  assert.match(modalSource, /createElapsedSingleFlightPoller\(queryProductionOrder/);
  assert.match(modalSource, /DATABASE_UNAVAILABLE/);
  const paymentFlowSource = read('src/lib/keyguard-payment/payment-flow.mjs');
  assert.match(paymentFlowSource, /elapsedMs < 30_000\) return 3000/);
  assert.match(paymentFlowSource, /elapsedMs < 120_000\) return 5000/);
  assert.match(paymentFlowSource, /elapsedMs < 300_000\) return 10_000/);
  assert.match(modalSource, /\+ 5 \* 60 \* 1000/, 'the current order polling window is capped at five minutes');
  assert.doesNotMatch(modalSource, /kg-payment-production-skip-old|verifyBeforeRebuy|skipUnconfirmedOrder|productionRiskOrder/, 'extra risk-confirmation and pre-rebuy history checks must be removed');
  assert.doesNotMatch(modalSource, /查询原订单|restoreProductionOrder|saveProductionOrder|\.setItem\(/);
  assert.match(modalSource, /付款后请勿刷新或关闭页面，请及时复制激活码。/);
  assert.match(modalSource, /productionPollRequest\?\.controller\.abort\(\)/);
  assert.match(modalSource, /id="kg-payment-production-confirm"/);
  assert.match(modalSource, /productionCreate\?\.addEventListener\('click',[\s\S]*?void createProductionOrder\(\)/, 'purchase button should create directly without checking old history');
  const productionAdapterSource = read('src/lib/keyguard-payment/production-payment-adapter.mjs');
  assert.match(productionAdapterSource, /bunny-10e3q3nv\.maozi\.io\/kg-pay-v1/);
  assert.match(productionAdapterSource, /\(!qrCode && !payUrl\)/, 'valid gateway responses may provide the desktop QR or mobile pay URL independently');
  assert.match(modalSource, /KeyGuard 支付联调 · ¥0\.01 测试交易/);
  assert.match(modalSource, /isAllowedTestOrigin/);
  assert.match(modalSource, /id="kg-payment-test-origin"/);
  assert.match(modalSource, /当前环境仅供界面预览/);
  assert.match(modalSource, /testCreateButton\.disabled = formDisabled \|\| !testOriginAllowed/);
  assert.equal((modalSource.match(/if \(!testOriginAllowed\) return;/g) || []).length, 2, 'preview origins must not start polling or query orders');
  assert.match(modalSource, /当前环境仅供界面预览，不会创建真实订单。/);
  assert.match(modalSource, /hasTestEntry\(window\.location\.search, window\.location\.hash\)/, 'test entry must support hosts that reject query strings');
  assert.match(modalSource, /PUBLIC_KEYGUARD_LEGACY_TEST_ENABLED === 'true'/, 'legacy 1-fen test entry must be off in normal production builds');

  const productHtml = fs.readFileSync(path.join(dist, 'keyguard', 'product', 'index.html'), 'utf8');
  assert.match(productHtml, /KeyGuard 个人永久授权/);
  assert.match(productHtml, /微信联系咨询/);
  assert.match(productHtml, /立即购买/);
  assert.match(productHtml, /创建 0\.01 元测试订单/);
  assert.match(productHtml, /当前环境仅供界面预览/);
  assert.doesNotMatch(productHtml, /TEST ONLY|模拟扫码付款|KG-MOCK-NOT-A-REAL-LICENSE/);

  const forbidden = /KG-MOCK-NOT-A-REAL-LICENSE|MOCK_ONLY_NOT_PAYABLE|模拟扫码付款|kg-payment-mock=1|WEB_TEST_KEY|LAB_PASSWORD|Bearer\s+[A-Za-z0-9._~-]{12,}/;
  const scan = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) scan(target);
      else if (/\.(?:html|js|mjs|css|json)$/i.test(entry.name)) {
        assert.doesNotMatch(fs.readFileSync(target, 'utf8'), forbidden, `development checkout data leaked into ${path.relative(dist, target)}`);
      }
    }
  };
  scan(dist);
});

test('KeyGuard official download metadata and archive integrity are accurate', () => {
  assert.equal(keyguardRelease.version, 'v1.0.6');
  assert.equal(keyguardRelease.fileSizeBytes, 17_300_319);
  assert.equal(keyguardRelease.sha256, '644AD4BD4108EF9FB85ABB6C555AD70717C8B825182C11513961A3A396A560F4');
  assert.match(keyguardRelease.downloadPath, /^\/downloads\/keyguard\/KeyGuard_1\.0\.6_windows_x64\.zip$/);

  const publicFile = path.join(root, 'public', keyguardRelease.downloadPath.slice(1));
  const builtFile = path.join(dist, keyguardRelease.downloadPath.slice(1));
  const productHtml = fs.readFileSync(path.join(dist, 'keyguard', 'product', 'index.html'), 'utf8');

  assert.match(productHtml, /v1\.0\.6 正式版/);
  assert.match(productHtml, /Microsoft 官方最新版 Visual C\+\+ Redistributable（x64，v14）/);
  assert.match(productHtml, /免费下载/);
  assert.match(productHtml, /旧版本如何升级/);
  assert.match(productHtml, /KeyGuard v1\.0\.6 更新日志/);
  assert.match(productHtml, /不再自动打开激活窗口/);
  assert.match(productHtml, /使用说明\.txt/);
  assert.match(productHtml, /KeyGuard_1\.0\.6\.exe/);
  assert.match(productHtml, /确认主页显示 v1\.0\.6/);
  assert.match(productHtml, /KeyGuard v1\.0\.4 更新日志/);
  assert.match(productHtml, /忽略此版本/);
  assert.match(productHtml, /二维码加载超过 5 秒/);
  assert.match(productHtml, /KeyGuard v1\.0\.3 更新日志/);
  assert.match(productHtml, /恢复已付款订单/);
  assert.match(productHtml, /KeyGuard v1\.0\.2 更新日志/);
  for (const html of [productHtml, fs.readFileSync(path.join(dist, 'index.html'), 'utf8')]) {
    assert.ok(html.includes(keyguardRelease.downloadPath));
    assert.equal(html.split('href="' + keyguardRelease.downloadPath + '"').length - 1, 2);
    assert.ok(html.includes('href="https://bunny-one-by-one.vercel.app' + keyguardRelease.downloadPath + '"'));
    assert.ok(html.includes('KeyGuard v1.0.5 更新日志'));
    assert.doesNotMatch(html, /KeyGuard_1\.0\.[012345]_windows|内部测试候选包|软件下载暂未开放/);
  }
  assert.match(productHtml, /Windows 10 \/ 11，64 位/);
  assert.match(productHtml, /首次运行提供 3 天免费试用/);
  assert.match(productHtml, /17,300,319 字节（16\.50 MiB）/);
  assert.match(productHtml, new RegExp(keyguardRelease.sha256));

  if (process.env.KEYGUARD_RELEASE_ARCHIVE) {
    const candidate = fs.readFileSync(process.env.KEYGUARD_RELEASE_ARCHIVE);
    assert.equal(candidate.length, keyguardRelease.fileSizeBytes, 'source release size does not match release metadata');
    assert.equal(createHash('sha256').update(candidate).digest('hex').toUpperCase(), keyguardRelease.sha256, 'source release SHA-256 does not match release metadata');
  }

  if (keyguardRelease.downloadApproved) {
    assert.ok(fs.existsSync(publicFile), 'approved release ZIP must exist in public downloads');
    assert.ok(fs.existsSync(builtFile), 'approved release ZIP must be copied to the production build');
    for (const file of [publicFile, builtFile]) {
      const bytes = fs.readFileSync(file);
      assert.equal(bytes.length, keyguardRelease.fileSizeBytes, `${file} size does not match release metadata`);
      assert.equal(createHash('sha256').update(bytes).digest('hex').toUpperCase(), keyguardRelease.sha256, `${file} SHA-256 does not match release metadata`);
    }
    assert.match(productHtml, new RegExp(`href="${keyguardRelease.downloadPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*download`));
  } else {
    assert.equal(fs.existsSync(publicFile), false, 'unreviewed candidate ZIP must not be placed in public assets');
    assert.equal(fs.existsSync(builtFile), false, 'unreviewed candidate ZIP must not enter the production build');
    assert.match(productHtml, /发行许可待确认/);
    assert.doesNotMatch(productHtml, new RegExp(`href="${keyguardRelease.downloadPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`));
  }
});
