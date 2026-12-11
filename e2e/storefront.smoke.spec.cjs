const { test, expect } = require('@playwright/test');

const PRODUCTS = [{"id":"p1","name":"Jimma Makhore","description":"Spices · Herb · Orange · Bright Acidity","price":1400,"price_500":2800,"price_1000":5600,"image":"","category":"filter","roast":45,"badge":"bestseller","en":{"region":"Ethiopia · Medium Roast · Natural","name":"Jimma Makhore","process":"Natural process","notes":"Spices · Herb · Orange · Bright Acidity"},"bg":{"region":"Етиопия · Средно печене · Натурален","name":"Джима Махоре","process":"Натурален процес","notes":"Подправки · Билки · Портокал · Ярка киселинност"}},{"id":"p2","name":"Huila Nocturne","description":"Dark Cherry · Cocoa · Walnut · Vanilla","price":1600,"price_500":3200,"price_1000":6400,"image":"","category":"filter espresso","roast":60,"badge":"","en":{"region":"Colombia · Medium Roast · Honey","name":"Huila Nocturne","process":"Honey process","notes":"Dark Cherry · Cocoa · Walnut · Vanilla"},"bg":{"region":"Колумбия · Средно печене · Honey","name":"Уила Ноктюрн","process":"Honey процес","notes":"Тъмна череша · Какао · Орех · Ванилия"}},{"id":"p3","name":"Antigua Dusk","description":"Cedar · Dark Chocolate · Smoky · Molasses","price":1300,"price_500":2600,"price_1000":5200,"image":"","category":"espresso","roast":82,"badge":"new","en":{"region":"Guatemala · Dark Roast · Washed","name":"Antigua Dusk","process":"Washed process","notes":"Cedar · Dark Chocolate · Smoky · Molasses"},"bg":{"region":"Гватемала · Тъмно печене · Промит","name":"Антигуа Здрач","process":"Промит процес","notes":"Кедър · Тъмен шоколад · Опушено · Меласа"}},{"id":"m1","name":"Mischief Tee","description":"100% organic cotton · Oversized fit · 3 colours","price":1800,"price_500":3600,"price_1000":7200,"image":"","category":"merch","roast":0,"badge":"","en":{"region":"Merch · Apparel","name":"Mischief Tee","process":"","notes":"100% organic cotton · Oversized fit · 3 colours"},"bg":{"region":"Мърч · Дрехи","name":"Mischief Тениска","process":"","notes":"100% органичен памук · Оувърсайз · 3 цвята"}},{"id":"m2","name":"Reusable Filter","description":"Stainless steel · Pour-over compatible · Zero waste","price":900,"price_500":1800,"price_1000":3600,"image":"","category":"merch","roast":0,"badge":"","en":{"region":"Merch · Accessories","name":"Reusable Filter","process":"","notes":"Stainless steel · Pour-over compatible · Zero waste"},"bg":{"region":"Мърч · Аксесоари","name":"Многократен Филтър","process":"","notes":"Неръждаема стомана · Pour-over · Нула отпадъци"}},{"id":"m3","name":"Slow Burn Papers","description":"Unbleached · Extra-slow burn · 50 leaves","price":400,"price_500":800,"price_1000":1600,"image":"","category":"merch","roast":0,"badge":"","en":{"region":"Merch · Lifestyle","name":"Slow Burn Papers","process":"","notes":"Unbleached · Extra-slow burn · 50 leaves"},"bg":{"region":"Мърч · Лайфстайл","name":"Бавно горящи листчета","process":"","notes":"Небелени · Бавно горене · 50 броя"}}];

test.describe('storefront smoke (mocked/local)', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/products', async route => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ products: PRODUCTS, source: 'test' }) });
    });
  });

  test('index loads products and cart persists after reload', async ({ page }) => {
    await page.goto('http://localhost:4173/index.html');
    await page.waitForSelector('.product-card', { timeout: 15000 });
    await page.waitForFunction(() => window.CATALOG && Object.keys(window.CATALOG).length > 0, null, { timeout: 10000 });
    await page.locator('.product-card .product-add').first().click();
    await expect(page.locator('#cartCount')).not.toHaveText('0', { timeout: 5000 });
    await expect(page.locator('#cartBody .cart-item')).toHaveCount(1);
    await page.reload();
    await page.waitForSelector('.product-card', { timeout: 15000 });
    await expect(page.locator('#cartCount')).not.toHaveText('0', { timeout: 5000 });
    await expect(page.locator('#cartBody .cart-item')).toHaveCount(1);
  });

  test('product detail page renders and can add to cart', async ({ page }) => {
    await page.goto('http://localhost:4173/index.html');
    await page.waitForSelector('.product-card', { timeout: 15000 });
    await page.waitForFunction(() => window.CATALOG && Object.keys(window.CATALOG).length > 0, null, { timeout: 10000 });
    const firstId = await page.locator('.product-card').first().getAttribute('data-product-id');
    await page.locator('.product-card .product-name').first().click();
    await page.waitForURL(/product\.html\?id=/, { timeout: 10000 });
    await page.waitForFunction((id) => window.CATALOG && window.CATALOG[id], firstId, { timeout: 15000 });
    await expect(page.locator('.pd-title')).toBeVisible({ timeout: 10000 });
    await page.locator('#pdAdd').click();
    await expect(page.locator('#cartCount')).not.toHaveText('0', { timeout: 5000 });
  });

  test('checkout handoff is attempted with mocked API', async ({ page }) => {
    await page.route('https://example.test/**', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>ok</h1>' }));
    const reqPromise = page.waitForRequest('**/api/checkout', { timeout: 10000 });
    await page.route('**/api/checkout', async route => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ url: 'https://example.test/mock-session' }) });
    });
    await page.goto('http://localhost:4173/index.html');
    await page.waitForSelector('.product-card', { timeout: 15000 });
    await page.waitForFunction(() => window.CATALOG && Object.keys(window.CATALOG).length > 0, null, { timeout: 10000 });
    await page.locator('.product-card .product-add').first().click();
    await expect(page.locator('#cartCount')).not.toHaveText('0', { timeout: 5000 });
    await page.locator('#checkoutBtn').click();
    await reqPromise;
  });

  test('product detail shows not-found for invalid id', async ({ page }) => {
    await page.goto('http://localhost:4173/product.html?id=missing-product');
    await page.waitForFunction(() => window._productSource && window._productSource !== 'unknown', null, { timeout: 15000 }).catch(()=>{});
    await expect(page.locator('#productDetail')).toContainText(/not found|не е намерен/i, { timeout: 15000 });
  });

  test('cart quantity change and remove persist', async ({ page }) => {
    await page.goto('http://localhost:4173/index.html');
    await page.waitForSelector('.product-card', { timeout: 15000 });
    await page.locator('.product-card .product-add').first().click();
    await expect(page.locator('#cartBody .cart-item')).toHaveCount(1);
    await page.locator('.qty-controls .qty-btn', { hasText: '+' }).first().click();
    await expect(page.locator('.qty-num').first()).toHaveText('2');
    await page.locator('.cart-item-remove').first().click();
    await expect(page.locator('#cartBody .cart-item')).toHaveCount(0);
    await page.reload();
    await page.waitForSelector('#cartCount', { timeout: 10000 });
    await expect(page.locator('#cartCount')).toHaveText('0');
  });

});
