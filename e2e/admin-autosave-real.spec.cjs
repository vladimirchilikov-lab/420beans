const { test, expect } = require('@playwright/test');

function installApiMocks(page, opts = {}) {
  const state = { saveCalls: 0, lastSave: null, failSaves: !!opts.failSaves, posts: opts.posts || [] };
  return Promise.all([
    page.route('https://cdn.jsdelivr.net/**', async route => {
      await route.fulfill({ status: 200, contentType: 'application/javascript', body: "window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>({}),signInWithPassword:async()=>({data:null,error:{message:'stub'}})}})};" });
    }),
    page.route('**/api/posts**', async route => {
      const req = route.request();
      const method = req.method();
      if (method === 'GET') {
        const url = new URL(req.url());
        const id = url.searchParams.get('id');
        if (id) {
          const post = (state.posts || []).find(p => String(p.id) === String(id));
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ posts: post ? [post] : [] }) });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ posts: state.posts || [] }) });
      }
      if (method === 'POST' || method === 'PUT') {
        state.saveCalls += 1;
        let body = {};
        try { body = req.postDataJSON(); } catch (_) {}
        state.lastSave = { method, body, url: req.url() };
        if (state.failSaves) {
          return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Simulated save failure' }) });
        }
        const id = method === 'PUT' ? (new URL(req.url()).searchParams.get('id') || body.id || '11111111-1111-1111-1111-111111111111') : '22222222-2222-2222-2222-222222222222';
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ post: { id, ...body, status: body.status || 'draft', updated_at: '2026-12-04T12:00:00Z', created_at: '2026-12-04T10:00:00Z' } }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    }),
    page.route('**/api/admin**', async route => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, products: [] }) });
    }),
  ]).then(() => state);
}

async function openAdmin(page) {
  await page.goto('http://localhost:4173/admin/index.html');
  await page.waitForFunction(() => typeof window.openPostModal === 'function', null, { timeout: 15000 });
  await page.evaluate(() => {
    try { const lp = document.getElementById('login-panel'); if (lp) lp.style.display = 'none'; } catch(_) {}
    try { const ap = document.getElementById('admin-panel'); if (ap) ap.style.display = 'block'; } catch(_) {}
    try { sessionStorage.setItem('supabase_access_token','test-token'); } catch(_) {}
  });
}

async function openNewDraft(page) {
  await page.evaluate(() => window.openPostModal());
  await page.waitForSelector('#post-modal.open', { timeout: 10000 });
}

test.describe('admin blog autosave/recovery (real DOM)', () => {
  test('autosave + reload recovery restores fields', async ({ page }) => {
    const state = await installApiMocks(page, { posts: [] });
    await openAdmin(page);
    await openNewDraft(page);

    await page.fill('#p-title', 'Recovery title');
    await page.fill('#p-slug', 'recovery-title');
    await page.fill('#p-excerpt', 'Recovery excerpt');
    await page.fill('#p-content', '<p>Recovery content</p>');
    await page.fill('#p-tags', 'coffee, recovery');
    await page.fill('#p-seo-title', 'SEO recovery');
    await page.fill('#p-seo-desc', 'SEO desc');
    await page.waitForTimeout(1800);
    await expect(page.locator('#post-autosave-status')).toContainText(/Autosaved locally|Local draft up to date/);
    expect(state.saveCalls).toBe(0);

    await page.reload();
    await page.waitForFunction(() => typeof window.openPostModal === 'function', null, { timeout: 15000 });
    await page.evaluate(() => { try { document.getElementById('login-panel').style.display='none'; } catch(_){} try { document.getElementById('admin-panel').style.display='block'; } catch(_){} });
    await openNewDraft(page);
    await expect(page.locator('#post-recovery-banner')).toBeVisible();
    await expect(page.locator('#post-recovery-banner')).toContainText(/Local draft found/i);

    await page.click('#recover-draft-btn');
    await expect(page.locator('#p-title')).toHaveValue('Recovery title');
    await expect(page.locator('#p-slug')).toHaveValue('recovery-title');
    await expect(page.locator('#p-excerpt')).toHaveValue('Recovery excerpt');
    await expect(page.locator('#p-content')).toHaveValue('<p>Recovery content</p>');
    await expect(page.locator('#p-tags')).toHaveValue('coffee, recovery');
    await expect(page.locator('#p-seo-title')).toHaveValue('SEO recovery');
    await expect(page.locator('#p-seo-desc')).toHaveValue('SEO desc');
  });

  test('discard removes local snapshot and keeps server/editor state', async ({ page }) => {
    await installApiMocks(page, { posts: [] });
    await openAdmin(page);
    await openNewDraft(page);
    await page.fill('#p-title', 'Discard me');
    await page.fill('#p-content', '<p>discard</p>');
    await page.waitForTimeout(1800);

    await page.reload();
    await page.waitForFunction(() => typeof window.openPostModal === 'function', null, { timeout: 15000 });
    await page.evaluate(() => { try { document.getElementById('login-panel').style.display='none'; } catch(_){} try { document.getElementById('admin-panel').style.display='block'; } catch(_){} });
    await openNewDraft(page);
    await expect(page.locator('#post-recovery-banner')).toBeVisible();
    await page.click('#discard-draft-btn');
    await expect(page.locator('#post-recovery-banner')).toBeHidden();
    await expect(page.locator('#p-title')).toHaveValue('');
    await expect(page.locator('#p-content')).toHaveValue('');

    await page.reload();
    await page.waitForFunction(() => typeof window.openPostModal === 'function', null, { timeout: 15000 });
    await page.evaluate(() => { try { document.getElementById('login-panel').style.display='none'; } catch(_){} try { document.getElementById('admin-panel').style.display='block'; } catch(_){} });
    await openNewDraft(page);
    await expect(page.locator('#post-recovery-banner')).toBeHidden();
  });

  test('keep both dismisses banner without applying snapshot', async ({ page }) => {
    await installApiMocks(page, { posts: [] });
    await openAdmin(page);
    await openNewDraft(page);
    await page.fill('#p-title', 'Keep both title');
    await page.fill('#p-content', '<p>keep both</p>');
    await page.waitForTimeout(1800);

    await page.reload();
    await page.waitForFunction(() => typeof window.openPostModal === 'function', null, { timeout: 15000 });
    await page.evaluate(() => { try { document.getElementById('login-panel').style.display='none'; } catch(_){} try { document.getElementById('admin-panel').style.display='block'; } catch(_){} });
    await openNewDraft(page);
    await expect(page.locator('#post-recovery-banner')).toBeVisible();
    await page.click('#dismiss-draft-btn');
    await expect(page.locator('#post-recovery-banner')).toBeHidden();
    // editor should remain empty/new (not restored)
    await expect(page.locator('#p-title')).toHaveValue('');
    // snapshot should still exist in localStorage
    const hasSnap = await page.evaluate(() => !!localStorage.getItem('420beans.blog.draft.v1:new:bg:nogroup'));
    expect(hasSnap).toBe(true);
  });

  test('save failure preserves content and local draft remains recoverable', async ({ page }) => {
    const state = await installApiMocks(page, { posts: [], failSaves: true });
    await openAdmin(page);
    await page.evaluate(() => { window.confirm = () => true; });
    await openNewDraft(page);
    await page.fill('#p-title', 'Failing draft');
    await page.fill('#p-slug', 'failing-draft');
    await page.fill('#p-content', '<p>Must survive failure</p>');
    await page.waitForTimeout(1800);
    await page.click('#save-post-btn');
    await page.waitForTimeout(1200);

    expect(state.saveCalls).toBeGreaterThan(0);
    await expect(page.locator('#post-modal.open')).toBeVisible();
    await expect(page.locator('#p-title')).toHaveValue('Failing draft');
    await expect(page.locator('#p-content')).toHaveValue('<p>Must survive failure</p>');

    await page.reload();
    await page.waitForFunction(() => typeof window.openPostModal === 'function', null, { timeout: 15000 });
    await page.evaluate(() => { try { document.getElementById('login-panel').style.display='none'; } catch(_){} try { document.getElementById('admin-panel').style.display='block'; } catch(_){} });
    await openNewDraft(page);
    await expect(page.locator('#post-recovery-banner')).toBeVisible();
    await page.click('#recover-draft-btn');
    await expect(page.locator('#p-title')).toHaveValue('Failing draft');
    await expect(page.locator('#p-content')).toHaveValue('<p>Must survive failure</p>');
  });

  test('successful save clears matching local draft snapshot', async ({ page }) => {
    const state = await installApiMocks(page, { posts: [] });
    await openAdmin(page);
    await page.evaluate(() => { window.confirm = () => true; });
    await openNewDraft(page);
    await page.fill('#p-title', 'Save clear title');
    await page.fill('#p-slug', 'save-clear-title');
    await page.fill('#p-content', '<p>save clear</p>');
    await page.waitForTimeout(1800);
    // snapshot exists
    let hasSnap = await page.evaluate(() => !!localStorage.getItem('420beans.blog.draft.v1:new:bg:nogroup'));
    expect(hasSnap).toBe(true);

    await page.click('#save-post-btn');
    await page.waitForTimeout(1500);
    expect(state.saveCalls).toBeGreaterThan(0);
    hasSnap = await page.evaluate(() => {
      const k1 = localStorage.getItem('420beans.blog.draft.v1:new:bg:nogroup');
      const k2 = localStorage.getItem('420beans.blog.draft.v1:22222222-2222-2222-2222-222222222222:bg:nogroup');
      return !!(k1 || k2);
    });
    expect(hasSnap).toBe(false);
  });

  test('BG/EN new draft snapshots are isolated by locale', async ({ page }) => {
    await installApiMocks(page, { posts: [] });
    await openAdmin(page);
    await openNewDraft(page);
    await page.fill('#p-title', 'BG title');
    await page.fill('#p-content', '<p>BG content</p>');
    await page.waitForTimeout(1800);

    // switch to EN (new draft) and create different snapshot
    await page.evaluate(() => window.setPostLocale('en'));
    await page.fill('#p-title', 'EN title');
    await page.fill('#p-content', '<p>EN content</p>');
    await page.waitForTimeout(1800);

    const keys = await page.evaluate(() => ({
      bg: !!localStorage.getItem('420beans.blog.draft.v1:new:bg:nogroup'),
      en: !!localStorage.getItem('420beans.blog.draft.v1:new:en:nogroup')
    }));
    expect(keys.bg).toBe(true);
    expect(keys.en).toBe(true);

    // reload and recover EN
    await page.reload();
    await page.waitForFunction(() => typeof window.openPostModal === 'function', null, { timeout: 15000 });
    await page.evaluate(() => { try { document.getElementById('login-panel').style.display='none'; } catch(_){} try { document.getElementById('admin-panel').style.display='block'; } catch(_){} });
    await page.evaluate(() => window.openPostModal());
    await page.waitForSelector('#post-modal.open', { timeout: 10000 });
    // dismiss BG banner if present, then switch to EN
    if (await page.locator('#post-recovery-banner').isVisible()) {
      await page.click('#dismiss-draft-btn');
      await page.waitForTimeout(100);
    }
    await page.evaluate(() => { window.setPostLocale('en'); window.maybeShowRecoveryForCurrent(); });
    await expect(page.locator('#post-recovery-banner')).toBeVisible({ timeout: 5000 });
    await page.click('#recover-draft-btn');
    await expect(page.locator('#p-title')).toHaveValue('EN title');
    await expect(page.locator('#p-content')).toHaveValue('<p>EN content</p>');

    // switch to BG and recover
    await page.evaluate(() => { window.setPostLocale('bg'); window.maybeShowRecoveryForCurrent(); });
    await expect(page.locator('#post-recovery-banner')).toBeVisible({ timeout: 5000 });
    await page.click('#recover-draft-btn');
    await expect(page.locator('#p-title')).toHaveValue('BG title');
    await expect(page.locator('#p-content')).toHaveValue('<p>BG content</p>');
  });
});
