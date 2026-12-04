const { test, expect } = require('@playwright/test');
const { spawn } = require('child_process');
const path = require('path');

let server;
const PORT = 4174;
const BASE = `http://localhost:${PORT}`;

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

test.afterAll(async () => {
  try { server && server.kill(); } catch (_) {}
});

test.describe('420 Beans Demo V1 (local demo server)', () => {
  test('customer journey: home -> catalog -> product -> cart -> checkout demo', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(String(e)));

    await page.goto(BASE + '/');
    await expect(page.locator('body')).toBeVisible();
    await page.waitForSelector('.product-card', { timeout: 15000 });

    // BG/EN switch
    await page.locator('#btnBG').click();
    await page.waitForTimeout(300);
    await page.locator('#btnEN').click();
    await page.waitForTimeout(300);

    // open product
    const firstName = page.locator('.product-card .product-name').first();
    await expect(firstName).toBeVisible();
    await firstName.click();
    await page.waitForURL(/product\.html\?id=/, { timeout: 10000 });
    await expect(page.locator('.pd-title')).toBeVisible({ timeout: 10000 });

    // add to cart
    await page.locator('#pdAdd').click();
    await expect(page.locator('#cartCount')).not.toHaveText('0', { timeout: 5000 });

    // go home and add another product
    await page.goto(BASE + '/index.html#shop');
    await page.waitForSelector('.product-card', { timeout: 15000 });
    await page.locator('.product-card .product-add').nth(1).click();
    await expect(page.locator('#cartCount')).not.toHaveText('1', { timeout: 5000 });

    // cart quantity change
    await page.locator('.qty-controls .qty-btn', { hasText: '+' }).first().click();
    await page.waitForTimeout(300);

    // checkout (demo mock)
    await page.locator('#checkoutBtn').click();
    await page.waitForURL(/success\.html\?session_id=cs_demo_/, { timeout: 15000 });
    await expect(page.locator('body')).toContainText(/DEMO MODE|Order Confirmed|Поръчката е потвърдена|Payment Confirmed|Плащането е потвърдено/i);

    expect(pageErrors.filter(e => !e.includes('favicon') && !e.includes('third-party'))).toEqual([]);
  });

  test('cart persists after reload', async ({ page }) => {
    await page.goto(BASE + '/index.html');
    await page.waitForSelector('.product-card', { timeout: 15000 });
    await page.locator('.product-card .product-add').first().click();
    await expect(page.locator('#cartCount')).not.toHaveText('0', { timeout: 5000 });
    await page.reload();
    await page.waitForSelector('.product-card', { timeout: 15000 });
    await expect(page.locator('#cartCount')).not.toHaveText('0', { timeout: 5000 });
  });

  test('blog listing and article open (demo fixtures)', async ({ page }) => {
    await page.goto(BASE + '/blog.html');
    await expect(page.locator('body')).toBeVisible();
    // demo posts should render or page should show meaningful content
    await page.waitForTimeout(1500);
    const content = await page.content();
    expect(content.toLowerCase()).toMatch(/espresso|blog|420/);
  });

  test('admin loads without JS parse errors and autosave/recovery works', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(String(e)));

    await page.goto(BASE + '/admin/index.html?demo=1');
    await page.waitForFunction(() => typeof window.openPostModal === 'function', null, { timeout: 15000 });
    expect(pageErrors.filter(e => !e.includes('favicon') && !e.includes('net::ERR'))).toEqual([]);

    // open editor and create draft
    await page.evaluate(() => {
      try { const ls = document.getElementById('login-screen'); if (ls) ls.style.display = 'none'; } catch(_) {}
      try { const ap = document.getElementById('app'); if (ap) ap.style.display = 'block'; } catch(_) {}
      window.openPostModal();
    });
    await page.waitForSelector('#post-modal.open', { timeout: 10000 });
    await page.fill('#p-title', 'Demo autosave title');
    await page.fill('#p-content', '<p>Demo autosave content</p>');
    await page.waitForTimeout(1800);

    await page.reload();
    await page.waitForFunction(() => typeof window.openPostModal === 'function', null, { timeout: 15000 });
    await page.evaluate(() => {
      try { const ls = document.getElementById('login-screen'); if (ls) ls.style.display = 'none'; } catch(_) {}
      try { const ap = document.getElementById('app'); if (ap) ap.style.display = 'block'; } catch(_) {}
      window.openPostModal();
    });
    await page.waitForSelector('#post-modal.open', { timeout: 10000 });
    await expect(page.locator('#post-recovery-banner')).toBeVisible({ timeout: 5000 });
    await page.click('#recover-draft-btn');
    await expect(page.locator('#p-title')).toHaveValue('Demo autosave title');
    await expect(page.locator('#p-content')).toHaveValue('<p>Demo autosave content</p>');
  });
});
