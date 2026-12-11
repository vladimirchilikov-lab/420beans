'use strict';

// Sitemap generation. Pure helpers + one Vercel-style handler.
// Public data only: static pages + publicly visible posts (published, or
// scheduled-and-due). No secrets, no admin fields.

const { getSiteUrl } = require('./site-url');
const { isPubliclyVisible } = require('./blog-workflow');

const STATIC_PAGES = [
  { path: '/', changefreq: 'weekly', priority: '1.0' },
  { path: '/blog.html', changefreq: 'weekly', priority: '0.8' },
  { path: '/contact.html', changefreq: 'monthly', priority: '0.4' },
  { path: '/shipping.html', changefreq: 'monthly', priority: '0.4' },
  { path: '/returns.html', changefreq: 'monthly', priority: '0.4' },
  { path: '/privacy.html', changefreq: 'monthly', priority: '0.4' },
  { path: '/terms.html', changefreq: 'monthly', priority: '0.4' },
];

const POST_SELECT_FIELDS = 'slug, locale, status, scheduled_at, published_at, updated_at, deleted_at';

function trimBase(siteUrl) {
  return String(siteUrl || getSiteUrl()).replace(/\/+$/, '');
}

// Public article URL. Clean paths are served by the rewrites in vercel.json;
// the legacy /post.html?slug=... form keeps working and canonicalizes here.
function postPath(post) {
  if (!post || !post.slug) return null;
  const locale = post.locale === 'en' ? 'en' : 'bg';
  return '/blog/' + encodeURIComponent(post.slug) + (locale === 'en' ? '?locale=en' : '');
}

function productPath(product) {
  if (!product || !product.id) return null;
  return '/product.html?id=' + encodeURIComponent(product.id);
}

function toIsoDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString();
}

function buildSitemapEntries({ siteUrl, posts = [], products = [], now = new Date(), staticPages = STATIC_PAGES } = {}) {
  const base = trimBase(siteUrl);
  const entries = [];
  const seen = new Set();

  for (const page of staticPages || []) {
    const loc = base + page.path;
    if (seen.has(loc)) continue;
    seen.add(loc);
    entries.push({ loc, changefreq: page.changefreq, priority: page.priority });
  }

  for (const post of posts || []) {
    if (!isPubliclyVisible(post, now)) continue;
    const path = postPath(post);
    if (!path) continue;
    const loc = base + path;
    if (seen.has(loc)) continue;
    seen.add(loc);
    entries.push({
      loc,
      lastmod: toIsoDate(post.updated_at || post.published_at),
      changefreq: 'monthly',
      priority: '0.6',
    });
  }

  for (const product of products || []) {
    if (!product || !product.id) continue;
    const path = productPath(product);
    if (!path) continue;
    const loc = base + path;
    if (seen.has(loc)) continue;
    seen.add(loc);
    entries.push({
      loc,
      lastmod: toIsoDate(product.updated_at || product.published_at), // real dates only; omitted when unknown
      changefreq: 'weekly',
      priority: '0.8',
    });
  }

  return entries;
}

function xmlEscape(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function renderSitemap(entries = []) {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ];
  for (const entry of entries) {
    lines.push('  <url>');
    lines.push('    <loc>' + xmlEscape(entry.loc) + '</loc>');
    if (entry.lastmod) lines.push('    <lastmod>' + xmlEscape(entry.lastmod) + '</lastmod>');
    if (entry.changefreq) lines.push('    <changefreq>' + xmlEscape(entry.changefreq) + '</changefreq>');
    if (entry.priority) lines.push('    <priority>' + xmlEscape(entry.priority) + '</priority>');
    lines.push('  </url>');
  }
  lines.push('</urlset>');
  lines.push('');
  return lines.join('\n');
}

async function fetchPublicPosts({ createClient } = {}) {
  const url = process.env.SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_ANON_KEY || '';
  if (!url || !key) return [];
  const create = createClient || require('@supabase/supabase-js').createClient;
  const supabase = create(url, key);
  const { data, error } = await supabase
    .from('posts')
    .select(POST_SELECT_FIELDS)
    .is('deleted_at', null)
    .order('published_at', { ascending: false })
    .limit(1000);
  if (error) throw new Error('sitemap query failed');
  return Array.isArray(data) ? data : [];
}

// Real products from Supabase. `select('*')` tolerates either timestamp
// columns being absent; lastmod is emitted only when a real value exists.
async function fetchPublicProducts({ createClient } = {}) {
  const url = process.env.SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_ANON_KEY || '';
  if (!url || !key) return [];
  const create = createClient || require('@supabase/supabase-js').createClient;
  const supabase = create(url, key);
  const { data, error } = await supabase
    .from('products')
    .select('*')
    .limit(1000);
  if (error) throw new Error('sitemap products query failed');
  return Array.isArray(data) ? data : [];
}

// Vercel handler. Always answers 200 so a transient DB issue degrades to the
// static page list instead of a broken sitemap.
async function handleSitemap(req, res, options = {}) {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=86400');

  let posts = [];
  let products = [];
  try { posts = await fetchPublicPosts(options); } catch (_) { posts = []; }
  try { products = await fetchPublicProducts(options); } catch (_) { products = []; }

  const xml = renderSitemap(buildSitemapEntries({ siteUrl: getSiteUrl(), posts, products }));
  res.status(200);
  if (typeof res.send === 'function') return res.send(xml);
  return res.end(xml);
}

function renderRobotsTxt(siteUrl) {
  const base = trimBase(siteUrl || getSiteUrl());
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /api/',
    '',
    'Sitemap: ' + base + '/sitemap.xml',
    '',
  ].join('\n');
}

module.exports = {
  STATIC_PAGES,
  POST_SELECT_FIELDS,
  postPath,
  productPath,
  toIsoDate,
  buildSitemapEntries,
  renderSitemap,
  renderRobotsTxt,
  xmlEscape,
  fetchPublicPosts,
  fetchPublicProducts,
  handleSitemap,
};
