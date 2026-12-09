#!/usr/bin/env node
/**
 * 420 Beans blog admin CLI (local reusable tool).
 * Uses existing /api/admin-login (HMAC) or a provided bearer token.
 * No secrets are printed. No DB schema changes. No deploy.
 *
 * Env:
 *   BLOG_BASE_URL=https://420beans.vercel.app   (default)
 *   BLOG_ADMIN_TOKEN=...                         (optional, bearer token)
 *   BLOG_ADMIN_PASSWORD=...                      (optional, used only to obtain token via /api/admin-login)
 */
import process from 'node:process';

const BASE = (process.env.BLOG_BASE_URL || 'https://420beans.vercel.app').replace(/\/$/, '');
const TOKEN_ENV = process.env.BLOG_ADMIN_TOKEN || '';
const PASS_ENV = process.env.BLOG_ADMIN_PASSWORD || '';

function usage() {
  console.log(`Usage:
  node scripts/blog-admin.mjs list [--locale bg|en] [--status draft|published|scheduled|archived|all]
  node scripts/blog-admin.mjs get --id <uuid> | --slug <slug> [--locale bg|en]
  node scripts/blog-admin.mjs find --query "text" [--locale bg|en] [--status all]
  node scripts/blog-admin.mjs create --file article.json
  node scripts/blog-admin.mjs update --id <uuid> --file patch.json
  node scripts/blog-admin.mjs publish --id <uuid>
  node scripts/blog-admin.mjs unpublish --id <uuid>
  node scripts/blog-admin.mjs archive --id <uuid>
  node scripts/blog-admin.mjs restore --id <uuid>
  node scripts/blog-admin.mjs duplicates [--title "..."] [--slug "..."] [--locale bg|en]

JSON file fields (create/update): title, slug, locale, excerpt, content, cover_image_url, tags, seo_title, seo_description, translation_group_id, status, published_at, scheduled_at, action.
Auth: set BLOG_ADMIN_TOKEN or BLOG_ADMIN_PASSWORD in env (never paste secrets in chat).`);
}

function arg(name, def = '') {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return def;
  return process.argv[i + 1] ?? def;
}
function has(name) { return process.argv.includes(`--${name}`); }

async function readJsonFile(file) {
  const fs = await import('node:fs/promises');
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

async function getToken() {
  if (TOKEN_ENV) return TOKEN_ENV;
  if (!PASS_ENV) throw new Error('Missing auth. Set BLOG_ADMIN_TOKEN or BLOG_ADMIN_PASSWORD in env.');
  const res = await fetch(`${BASE}/api/admin-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASS_ENV })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) throw new Error(`Login failed: ${data.error || res.status}`);
  return data.token;
}

async function api(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!res.ok) {
    const err = new Error(data.error || data.message || `HTTP ${res.status}`);
    err.status = res.status; err.data = data; throw err;
  }
  return data;
}

function pickPost(data) {
  if (!data) return null;
  if (data.post) return data.post;
  if (Array.isArray(data.posts)) return data.posts[0] || null;
  return null;
}

function print(obj) { console.log(JSON.stringify(obj, null, 2)); }

async function main() {
  const cmd = process.argv[2];
  if (!cmd || cmd === '--help' || cmd === 'help') return usage();

  if (cmd === 'list') {
    const token = await getToken().catch(() => '');
    const locale = arg('locale', '');
    const status = arg('status', 'all');
    const qs = new URLSearchParams();
    if (locale) qs.set('locale', locale);
    if (status) qs.set('status', status);
    qs.set('limit', arg('limit', '100'));
    const data = await api(`/api/posts?${qs.toString()}`, { token });
    return print(data);
  }

  if (cmd === 'get') {
    const token = await getToken().catch(() => '');
    const id = arg('id', '');
    const slug = arg('slug', '');
    const locale = arg('locale', '');
    const qs = new URLSearchParams();
    if (id) qs.set('id', id);
    if (slug) qs.set('slug', slug);
    if (locale) qs.set('locale', locale);
    const data = await api(`/api/posts?${qs.toString()}`, { token });
    return print(data);
  }

  if (cmd === 'find') {
    const token = await getToken().catch(() => '');
    const q = (arg('query', '') || '').toLowerCase();
    const locale = arg('locale', '');
    const status = arg('status', 'all');
    const qs = new URLSearchParams();
    if (locale) qs.set('locale', locale);
    if (status) qs.set('status', status);
    qs.set('limit', arg('limit', '100'));
    const data = await api(`/api/posts?${qs.toString()}`, { token });
    const posts = (data.posts || []).filter(p => {
      const hay = `${p.title||''} ${p.slug||''} ${p.excerpt||''} ${(p.tags||[]).join(' ')}`.toLowerCase();
      return !q || hay.includes(q);
    });
    return print({ posts, total: posts.length });
  }

  if (cmd === 'duplicates') {
    const token = await getToken().catch(() => '');
    const title = (arg('title', '') || '').trim().toLowerCase();
    const slug = (arg('slug', '') || '').trim().toLowerCase();
    const locale = arg('locale', '');
    const qs = new URLSearchParams({ status: 'all', limit: '200' });
    if (locale) qs.set('locale', locale);
    const data = await api(`/api/posts?${qs.toString()}`, { token });
    const posts = (data.posts || []).filter(p => {
      const t = String(p.title||'').trim().toLowerCase();
      const s = String(p.slug||'').trim().toLowerCase();
      const l = String(p.locale||'').trim().toLowerCase();
      return (title && t === title) || (slug && s === slug && (!locale || l === locale));
    });
    return print({ duplicates: posts, count: posts.length });
  }

  if (cmd === 'create') {
    const token = await getToken();
    const body = await readJsonFile(arg('file'));
    const data = await api('/api/posts', { method: 'POST', token, body });
    return print(data);
  }

  if (cmd === 'update') {
    const token = await getToken();
    const id = arg('id');
    if (!id) throw new Error('Missing --id');
    const body = await readJsonFile(arg('file'));
    const data = await api(`/api/posts?id=${encodeURIComponent(id)}`, { method: 'PUT', token, body });
    return print(data);
  }

  if (['publish','unpublish','archive','restore'].includes(cmd)) {
    const token = await getToken();
    const id = arg('id');
    if (!id) throw new Error('Missing --id');
    const map = { publish: 'published', unpublish: 'draft', archive: 'archived', restore: 'draft' };
    const body = { status: map[cmd], action: cmd === 'publish' ? 'publish' : cmd === 'unpublish' ? 'unpublish' : cmd };
    if (cmd === 'publish' && !has('keep-date')) body.published_at = new Date().toISOString();
    const data = await api(`/api/posts?id=${encodeURIComponent(id)}`, { method: 'PUT', token, body });
    return print(data);
  }

  throw new Error(`Unknown command: ${cmd}`);
}

main().catch(err => {
  console.error(JSON.stringify({ error: err.message, status: err.status || null, data: err.data || null }));
  process.exit(1);
});
