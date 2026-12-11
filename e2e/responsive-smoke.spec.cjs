const { test, expect } = require('@playwright/test');
const { spawn } = require('child_process');
const path = require('path');

let server;
const PORT = 4175;
const BASE = `http://localhost:${PORT}`;
const viewports = [
  { name: '360x800', width: 360, height: 800 },
  { name: '390x844', width: 390, height: 844 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: '1440x900', width: 1440, height: 900 },
];

test.beforeAll(async () => {
  server = spawn(process.execPath, ['scripts/demo-server.mjs'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('demo server start timeout')), 10000);
    server.stdout.on('data', d => { if (String(d).includes('DEMO server')) { clearTimeout(timeout); resolve(); } });
    server.on('exit', code => { clearTimeout(timeout); reject(new Error('demo server exited ' + code)); });
  });
});
test.afterAll(async () => { try { server && server.kill(); } catch (_) {} });

for (const vp of viewports) {
  test.describe(`responsive ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test('homepage/catalog has no horizontal overflow and key controls visible', async ({ page }) => {
      await page.goto(BASE + '/index.html');
      await page.waitForSelector('.product-card', { timeout: 15000 });
      const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);
      expect(noOverflow).toBe(true);
      await expect(page.locator('body')).toBeVisible();
      await expect(page.locator('.product-card').first()).toBeVisible();
    });

    test('product detail has no horizontal overflow', async ({ page }) => {
      await page.goto(BASE + '/index.html');
      await page.waitForSelector('.product-card', { timeout: 15000 });
      await page.locator('.product-card .product-name').first().click();
      await page.waitForURL(/product\.html\?id=/);
      await expect(page.locator('.pd-title')).toBeVisible({ timeout: 10000 });
      const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);
      expect(noOverflow).toBe(true);
      await expect(page.locator('#pdAdd')).toBeVisible();
    });

    test('blog listing has no horizontal overflow', async ({ page }) => {
      await page.goto(BASE + '/blog.html');
      await page.waitForTimeout(1000);
      const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);
      expect(noOverflow).toBe(true);
    });
  });
}
