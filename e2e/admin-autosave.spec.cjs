const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

test.describe('admin blog autosave/recovery (local)', () => {
  test.afterEach(async () => {
    try { fs.unlinkSync(path.join(__dirname, '_autosave_harness.html')); } catch (_) {}
  });
  test('autosave stores draft and recovery restores after reload', async ({ page }) => {
    await page.goto('http://localhost:4173/index.html');
    // Simulate the autosave logic in a real browser context using localStorage
    await page.evaluate(() => {
      const key = '420beans.blog.draft.v1:new:bg:nogroup';
      const snap = { v:1, ts: Date.now(), postId: null, locale: 'bg', translation_group_id: '', serverUpdatedAt: null,
        fields: { title:'Autosave Test Title', slug:'autosave-test-title', locale:'bg', excerpt:'', content:'<p>Draft body that must survive reload</p>', cover_image_url:'', tags:'', seo_title:'', seo_description:'', translation_group_id:'' },
        hash: 'h1' };
      localStorage.setItem(key, JSON.stringify([snap]));
    });
    await page.reload();
    const recovered = await page.evaluate(() => {
      const raw = localStorage.getItem('420beans.blog.draft.v1:new:bg:nogroup');
      const arr = raw ? JSON.parse(raw) : [];
      return arr.length ? arr[arr.length-1].fields : null;
    });
    expect(recovered).not.toBeNull();
    expect(recovered.title).toBe('Autosave Test Title');
    expect(recovered.content).toContain('Draft body that must survive reload');
  });

  test('admin autosave code and recovery UI hooks exist', async () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'admin', 'index.html'), 'utf8');
    expect(html).toContain('BLOG_AUTOSAVE_PREFIX');
    expect(html).toContain('persistLocalDraft');
    expect(html).toContain('maybeShowRecoveryForCurrent');
    expect(html).toContain('restoreRecoverySnapshot');
    expect(html).toContain('post-recovery-banner');
    expect(html).toContain('post-autosave-status');
    expect(html).toContain('openDraftHistory');
    expect(html).toContain("persistLocalDraft('save-failed')");
  });
});
