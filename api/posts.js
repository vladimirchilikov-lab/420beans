const { verifyToken } = require('../lib/admin-auth');
const { rateLimit } = require('../lib/rate-limit');
const { sanitizeText, sanitizeRichContent, isSafeUrl, hasDangerousContent } = require('../lib/sanitize');
const { createPreviewToken, verifyPreviewToken } = require('../lib/preview-token');
const { getSiteUrl } = require('../lib/site-url');
const {
  ALLOWED_STATUSES, requireRole, isSensitiveAction, isValidScheduledAt, toPublicPost,
  toAdminPost, makeRequestId, isPubliclyVisible,
} = require('../lib/blog-workflow');

let createClientFn = null;
function getCreateClient() {
  if (!createClientFn) createClientFn = require('@supabase/supabase-js').createClient;
  return createClientFn;
}

let supabaseAnon = null;
let supabaseSrv = null;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Cycle 8: scheduled added. Public visibility is enforced in app + RLS.
// ALLOWED_STATUSES imported from lib/blog-workflow (draft|scheduled|published|archived).

// Normalize a tags value into a clean array: trim, drop empties, preserve order.
function normalizeTags(input) {
  let arr;
  if (input === undefined || input === null) return [];
  if (Array.isArray(input)) arr = input;
  else arr = [input];
  return arr
    .map(t => String(t).trim())
    .filter(t => t.length > 0);
}

// Cycle 8: append-only revision + audit. No public read; no client mutation.
async function recordRevision(client, post, reason, actor, requestId) {
  if (!client || !post || !post.id) return;
  let last = null;
  try {
    const q = client
      .from('post_revisions')
      .select('revision_no')
      .eq('post_id', post.id)
      .order('revision_no', { ascending: false })
      .limit(1);
    const r = typeof q.maybeSingle === 'function' ? await q.maybeSingle() : await q.single();
    last = r && r.data;
  } catch (_) { last = null; }
  const revisionNo = (last && Number(last.revision_no)) ? Number(last.revision_no) + 1 : 1;
  const inserted = await client.from('post_revisions').insert({
    post_id: post.id,
    revision_no: revisionNo,
    snapshot: post,
    reason: String(reason || 'edit').slice(0, 80),
    created_by: actor && actor.actor_id ? actor.actor_id : null,
  });
  if (inserted && inserted.error) throw new Error('Failed to record revision');
}

async function recordAudit(client, { postId, actor, action, fromStatus, toStatus, metadata, requestId }) {
  if (!client) return;
  try {
    await client.from('post_audit_log').insert({
      post_id: postId || null,
      actor_id: actor && actor.actor_id ? actor.actor_id : null,
      actor_role: actor && actor.actor_role ? actor.actor_role : null,
      action,
      from_status: fromStatus || null,
      to_status: toStatus || null,
      metadata: { ...(metadata || {}), request_id: requestId || null },
    });
  } catch (e) { console.error('audit insert error'); }
}

// -----------------------------------------------------
// SSR: GET /blog/<slug> → /api/posts?render=html&slug=…&locale=…
// Server-rendered public article. 404 (noindex) when nothing publicly visible.
// No extra Vercel function: reuses this one (12-function Hobby limit).
// -----------------------------------------------------
const ARTICLE_SELECT = [
  'id', 'title', 'slug', 'locale', 'excerpt', 'content',
  'cover_image_url', 'cover_alt', 'seo_title', 'seo_description',
  'tags', 'published_at', 'created_at', 'updated_at',
  'translation_group_id', 'scheduled_at', 'status',
  'category', 'author_name', 'og_image_url', 'deleted_at',
].join(', ');

function htmlResponse(res, status, html, cache) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', cache || (status === 200 ? 'public, max-age=0, s-maxage=300, stale-while-revalidate=600' : 'no-store'));
  return res.status(status).send(html);
}

async function renderArticleHtml(req, res) {
  const { renderArticlePage, renderNotFoundPage } = require('../lib/blog-page');
  res.setHeader('Content-Type', 'text/plain; charset=utf-8'); // htmlResponse overrides on rendered output
  const query = req.query || {};
  const slug = String(query.slug || '').trim();
  const locale = query.locale === 'en' ? 'en' : 'bg';
  const siteUrl = getSiteUrl();

  if (!slug) return htmlResponse(res, 404, renderNotFoundPage(locale));
  if (!supabaseAnon) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).send('Service temporarily unavailable');
  }

  let post = null;
  try {
    const { data, error } = await supabaseAnon
      .from('posts')
      .select(ARTICLE_SELECT)
      .eq('slug', slug)
      .eq('locale', locale)
      .is('deleted_at', null)
      .limit(1);
    if (error) { console.error('SSR article error'); return res.status(500).send('Internal server error'); }
    post = (data || [])[0] || null;
  } catch (_) {
    console.error('SSR article error');
    return res.status(500).send('Internal server error');
  }

  if (!post || !isPubliclyVisible(post)) {
    return htmlResponse(res, 404, renderNotFoundPage(locale));
  }

  // Related articles (up to 3, same language) + translation for hreflang/lang switch.
  let related = [];
  try {
    const { data } = await supabaseAnon
      .from('posts')
      .select(ARTICLE_SELECT)
      .eq('locale', locale)
      .is('deleted_at', null)
      .order('published_at', { ascending: false })
      .limit(50);
    related = (data || [])
      .filter(p => p && p.slug !== post.slug && isPubliclyVisible(p))
      .slice(0, 3);
  } catch (_) { related = []; }

  let translations = [{ locale, slug: post.slug }];
  if (post.translation_group_id) {
    try {
      const { data } = await supabaseAnon
        .from('posts')
        .select('slug, locale, status, scheduled_at, deleted_at, published_at')
        .eq('translation_group_id', post.translation_group_id)
        .is('deleted_at', null);
      const extra = (data || []).filter(p => p && p.slug && isPubliclyVisible(p));
      const seen = new Set(translations.map(t => t.locale + ':' + t.slug));
      for (const t of extra) {
        const key = t.locale + ':' + t.slug;
        if (!seen.has(key)) { translations.push({ locale: t.locale, slug: t.slug }); seen.add(key); }
      }
    } catch (_) { /* keep self only */ }
  }

  const html = renderArticlePage(post, { siteUrl, related, translations });
  return htmlResponse(res, 200, html);
}

async function handleRequest(req, res) {
  // /sitemap.xml -> /api/posts?sitemap=1 (see vercel.json).
  // Kept here on purpose: adding a separate function would exceed the Hobby
  // 12-function limit. Sitemap output is public data only, no auth involved.
  if ((req.method === 'GET' || req.method === 'HEAD') && String((req.query || {}).sitemap || '') === '1') {
    const { handleSitemap } = require('../lib/sitemap');
    return handleSitemap(req, res);
  }

  // /robots.txt → /api/posts?render=robots (SITE_URL-aware sitemap address).
  if ((req.method === 'GET' || req.method === 'HEAD') && String((req.query || {}).render || '') === 'robots') {
    const { renderRobotsTxt } = require('../lib/sitemap');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=86400');
    return res.status(200).send(renderRobotsTxt(getSiteUrl()));
  }

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') return res.status(200).end();

  // A1.18.3: default no-store for posts API JSON responses (admin/preview/mutations/errors).
  // Public GET JSON success overrides below.
  res.setHeader('Cache-Control', 'no-store');

  const url = process.env.SUPABASE_URL || '';
  const anonKey = process.env.SUPABASE_ANON_KEY || '';
  const serviceKey = process.env.SUPABASE_SERVICE_KEY || '';
  let createClient = null;
  try {
    createClient = getCreateClient();
  } catch (e) {
    createClient = null;
  }

  supabaseAnon = null;
  supabaseSrv = null;

  if (createClient && url && anonKey) {
    try {
      supabaseAnon = createClient(url, anonKey);
    } catch (e) {
      supabaseAnon = null;
    }
  }

  // Service-role client is created lazily and only for authenticated/admin
  // or HMAC-verified preview paths. Public reads must never use it.
  function ensureServiceClient() {
    if (supabaseSrv) return supabaseSrv;
    if (!createClient || !url || !serviceKey) return null;
    try {
      supabaseSrv = createClient(url, serviceKey);
    } catch (e) {
      supabaseSrv = null;
    }
    return supabaseSrv;
  }

  // -----------------------------------------------------
  // AUTH HELPER: Verify HMAC (temporary compatibility) OR Supabase Auth + admin_users
  // -----------------------------------------------------
  async function supabaseActorFromToken(token) {
    if (!token) return null;
    const srv = ensureServiceClient();
    if (!srv || !srv.auth || typeof srv.auth.getUser !== 'function') return null;
    try {
      const { data, error } = await srv.auth.getUser(token);
      const user = data && data.user;
      if (error || !user || !user.id) return null;
      const { data: admin } = await srv
        .from('admin_users')
        .select('user_id, role, active')
        .eq('user_id', user.id)
        .eq('active', true)
        .maybeSingle();
      if (!admin || !admin.active || !['owner','editor','author','reviewer','viewer'].includes(admin.role)) return null;
      return { actor_id: user.id, actor_role: admin.role };
    } catch (_) { return null; }
  }

  async function verifyAdminAuth() {
    const headers = req.headers || {};
    if (!headers.authorization || !headers.authorization.startsWith('Bearer ')) {
      return { valid: false, reason: 'missing' };
    }
    const token = headers.authorization.split('Bearer ')[1];
    // 1) HMAC admin session (temporary compatibility; no verified actor/role)
    let hmac = false;
    try { hmac = verifyToken(token); } catch (err) { hmac = false; }
    // 1b) Even with HMAC admin, a separate Supabase JWT + admin_users yields verified actor/role.
    const sa = await supabaseActorFromToken(token);
    if (sa) return { valid: true, reason: null, token, mode: 'supabase-auth', actor_id: sa.actor_id, actor_role: sa.actor_role };
    if (hmac) return { valid: true, reason: null, token, mode: 'hmac-compat', actor_id: null, actor_role: null };
    return { valid: false, reason: 'invalid', token };
  }

  // NEVER trust client-provided role/email. Only server-verified actor from authResult.
  async function resolveActor(authResult) {
    if (!authResult || !authResult.valid) return null;
    if (authResult.mode === 'supabase-auth') {
      return { actor_id: authResult.actor_id || null, actor_role: authResult.actor_role || null, mode: 'supabase-auth' };
    }
    // hmac-compat: verified admin but NO verified actor/role => sensitive actions blocked.
    return { actor_id: null, actor_role: null, mode: 'hmac-compat' };
  }

  function authErrorMessage(authResult) {
    return authResult && authResult.reason === 'invalid'
      ? 'Token verification failed'
      : 'Missing token';
  }

  // SSR article pages: GET /blog/<slug>[?locale=en] rendered server-side.
  if (req.method === 'GET' && String((req.query || {}).render || '') === 'html') {
    return renderArticleHtml(req, res);
  }

  // -----------------------------------------------------
  // GET — ПУБЛИЧНИ И АДМИНИСТРАТИВНИ ПУБЛИКАЦИИ
  // -----------------------------------------------------
  if (req.method === 'GET') {
    const { locale, slug, id, limit = 20, offset = 0, status, action, preview: previewTokenRaw, preview_token: previewTokenAlias, category, tag } = req.query || {};
    const previewToken = typeof previewTokenRaw === 'string' && previewTokenRaw ? previewTokenRaw : (typeof previewTokenAlias === 'string' ? previewTokenAlias : '');

    if (locale && locale !== 'bg' && locale !== 'en') {
      return res.status(400).json({ error: 'Invalid locale. Use "bg" or "en".' });
    }
    if (id && !UUID_PATTERN.test(id)) {
      return res.status(400).json({ error: 'Invalid post UUID format' });
    }

    // Validate status value — unsupported values must return 400
    // Cycle 8: scheduled added; admin-only `deleted` view for trash.
    const allowedStatuses = ['published', 'scheduled', 'draft', 'archived', 'all', 'deleted'];
    if (status && !allowedStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid status value' });
    }

    // Authorize: valid admin token required for non-published statuses; public
    // never sees drafts/scheduled-future/archived/deleted.
    const authResult = await verifyAdminAuth();
    const isAdmin = authResult.valid;

    // Admin-only: generate a stateless signed preview token for a specific post.
    if (action === 'preview_token') {
      if (!isAdmin) return res.status(401).json({ error: authErrorMessage(authResult) });
      if (!id) return res.status(400).json({ error: 'id is required for preview token' });
      const actor = await resolveActor(authResult);
      const previewAuthz = requireRole(actor, 'preview');
      if (!previewAuthz.ok) return res.status(previewAuthz.status || 403).json({ error: previewAuthz.error });
      try {
        const { token, expiresAt } = createPreviewToken(id);
        return res.status(200).json({ preview_token: token, expires_at: expiresAt, post_id: id });
      } catch (e) {
        return res.status(503).json({ error: 'Preview token unavailable' });
      }
    }

    const isPreviewRequest = Boolean(previewToken && id);
    if (isPreviewRequest) {
      const rl = rateLimit(req, { limit: 30, windowMs: 60 * 1000 });
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec || 60));
        return res.status(429).json({ error: 'Too many requests' });
      }
      const pv = verifyPreviewToken(previewToken, id);
      if (!pv.ok) return res.status(401).json({ error: 'Invalid or expired preview token' });
    }

    if (!authResult.valid && !isPreviewRequest) {
      const rl = rateLimit(req, { limit: 60, windowMs: 60 * 1000 });
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec || 60));
        return res.status(429).json({ error: 'Too many requests' });
      }
      if (status && status !== 'published') {
        return res.status(401).json({ error: authErrorMessage(authResult) });
      }
    }

    // Determine client and SELECT projection based on authorization.
    // Lists stay light; fetching one post (by slug or id) includes the body so
    // public article pages and the admin editor can render it.
    const usesServiceRole = Boolean(isAdmin || isPreviewRequest);
    if (usesServiceRole) {
      if (!ensureServiceClient()) {
        return res.status(503).json({ error: 'Service temporarily unavailable' });
      }
    } else if (!supabaseAnon) {
      return res.status(503).json({ error: 'Service temporarily unavailable' });
    }
    const client = usesServiceRole ? supabaseSrv : supabaseAnon;
    const singleFields = 'excerpt, content';
    const sharedFields = 'id, title, locale, status, slug, cover_image_url, seo_title, seo_description, tags, published_at, created_at, updated_at, translation_group_id, scheduled_at, category, author_name, cover_alt, og_image_url';
    // Admin projection: keep CMS-operational fields; sensitive internal fields
    // (preview tokens, ai_metadata, actor IDs) are redacted from responses below.
    const adminListFields = sharedFields + ', ai_assisted, last_autosaved_at, deleted_at, post_sources(post_id, source_url, source_title, source_type)';
    const publicListFields = sharedFields + ', excerpt'; // short description for list cards; body (content) stays out of lists
    const isSingle = Boolean(slug || id || isPreviewRequest);
    let selectQuery = (isAdmin && !isPreviewRequest) ? adminListFields : publicListFields;
    if (isSingle) selectQuery += ', ' + singleFields;

    const pageLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
    const pageOffset = Math.max(Number(offset) || 0, 0);

    let query = client
      .from('posts')
      .select(selectQuery, { count: 'exact' });

    if (locale) {
      query = query.eq('locale', locale);
    }

    if (slug) {
      query = query.eq('slug', slug);
    }

    if (id) {
      query = query.eq('id', id);
    }

    if (category) {
      const safeCategory = sanitizeText(category, 80);
      if (safeCategory) query = query.eq('category', safeCategory);
    }
    if (tag) {
      const safeTag = sanitizeText(tag, 80);
      if (safeTag) query = query.contains('tags', [safeTag]);
    }

    let statusFilter = '';

    if (status && status !== 'all') {
      if (status === 'deleted' && isAdmin) {
        // trash view; handled below
      } else if (ALLOWED_STATUSES.includes(status)) {
        statusFilter = status;
      }
    }
    if (isPreviewRequest) statusFilter = '';

    // normal reads exclude soft-deleted; admin trash view requires deleted_at
    if (status === 'deleted' && isAdmin) {
      query = query.not('deleted_at', 'is', null);
    } else {
      query = query.is('deleted_at', null);
      if (statusFilter) query = query.eq('status', statusFilter);
    }

    if (!isAdmin && !isPreviewRequest) {
      // public: published OR scheduled-and-due; never future-scheduled/draft/archived
      const nowIso = new Date().toISOString();
      query = query.or(`status.eq.published,and(status.eq.scheduled,scheduled_at.lte.${nowIso})`);
    } else if (!status && !isSingle) {
      // admin list without explicit filter: do not force published
    }

    const from = pageOffset;
    const to = pageOffset + pageLimit - 1;
    const safeFrom = from < 0 ? 0 : from;
    const safeTo = to < 0 ? 0 : to;

    query = query.order('published_at', { ascending: false }).range(safeFrom, safeTo);

    const { data, error, count } = await query;

    if (error) {
      console.error('Posts GET error:', error);
      return res.status(500).json({ error: 'Internal server error' });
    }

    if ((slug || id) && !data.length) {
      return res.status(404).json({ error: 'Post not found' });
    }

    const raw = data || [];
    let out;
    if (isPreviewRequest) {
      out = raw.map(p => toPublicPost(p, { single: true }));
    } else if (isAdmin) {
      out = raw.map(p => toAdminPost(p, { single: isSingle }));
    } else {
      out = raw
        .filter(p => isPubliclyVisible(p))
        .map(p => toPublicPost(p, { single: isSingle }));
    }

    if (!isAdmin && !isPreviewRequest) {
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=600');
    }
    return res.status(200).json({
      posts: out,
      total: isAdmin ? (count || 0) : out.length,
      limit: pageLimit,
      offset: pageOffset,
    });
  }

  // -----------------------------------------------------
  // POST — СЪЗДАВАНЕ НА ПУБЛИКАЦИЯ (admin only)
  // -----------------------------------------------------
  if (req.method === 'POST') {
    // Cycle 8: verified actor; POST creates ONLY drafts. No client-provided role.
    const authResult = await verifyAdminAuth();
    if (!authResult.valid) {
      return res.status(401).json({ error: authErrorMessage(authResult) });
    }
    const actor = await resolveActor(authResult);
    // Stage A1: draft creation requires a role that allows create_draft.
    // HMAC compatibility has no verified role and is rejected here.
    const authz = requireRole(actor, 'create_draft');
    if (!authz.ok) return res.status(authz.status || 403).json({ error: authz.error });
    if (!ensureServiceClient()) {
      return res.status(503).json({ error: 'Service temporarily unavailable' });
    }
    const requestId = makeRequestId();

    const {
      title, slug, locale, excerpt, content, status,
      cover_image_url, seo_title, seo_description, tags,
      sources, translation_group_id,
      scheduled_at, category, author_name, cover_alt, og_image_url,
    } = req.body || {};

    if (!title || !slug || !locale) {
      return res.status(400).json({ error: 'title, slug and locale are required' });
    }
    if (locale !== 'bg' && locale !== 'en') {
      return res.status(400).json({ error: 'locale must be "bg" or "en"' });
    }

    // POST creates only draft; publishing/scheduling is a separate sensitive action.
    if (status !== undefined && String(status).trim() !== 'draft') {
      return res.status(400).json({ error: 'POST can only create drafts; publish/schedule separately' });
    }
    if (sources !== undefined && !Array.isArray(sources)) {
      return res.status(400).json({ error: 'sources must be an array' });
    }

    const safeTitle = sanitizeText(title, 200);
    const safeSlug = sanitizeText(slug, 120).toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    const safeExcerpt = sanitizeText(excerpt || '', 500);
    const safeContent = sanitizeRichContent(content || '', 100000);
    const safeSeoTitle = sanitizeText(seo_title || '', 120);
    const safeSeoDescription = sanitizeText(seo_description || '', 300);
    const safeCover = cover_image_url ? sanitizeText(cover_image_url, 1000) : null;
    const safeOg = og_image_url ? sanitizeText(og_image_url, 1000) : null;

    for (const [k, v] of Object.entries({ title: safeTitle, excerpt: safeExcerpt, content: safeContent, seo_title: safeSeoTitle, seo_description: safeSeoDescription })) {
      if (hasDangerousContent(String(v))) return res.status(400).json({ error: `${k} contains unsafe content` });
    }
    if (safeCover && !isSafeUrl(safeCover)) return res.status(400).json({ error: 'cover_image_url is invalid' });
    if (safeOg && !isSafeUrl(safeOg)) return res.status(400).json({ error: 'og_image_url is invalid' });
    if (!safeSlug) return res.status(400).json({ error: 'slug is required' });

    // Slug is unique per locale (also enforced by a DB unique index).
    // Check explicitly so the API returns a useful 409 instead of a generic DB error.
    const { data: existingSlug } = await supabaseSrv
      .from('posts')
      .select('id')
      .eq('slug', safeSlug)
      .eq('locale', locale)
      .is('deleted_at', null)
      .limit(1)
      .single();
    if (existingSlug) {
      return res.status(409).json({ error: 'A post with this slug already exists in the same language' });
    }

    let finalTranslationGroupId = null;
    if (translation_group_id !== undefined && translation_group_id !== null && translation_group_id !== '') {
      if (!UUID_PATTERN.test(translation_group_id)) {
        return res.status(400).json({ error: 'Invalid translation_group_id format' });
      }
      const { data: groupCheck } = await supabaseSrv
        .from('posts')
        .select('id, locale')
        .eq('translation_group_id', translation_group_id)
        .limit(1)
        .maybeSingle();
      if (!groupCheck) {
        return res.status(400).json({ error: 'Invalid translation group' });
      }
      const { data: localeConflict } = await supabaseSrv
        .from('posts')
        .select('id, locale')
        .eq('translation_group_id', translation_group_id)
        .eq('locale', locale)
        .limit(1)
        .maybeSingle();
      if (localeConflict) {
        return res.status(409).json({ error: 'A post with this locale already exists in the translation group' });
      }
      finalTranslationGroupId = translation_group_id;
    }

    const postData = {
      title: safeTitle,
      slug: safeSlug,
      locale,
      excerpt: safeExcerpt,
      content: safeContent,
      status: 'draft', // POST creates only draft
      scheduled_at: scheduled_at && isValidScheduledAt(scheduled_at) ? new Date(scheduled_at).toISOString() : null,
      cover_image_url: safeCover || null,
      cover_alt: sanitizeText(cover_alt || '', 200),
      og_image_url: safeOg || null,
      seo_title: safeSeoTitle,
      seo_description: safeSeoDescription,
      tags: normalizeTags(tags),
      category: sanitizeText(category || '', 80),
      author_name: sanitizeText(author_name || '', 120),
      translation_group_id: finalTranslationGroupId,
      published_at: null,
      published_by: null,
      created_by: actor && actor.actor_id ? actor.actor_id : null,
      updated_by: actor && actor.actor_id ? actor.actor_id : null,
      ai_assisted: false, // AI workflow is separate; never auto-publish
      ai_metadata: {},
    };

    const { data, error } = await supabaseSrv
      .from('posts')
      .insert(postData)
      .select()
      .single();

    if (error) {
      console.error('POST insert error:', error);
      return res.status(500).json({ error: 'Failed to create post' });
    }

    let safeSourcesRaw;
    if (sources) {
      safeSourcesRaw = sources.map(s => ({
        source_url: sanitizeText(s.source_url, 1000),
        source_title: sanitizeText(s.source_title || '', 300),
        source_type: sanitizeText(s.source_type || 'article', 40),
      }));
    } else {
      safeSourcesRaw = [];
    }

    const safeSources = safeSourcesRaw.filter(s => s.source_url && isSafeUrl(s.source_url));

    await recordRevision(supabaseSrv, data, 'create', actor, requestId);
    await recordAudit(supabaseSrv, { postId: data && data.id, actor, action: 'create', fromStatus: null, toStatus: 'draft', requestId });

    if (safeSources.length > 0) {
      const sourcesToInsert = safeSources.map(s => {
        return {
          post_id: data.id,
          source_url: s.source_url,
          source_title: s.source_title,
          source_type: s.source_type,
        };
      });
      const { error: sourcesInsertError } = await supabaseSrv.from('post_sources').insert(sourcesToInsert);
      if (sourcesInsertError) console.error('post_sources insert error (POST):', sourcesInsertError.message || sourcesInsertError);
    }

    return res.status(201).json({ post: toAdminPost(data, { single: true }), sources_saved: safeSources.length || 0 });
  }

  // -----------------------------------------------------
  // PUT — РЕДАКТИРАНЕ (admin only)
  // -----------------------------------------------------
  if (req.method === 'PUT') {
    // Cycle 8: verified actor; sensitive actions require verified role. No client-provided role.
    const authResult = await verifyAdminAuth();
    if (!authResult.valid) {
      return res.status(401).json({ error: authErrorMessage(authResult) });
    }
    if (!ensureServiceClient()) {
      return res.status(503).json({ error: 'Service temporarily unavailable' });
    }
    const actor = await resolveActor(authResult);
    const requestId = makeRequestId();

    const { id: idParam, ...queryUpdates } = req.query || {};
    // Accept updates from either query or body (existing tests/clients use body).
    const updates = { ...queryUpdates, ...(req.body || {}) };
    let postId = idParam;
    let postData = null;

    if (postId) {
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(postId)) {
        return res.status(400).json({ error: 'Invalid post UUID format' });
      }
      const { data: foundData, error: fetchError } = await supabaseSrv
        .from('posts')
        .select('*')
        .eq('id', postId)
        .single();
      if (fetchError || !foundData) {
        return res.status(404).json({ error: 'Post not found' });
      }
      postData = foundData;
    } else {
      const { slug: slugParam } = req.body || {};
      if (!slugParam) {
        return res.status(400).json({ error: 'post UUID "id" or slug is required for update' });
      }
      const { data: foundData, error: fetchError } = await supabaseSrv
        .from('posts')
        .select('*')
        .eq('slug', slugParam)
        .single();
      if (fetchError || !foundData) {
        return res.status(404).json({ error: 'Post not found' });
      }
      postData = foundData;
    }

    // Cycle 8: soft-deleted posts cannot be updated/published without explicit restore.
    if (postData.deleted_at && !['restore'].includes(String(updates?.action || '').trim())) {
      return res.status(409).json({ error: 'Post is soft-deleted; restore first' });
    }

    // ── Cycle 8: revision_restore (sensitive; restore as draft for public safety) ──
    if (String(updates?.action || updates?.operation || '').trim() === 'revision_restore') {
      const authz = requireRole(actor, 'revision_restore');
      if (!authz.ok) return res.status(authz.status || 403).json({ error: authz.error });
      const revisionId = updates?.revision_id;
      if (!revisionId || !UUID_PATTERN.test(revisionId)) return res.status(400).json({ error: 'Invalid revision_id format' });
      const targetId = postId || postData.id;
      const { data: revision, error: revError } = await supabaseSrv
        .from('post_revisions').select('id, snapshot').eq('id', revisionId).eq('post_id', targetId).maybeSingle();
      if (revError || !revision) return res.status(404).json({ error: 'Revision not found' });

      await recordRevision(supabaseSrv, postData, 'revision_restore', actor, requestId);
      const snap = revision.snapshot || {};
      const RESTORE_FIELDS = ['title','slug','locale','excerpt','content','cover_image_url','cover_alt','seo_title','seo_description','tags','category','author_name','og_image_url','scheduled_at'];
      const restoreUpdate = {};
      for (const k of RESTORE_FIELDS) if (snap[k] !== undefined) restoreUpdate[k] = snap[k];
      // never auto-publish on revision restore
      restoreUpdate.status = 'draft';
      restoreUpdate.published_at = null;
      restoreUpdate.published_by = null;
      restoreUpdate.updated_by = actor && actor.actor_id ? actor.actor_id : null;

      const { error: restoreError } = await supabaseSrv.from('posts').update(restoreUpdate).eq('id', targetId);
      if (restoreError) return res.status(500).json({ error: 'Failed to restore revision' });
      await recordAudit(supabaseSrv, { postId: targetId, actor, action: 'revision_restore', fromStatus: postData.status, toStatus: 'draft', requestId, metadata: { revision_id: revisionId } });

      const { data: restored, error: fetchError } = await supabaseSrv.from('posts').select().eq('id', targetId).single();
      if (fetchError) return res.status(500).json({ error: 'Failed to fetch restored post' });
      return res.status(200).json({ post: toAdminPost(restored, { single: true }) });
    }

    // Explicitly handle invalid status values using existing validation
    if (updates?.status !== undefined && !ALLOWED_STATUSES.includes(String(updates.status).trim())) {
      return res.status(400).json({ error: `status must be one of: ${ALLOWED_STATUSES.join(', ')}` });
    }

    const currentStatusForTransition = postData.status || 'draft';
    const requestedStatus = updates?.status !== undefined ? String(updates.status).trim() : null;
    const actionName = String(updates?.action || updates?.operation || '').trim();

    const safeUpdates = {
      title: updates?.title !== undefined ? updates.title : null,
      slug: updates?.slug !== undefined ? updates.slug : null,
      locale: updates?.locale !== undefined ? updates.locale : null,
      excerpt: updates?.excerpt !== undefined ? updates.excerpt : null,
      content: updates?.content !== undefined ? updates.content : null,
      status: updates?.status !== undefined ? String(updates.status).trim() : null,
      cover_image_url: updates?.cover_image_url !== undefined ? updates.cover_image_url : null,
      seo_title: updates?.seo_title !== undefined ? updates.seo_title : null,
      seo_description: updates?.seo_description !== undefined ? updates.seo_description : null,
      tags: updates?.tags !== undefined ? normalizeTags(updates.tags) : null,
      // Cycle 8 additive fields (only client-writable safe ones)
      scheduled_at: updates?.scheduled_at !== undefined ? updates.scheduled_at : null,
      category: updates?.category !== undefined ? updates.category : null,
      author_name: updates?.author_name !== undefined ? updates.author_name : null,
      cover_alt: updates?.cover_alt !== undefined ? updates.cover_alt : null,
      og_image_url: updates?.og_image_url !== undefined ? updates.og_image_url : null,
    };

    Object.keys(safeUpdates).forEach(key => {
      if (safeUpdates[key] === null) {
        delete safeUpdates[key];
      }
    });
    if (safeUpdates.title !== undefined) safeUpdates.title = sanitizeText(safeUpdates.title, 200);
    if (safeUpdates.slug !== undefined) safeUpdates.slug = sanitizeText(safeUpdates.slug, 120).toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    if (safeUpdates.locale !== undefined) {
      safeUpdates.locale = sanitizeText(safeUpdates.locale, 10).toLowerCase();
      if (!['bg', 'en'].includes(safeUpdates.locale)) return res.status(400).json({ error: 'locale must be "bg" or "en"' });
    }
    if (safeUpdates.slug !== undefined && !safeUpdates.slug) return res.status(400).json({ error: 'slug is required' });
    const effectiveLocaleForSlug = safeUpdates.locale || postData.locale;
    const effectiveSlug = safeUpdates.slug !== undefined ? safeUpdates.slug : postData.slug;
    if (safeUpdates.slug !== undefined || safeUpdates.locale !== undefined) {
      const { data: slugConflict } = await supabaseSrv
        .from('posts')
        .select('id')
        .eq('slug', effectiveSlug)
        .eq('locale', effectiveLocaleForSlug)
        .neq('id', postId || postData.id)
        .is('deleted_at', null)
        .limit(1)
        .maybeSingle();
      if (slugConflict) return res.status(409).json({ error: 'A post with this slug already exists in the same language' });
    }
    if (safeUpdates.excerpt !== undefined) safeUpdates.excerpt = sanitizeText(safeUpdates.excerpt, 500);
    if (safeUpdates.content !== undefined) safeUpdates.content = sanitizeRichContent(safeUpdates.content, 100000);
    if (safeUpdates.seo_title !== undefined) safeUpdates.seo_title = sanitizeText(safeUpdates.seo_title, 120);
    if (safeUpdates.seo_description !== undefined) safeUpdates.seo_description = sanitizeText(safeUpdates.seo_description, 300);
    if (safeUpdates.category !== undefined) safeUpdates.category = sanitizeText(safeUpdates.category, 80);
    if (safeUpdates.author_name !== undefined) safeUpdates.author_name = sanitizeText(safeUpdates.author_name, 120);
    if (safeUpdates.cover_alt !== undefined) safeUpdates.cover_alt = sanitizeText(safeUpdates.cover_alt, 200);
    if (safeUpdates.og_image_url !== undefined && safeUpdates.og_image_url) {
      safeUpdates.og_image_url = sanitizeText(safeUpdates.og_image_url, 1000);
      if (!isSafeUrl(safeUpdates.og_image_url)) return res.status(400).json({ error: 'og_image_url is invalid' });
    }
    if (safeUpdates.cover_image_url !== undefined && safeUpdates.cover_image_url !== null) {
      safeUpdates.cover_image_url = sanitizeText(safeUpdates.cover_image_url, 1000);
      if (safeUpdates.cover_image_url && !isSafeUrl(safeUpdates.cover_image_url)) return res.status(400).json({ error: 'cover_image_url is invalid' });
    }
    for (const [k, v] of Object.entries(safeUpdates)) {
      if (typeof v === 'string' && hasDangerousContent(v)) return res.status(400).json({ error: `${k} contains unsafe content` });
    }

    // Translation group validation (no DB FK; app-level, no redesign).
    if (updates?.translation_group_id !== undefined) {
      const tg = updates.translation_group_id;
      if (tg === null || tg === '') {
        safeUpdates.translation_group_id = null;
      } else {
        if (!UUID_PATTERN.test(tg)) {
          return res.status(400).json({ error: 'Invalid translation_group_id format' });
        }
        // A post cannot link itself as its own translation.
        if (tg === (postId || postData.id)) {
          return res.status(400).json({ error: 'A post cannot link itself as its own translation' });
        }
        const { data: groupCheck } = await supabaseSrv
          .from('posts')
          .select('id, locale')
          .eq('translation_group_id', tg)
          .limit(1)
          .maybeSingle();
        if (!groupCheck) {
          return res.status(400).json({ error: 'Invalid translation group' });
        }
        const effectiveLocale = safeUpdates.locale || postData.locale;
        const { data: localeConflict } = await supabaseSrv
          .from('posts')
          .select('id, locale')
          .eq('translation_group_id', tg)
          .eq('locale', effectiveLocale)
          .neq('id', postId || postData.id)
          .limit(1)
          .maybeSingle();
        if (localeConflict) {
          return res.status(409).json({ error: 'A post with this locale already exists in the translation group' });
        }
        safeUpdates.translation_group_id = tg;
      }
    } else if (safeUpdates.locale !== undefined && postData.translation_group_id) {
      const tg = postData.translation_group_id;
      const { data: localeConflict } = await supabaseSrv
        .from('posts')
        .select('id, locale')
        .eq('translation_group_id', tg)
        .eq('locale', safeUpdates.locale)
        .neq('id', postId || postData.id)
        .limit(1)
        .maybeSingle();
      if (localeConflict) {
        return res.status(409).json({ error: 'A post with this locale already exists in the translation group' });
      }
    }

    // ── published_at / scheduled_at lifecycle + sensitive RBAC ──
    const currentStatus = currentStatusForTransition;
    const currentPublishedAt = postData.published_at || null;
    const currentScheduledAt = postData.scheduled_at || null;
    let newStatus = requestedStatus || currentStatus;
    const nowIso = new Date().toISOString();

    // explicit safe actions map to status (no auto-publish)
    if (actionName === 'publish') newStatus = 'published';
    if (actionName === 'unpublish') newStatus = 'draft';
    if (actionName === 'schedule') newStatus = 'scheduled';
    if (actionName === 'archive') newStatus = 'archived';
    if (actionName === 'restore') newStatus = currentStatus === 'archived' || postData.deleted_at ? 'draft' : currentStatus;

    // sensitive action resolution (server-side; requireRole enforces verified actor+role)
    let sensitive = null;
    if (isSensitiveAction(actionName)) sensitive = actionName;
    if (newStatus !== currentStatus) {
      if (newStatus === 'published') sensitive = 'publish';
      else if (newStatus === 'scheduled') sensitive = 'schedule';
      else if (newStatus === 'archived') sensitive = 'archive';
      else if (newStatus === 'draft' && (currentStatus === 'published' || currentStatus === 'scheduled')) sensitive = 'unpublish';
      else if (newStatus === 'draft' && currentStatus === 'archived') sensitive = 'restore';
    }
    if (actionName === 'restore') sensitive = 'restore';
    if (actionName === 'soft_delete') sensitive = 'soft_delete';
    // Stage A1: every PUT mutates a post, so require the baseline `update`
    // permission first (viewer/reviewer never write). Sensitive transitions
    // additionally require their specific sensitive action permission.
    const updateAuthz = requireRole(actor, 'update');
    if (!updateAuthz.ok) return res.status(updateAuthz.status || 403).json({ error: updateAuthz.error });

    if (sensitive) {
      const authz = requireRole(actor, sensitive);
      if (!authz.ok) return res.status(authz.status || 403).json({ error: authz.error });
    }

    // Stage A1: authors may only edit their own drafts — never foreign posts
    // or published articles. Applies to every author edit path.
    if (actor && actor.actor_role === 'author') {
      const isDraft = String(postData.status || 'draft') === 'draft';
      const owns = Boolean(actor.actor_id) && postData.created_by === actor.actor_id;
      if (!isDraft || !owns) {
        return res.status(403).json({ error: 'Authors may only edit their own drafts' });
      }
    }

    if (actionName === 'restore') safeUpdates.deleted_at = null;
    if (actionName === 'soft_delete') safeUpdates.deleted_at = nowIso;

    // (publish sensitive check happens above via requireRole when transitioning to published)

    // scheduled requires valid scheduled_at; cannot schedule deleted
    const hasSchedField = updates?.scheduled_at !== undefined;
    const rawSched = updates?.scheduled_at;
    delete safeUpdates.scheduled_at; // rebuild cleanly
    if (newStatus === 'scheduled') {
      const sched = hasSchedField && rawSched !== null && rawSched !== '' ? rawSched : currentScheduledAt;
      if (!isValidScheduledAt(sched)) return res.status(400).json({ error: 'scheduled status requires a valid scheduled_at' });
      safeUpdates.scheduled_at = new Date(sched).toISOString();
    } else if (hasSchedField) {
      if (rawSched === null || rawSched === '') {
        safeUpdates.scheduled_at = null;
      } else {
        if (!isValidScheduledAt(rawSched)) return res.status(400).json({ error: 'invalid scheduled_at' });
        safeUpdates.scheduled_at = new Date(rawSched).toISOString();
      }
    }

    if (newStatus !== currentStatus) safeUpdates.status = newStatus;

    if (newStatus === 'draft') {
      safeUpdates.published_at = null;
      if (currentStatus === 'published' || currentStatus === 'scheduled') safeUpdates.published_by = null;
    } else if (newStatus === 'published') {
      safeUpdates.published_at = currentPublishedAt || nowIso;
      safeUpdates.published_by = actor && actor.actor_id ? actor.actor_id : null;
      safeUpdates.scheduled_at = null;
    } else {
      safeUpdates.published_at = currentPublishedAt;
    }

    safeUpdates.updated_by = actor && actor.actor_id ? actor.actor_id : null;
    if (updates?.autosave === true || actionName === 'autosave') safeUpdates.last_autosaved_at = nowIso;

    // append-only revision BEFORE mutation (no data loss); audit AFTER attempt
    const auditAction = sensitive || actionName || (newStatus !== currentStatus ? 'status_change' : (updates?.autosave ? 'autosave' : 'update'));
    await recordRevision(supabaseSrv, postData, String(auditAction).slice(0,80), actor, requestId);

    // A1-05: conditional update to reduce TOCTOU window. The mutation is applied
    // only when the row still matches the state/ownership assumptions used for
    // authorization. A concurrent change yields 409 (no silent overwrite).
    let updateQuery = supabaseSrv
      .from('posts')
      .update(safeUpdates)
      .eq('id', postId || postData.id)
      .eq('status', currentStatus);

    if (actionName === 'restore') {
      // Restore is only valid for a soft-deleted row.
      updateQuery = updateQuery.not('deleted_at', 'is', null);
    } else {
      updateQuery = updateQuery.is('deleted_at', null);
    }

    // Authors may only mutate their own draft; enforce at DB condition too.
    if (actor && actor.actor_role === 'author') {
      if (!actor.actor_id) return res.status(403).json({ error: 'Authors may only edit their own drafts' });
      updateQuery = updateQuery.eq('created_by', actor.actor_id).eq('status', 'draft').is('deleted_at', null);
    }

    const { data: updatedRow, error: updateError } = await updateQuery.select('id').maybeSingle();

    if (updateError) {
      console.error('PUT update error:', updateError);
      return res.status(500).json({ error: 'Failed to update post' });
    }
    if (!updatedRow) {
      return res.status(409).json({ error: 'Post state changed; retry the update' });
    }

    await recordAudit(supabaseSrv, {
      postId: postId || postData.id, actor, action: String(auditAction).slice(0,80),
      fromStatus: currentStatus, toStatus: newStatus, requestId,
      metadata: { autosave: updates?.autosave === true, fields: Object.keys(safeUpdates) },
    });

    if (updates?.sources !== undefined && Array.isArray(updates.sources)) {
      await supabaseSrv.from('post_sources').delete().eq('post_id', postId || postData.id);
      if (updates.sources.length > 0) {
        const sourcesToInsert = updates.sources
          .map(s => ({
            post_id: postId || postData.id,
            source_url: sanitizeText(s.source_url, 1000),
            source_title: sanitizeText(s.source_title || '', 300),
            source_type: sanitizeText(s.source_type || 'article', 40),
          }))
          .filter(s => s.source_url && isSafeUrl(s.source_url));
        if (sourcesToInsert.length > 0) {
          const { error: sourcesInsertError } = await supabaseSrv.from('post_sources').insert(sourcesToInsert);
          if (sourcesInsertError) console.error('post_sources insert error (PUT):', sourcesInsertError.message || sourcesInsertError);
        }
      }
    }

    const { data, error } = await supabaseSrv
      .from('posts')
      .select()
      .eq('id', postId || postData.id)
      .single();

    if (error) {
      console.error('PUT fetch error:', error);
      return res.status(500).json({ error: 'Failed to fetch updated post' });
    }

    return res.status(200).json({ post: toAdminPost(data, { single: true }) });
  }

  // -----------------------------------------------------
  // DELETE — SOFT DELETE only (Cycle 8). No hard delete. Requires sensitive role.
  // -----------------------------------------------------
  if (req.method === 'DELETE') {
    const authResult = await verifyAdminAuth();
    if (!authResult.valid) {
      return res.status(401).json({ error: authErrorMessage(authResult) });
    }
    if (!ensureServiceClient()) {
      return res.status(503).json({ error: 'Service temporarily unavailable' });
    }
    const actor = await resolveActor(authResult);
    const requestId = makeRequestId();

    const { id: idParam } = req.query || {};
    if (!idParam) {
      return res.status(400).json({ error: 'post UUID "id" is required for deletion' });
    }

    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidPattern.test(idParam)) {
      return res.status(400).json({ error: 'Invalid post UUID format' });
    }

    const { data: postData, error: fetchError } = await supabaseSrv
      .from('posts')
      .select('*')
      .eq('id', idParam)
      .single();

    if (fetchError || !postData) {
      return res.status(404).json({ error: 'Post not found' });
    }

    // sensitive action: verified actor + owner/editor (checked after read-only lookup)
    const authz = requireRole(actor, 'soft_delete');
    if (!authz.ok) return res.status(authz.status || 403).json({ error: authz.error });

    // No hard delete. Keep revisions + audit (FK ON DELETE RESTRICT/SET NULL).
    await recordRevision(supabaseSrv, postData, 'soft_delete', actor, requestId);
    const { data: deletedRow, error: deleteError } = await supabaseSrv
      .from('posts')
      .update({ deleted_at: new Date().toISOString(), updated_by: actor && actor.actor_id ? actor.actor_id : null })
      .eq('id', idParam)
      .is('deleted_at', null)
      .select('id')
      .maybeSingle();

    if (deleteError) {
      console.error('DELETE error:', deleteError);
      return res.status(500).json({ error: 'Failed to soft-delete post' });
    }
    if (!deletedRow) {
      return res.status(409).json({ error: 'Post state changed; retry the delete' });
    }

    await recordAudit(supabaseSrv, { postId: idParam, actor, action: 'soft_delete', fromStatus: postData.status, toStatus: postData.status, requestId });

    return res.status(200).json({ deleted: true, soft_deleted: true, post_id: idParam });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}

module.exports = async (req, res) => {
  try {
    return await handleRequest(req, res);
  } catch (err) {
    console.error('Posts API unexpected error:', err && err.message ? err.message : err);
    if (res.headersSent) {
      try { res.end(); } catch (_) {}
      return;
    }
    return res.status(500).json({ error: 'Internal server error' });
  }
};