#!/usr/bin/env node
/**
 * 420 Beans local DEMO server (explicit demo mode).
 * - Serves static site files from repo root.
 * - Provides local mock/demo API responses for storefront/blog/admin flows.
 * - NEVER use as production server. No real Stripe charges. No remote DB writes.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');
const port = Number(process.env.PORT || 4173);
const DEMO = true;

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

function send(res, status, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  res.writeHead(status, { 'Content-Length': buf.length, ...headers });
  res.end(buf);
}
function json(res, status, obj) {
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-420Beans-Demo': '1' });
}
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

function loadProducts() {
  const raw = readJson(path.join(root, 'products.json'));
  return raw.map(p => ({
    id: p.id,
    category: p.category || 'filter',
    badge: p.badge || '',
    image: p.image || '',
    price: Math.round((p.price || 0) * 100),
    price_500: Math.round(((p.price_500 != null ? p.price_500 : (p.price || 0) * 2)) * 100),
    price_1000: Math.round(((p.price_1000 != null ? p.price_1000 : (p.price || 0) * 4)) * 100),
    roast: p.roast === null || p.roast === undefined ? 50 : p.roast,
    stripeLink: p.stripeLink || '',
    en: {
      name: (p.en && p.en.name) ? p.en.name : (p.name || ''),
      region: (p.en && p.en.region) ? p.en.region : (p.category || ''),
      notes: (p.en && p.en.notes) ? p.en.notes : (p.description || ''),
      process: (p.en && p.en.process) ? p.en.process : ''
    },
    bg: {
      name: (p.bg && p.bg.name) ? p.bg.name : (p.name || ''),
      region: (p.bg && p.bg.region) ? p.bg.region : (p.category || ''),
      notes: (p.bg && p.bg.notes) ? p.bg.notes : (p.description || ''),
      process: (p.bg && p.bg.process) ? p.bg.process : ''
    }
  }));
}

const demoPosts = [
  {
    id: 'demo-post-bg-1',
    title: 'Как да изберем кафе за еспресо',
    slug: 'kak-da-izberem-kafe-za-espresso',
    locale: 'bg',
    excerpt: 'Кратък демо материал за избор на еспресо кафе.',
    content: '<p>Това е демо статия за локалната демонстрация на 420 Beans. Тя показва как блогът изглежда в интерфейса.</p><p>За реално публикуване се използва админ панелът и бекендът.</p>',
    cover_image_url: 'https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?w=1200&q=80',
    status: 'published',
    tags: ['espresso', 'guide'],
    published_at: '2026-12-01T09:00:00Z',
    created_at: '2026-12-01T09:00:00Z',
    updated_at: '2026-12-01T09:00:00Z',
    translation_group_id: 'demo-group-1'
  },
  {
    id: 'demo-post-en-1',
    title: 'How to choose espresso coffee',
    slug: 'how-to-choose-espresso-coffee',
    locale: 'en',
    excerpt: 'A short demo article for choosing espresso coffee.',
    content: '<p>This is a demo article for the local 420 Beans demo. It shows how the blog looks in the interface.</p><p>Real publishing uses the admin panel and backend.</p>',
    cover_image_url: 'https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?w=1200&q=80',
    status: 'published',
    tags: ['espresso', 'guide'],
    published_at: '2026-12-01T09:00:00Z',
    created_at: '2026-12-01T09:00:00Z',
    updated_at: '2026-12-01T09:00:00Z',
    translation_group_id: 'demo-group-1'
  }
];

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return { _raw: raw }; }
}

function serveFile(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  if (p === '/admin' || p === '/admin/') p = '/admin/index.html';
  const file = path.normalize(path.join(root, p));
  if (!file.startsWith(root)) return send(res, 403, 'Forbidden');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
    let body = data;
    const ext = path.extname(file).toLowerCase();
    // Demo-only: auto-hide admin login when ?demo=1 on localhost demo server.
    if (ext === '.html' && p.endsWith('/admin/index.html') && url.searchParams.get('demo') === '1') {
      const inject = `<script>(function(){window.addEventListener('DOMContentLoaded',function(){try{var ls=document.getElementById('login-screen'); if(ls) ls.style.display='none'; var app=document.getElementById('app')||document.querySelector('main')||document.body; if(app && app!==document.body && app.style) app.style.display='block'; document.body.classList.add('demo-admin'); var b=document.createElement('div'); b.textContent='DEMO MODE: local mock admin (no remote DB writes)'; b.style.cssText='position:fixed;z-index:99999;left:12px;right:12px;bottom:12px;background:#7c2d12;color:#fff;padding:10px 14px;border-radius:10px;font:14px/1.4 sans-serif;text-align:center'; document.body.appendChild(b);}catch(e){console.warn('demo inject',e);}});})();</script>`;
      body = Buffer.from(String(data).replace(/<\/body>\s*<\/html>\s*$/i, inject + '</body></html>'));
    }
    // Demo-only: visible banner on success page when demo=1
    if (ext === '.html' && p.endsWith('/success.html') && url.searchParams.get('demo') === '1') {
      const inject = `<script>(function(){window.addEventListener('DOMContentLoaded',function(){try{var b=document.createElement('div'); b.textContent='DEMO MODE: mocked checkout confirmation (no real Stripe payment)'; b.style.cssText='position:fixed;z-index:99999;left:12px;right:12px;bottom:12px;background:#7c2d12;color:#fff;padding:10px 14px;border-radius:10px;font:14px/1.4 sans-serif;text-align:center'; document.body.appendChild(b);}catch(e){}});})();</script>`;
      body = Buffer.from(String(data).replace(/<\/body>\s*<\/html>\s*$/i, inject + '</body></html>'));
    }
    send(res, 200, body, { 'Content-Type': mime[ext] || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-420Beans-Demo': '1' });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://localhost:${port}`);
  const p = url.pathname;

  // DEMO API
  if (p === '/api/products' && req.method === 'GET') {
    try { return json(res, 200, { products: loadProducts(), source: 'demo-local-products-json' }); }
    catch (e) { return json(res, 500, { error: 'Demo products load failed' }); }
  }

  if (p === '/api/checkout' && req.method === 'POST') {
    const body = await readBody(req);
    const items = Array.isArray(body.items) ? body.items : [];
    if (!items.length) return json(res, 400, { error: 'Cart is empty' });
    // No Stripe call. Explicit demo redirect.
    return json(res, 200, { url: `/success.html?session_id=cs_demo_420beans0001&demo=1`, demo: true, message: 'Demo checkout: no real Stripe session created.' });
  }

  if (p === '/api/order-status' && req.method === 'GET') {
    const sessionId = String(url.searchParams.get('session_id') || '');
    if (sessionId.startsWith('cs_demo_')) return json(res, 200, { status: 'paid', confirmed: true, demo: true });
    return json(res, 200, { status: 'pending', confirmed: false, demo: true });
  }

  if (p === '/api/posts' && req.method === 'GET') {
    const locale = url.searchParams.get('locale');
    const slug = url.searchParams.get('slug');
    let posts = demoPosts.filter(p => p.status === 'published');
    if (locale) posts = posts.filter(p => p.locale === locale);
    if (slug) posts = posts.filter(p => p.slug === slug);
    return json(res, 200, { posts, source: 'demo-local-fixtures' });
  }

  if (p === '/api/sources') {
    if (req.method === 'GET') return json(res, 200, { sources: [], demo: true });
    if (req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE') return json(res, 200, { ok: true, demo: true, message: 'Demo mode: no remote DB write' });
  }

  if (p === '/api/admin') {
    return json(res, 200, { ok: true, demo: true, message: 'Demo mode: no remote DB write' });
  }

  // CORS preflight for local demo
  if (req.method === 'OPTIONS' && p.startsWith('/api/')) {
    return send(res, 200, '', { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type,Authorization' });
  }

  if (p.startsWith('/api/')) {
    return json(res, 501, { error: 'Demo server: endpoint not implemented', path: p, demo: true });
  }

  return serveFile(req, res, url);
});

server.listen(port, () => {
  console.log(`420 Beans DEMO server (LOCAL DEMO MODE - no real Stripe, no remote DB writes)`);
  console.log(`  Home:    http://localhost:${port}/`);
  console.log(`  Shop:    http://localhost:${port}/#shop`);
  console.log(`  Blog:    http://localhost:${port}/blog.html`);
  console.log(`  Admin:   http://localhost:${port}/admin/index.html?demo=1`);
  console.log(`  Success: http://localhost:${port}/success.html?session_id=cs_demo_420beans0001&demo=1`);
});
