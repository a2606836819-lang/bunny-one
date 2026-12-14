import { test, expect } from '@playwright/test';

test('home navigation opens project directory and calculator card', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: '探索我的项目' })).toBeVisible();
  await page.getByRole('button', { name: '探索我的项目' }).click();
  await expect(page.locator('#section-projects')).toBeVisible();
  await page.locator('.project-marquee-tag[data-project-id="calculator"]').click();
  await expect(page.locator('#timeline-project-calculator')).toBeVisible();
  const qr = page.locator('#timeline-project-calculator img[src*="parametric-calculator-wechat"]');
  await expect(qr).toBeVisible();
  expect(await qr.evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);
});

test('KeyGuard story to product navigation survives refresh, back, and forward', async ({ page }) => {
  await page.goto('/keyguard/');
  await expect(page).toHaveURL(/#section-projects$/);
  await expect(page.locator('#kg-story')).toBeVisible();
  await page.locator('#kg-story .kg-product-entry a').click();
  await expect(page).toHaveURL(/\/keyguard\/product\/$/);
  await expect(page.getByRole('heading', { name: '让每一次键盘输入，都准确可靠。' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/#section-projects$/);
  await expect(page.locator('#kg-story')).toBeVisible();
  await page.reload();
  await expect(page.locator('#kg-story')).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/\/keyguard\/product\/$/);
});

test('KeyGuard product mobile menu toggles accessibly and FAQ disclosure works', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/keyguard/product/');
  const menuButton = page.locator('#kg-product-mobile-menu-btn');
  const menu = page.locator('#kg-product-mobile-menu');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await menuButton.click();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
  await expect(menuButton).toHaveAttribute('aria-label', '关闭导航菜单');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await page.locator('#faq summary').first().click();
  await expect(page.locator('#faq details').first()).toHaveAttribute('open', '');
});

test('homepage mobile drawer opens, navigates, and closes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const menuButton = page.locator('#mobile-menu-btn');
  const drawer = page.locator('#mobile-drawer');
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await menuButton.click();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
  await expect(drawer).toBeVisible();
  await page.locator('#mobile-drawer .mobile-nav-btn').filter({ hasText: '我的项目' }).click();
  await expect(page.locator('#section-projects')).toBeVisible();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(drawer).toBeHidden();
});

test('calculator computes, handles invalid numbers, and persists isolated history', async ({ page }) => {
  await page.goto('/projects/parametric-calculator.html');
  await page.evaluate(() => localStorage.clear());
  await page.locator('#A').fill('100');
  await page.locator('#G').fill('10');
  await page.locator('#B').fill('50');
  await page.locator('#alpha').selectOption('0.6');
  await page.locator('#K').selectOption('0.975');
  await page.getByRole('button', { name: '开始计算' }).click();
  await expect(page.locator('#result-c .result-value')).toHaveText('78.25');
  await expect(page.locator('#result-c .reference-note')).toContainText('计算结果仅供参考');
  await expect(page.locator('#historyList')).toContainText('C = 78.25');
  await page.reload();
  await expect(page.locator('#historyList')).toContainText('C = 78.25');
  await page.locator('#A').fill('1e101');
  await page.locator('#alpha').selectOption('0.5');
  await page.locator('#K').selectOption('0.98');
  await page.getByRole('button', { name: '开始计算' }).click();
  await expect(page.locator('#error-c')).toContainText('超出支持范围');
  await expect(page.locator('#result-c')).toBeHidden();
});

test('learning log matrix, timeline filter, and table of contents are interactive', async ({ page }) => {
  await page.goto('/logs/ai-collaborative-rd.html');
  await expect(page.locator('#productMatrix .capability-name')).toHaveCount(8);
  await expect(page.locator('#productMatrix .capability-dot')).toHaveCount(48);
  await page.locator('#productMatrix .capability-name[data-tool="codex"]').click();
  await expect(page.locator('#capabilityDetail')).toContainText('Codex');
  await page.locator('#tocBtn').click();
  await expect(page.locator('#tocOverlay')).toHaveClass(/open/);
  await page.locator('#tocClose').click();
  await expect(page.locator('#tocOverlay')).not.toHaveClass(/open/);
  await page.locator('.filter-pill[data-phase="1"]').click();
  await expect(page.locator('.filter-pill[data-phase="1"]')).toHaveClass(/active/);
});

test('remaining learning logs load their real content', async ({ page }) => {
  for (const [route, marker] of [
    ['/logs/second-curve.html', '第二曲线'],
    ['/logs/web-haptics.html', '触觉'],
  ]) {
    const response = await page.goto(route);
    expect(response?.status()).toBe(200);
    await expect(page.locator('body')).toContainText(marker);
  }
});

test('unknown paths render the custom 404 page', async ({ page }) => {
  const response = await page.goto('/web-test-001-missing-route');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: '这个页面暂时找不到' })).toBeVisible();
  await expect(page.getByRole('link', { name: '返回首页' })).toHaveAttribute('href', '/');
});

test('core routes raise no browser console or uncaught page errors', async ({ page }) => {
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  for (const route of ['/', '/keyguard/', '/keyguard/product/', '/projects/parametric-calculator.html', '/logs/ai-collaborative-rd.html']) {
    await page.goto(route);
    await expect.poll(() => page.evaluate(() => document.readyState)).toBe('complete');
  }
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('core pages fit the required desktop, tablet, and phone widths', async ({ page }) => {
  const routes = ['/', '/keyguard/', '/keyguard/product/', '/projects/parametric-calculator.html', '/logs/ai-collaborative-rd.html'];
  for (const width of [1920, 1440, 768, 390, 360]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of routes) {
      await page.goto(route);
      const dimensions = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
      expect(dimensions.content, `${route} at ${width}px overflows: ${JSON.stringify(dimensions)}`).toBeLessThanOrEqual(dimensions.viewport);
    }
  }
});
