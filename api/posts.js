const { verifyToken } = require('../lib/admin-auth');
const { rateLimit } = require('../lib/rate-limit');
const { sanitizeText, sanitizeRichContent, isSafeUrl, hasDangerousContent } = require('../lib/sanitize');

let createClientFn = null;
function getCreateClient() {
  if (!createClientFn) createClientFn = require('@supabase/supabase-js').createClient;
  return createClientFn;
}

let supabaseAnon = null;
let supabaseSrv = null;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_STATUSES = ['draft', 'published', 'archived'];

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

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    const createClient = getCreateClient();
    supabaseAnon = createClient(process.env.SUPABASE_URL || '', process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_KEY || '');
    supabaseSrv = createClient(process.env.SUPABASE_URL || '', process.env.SUPABASE_SERVICE_KEY || '');
  } catch (e) {
    supabaseAnon = null;
    supabaseSrv = null;
  }

  // -----------------------------------------------------
  // AUTH HELPER: Verify HMAC token for admin operations
  // -----------------------------------------------------
  async function verifyAdminAuth() {
    const headers = req.headers || {};
    if (!headers.authorization || !headers.authorization.startsWith('Bearer ')) {
      return { valid: false, reason: 'missing' };
    }
    const token = headers.authorization.split('Bearer ')[1];
    try {
      const valid = verifyToken(token);
      return { valid: Boolean(valid), reason: valid ? null : 'invalid' };
    } catch (err) {
      return { valid: false, reason: 'invalid' };
    }
  }

  function authErrorMessage(authResult) {
    return authResult && authResult.reason === 'invalid'
      ? 'Token verification failed'
      : 'Missing token';
  }

  // -----------------------------------------------------
  // GET — ПУБЛИЧНИ И АДМИНИСТРАТИВНИ ПУБЛИКАЦИИ
  // -----------------------------------------------------
  if (req.method === 'GET') {
    const { locale, slug, id, limit = 20, offset = 0, status } = req.query || {};

    if (locale && locale !== 'bg' && locale !== 'en') {
      return res.status(400).json({ error: 'Invalid locale. Use "bg" or "en".' });
    }
    if (id && !UUID_PATTERN.test(id)) {
      return res.status(400).json({ error: 'Invalid post UUID format' });
    }

    // Validate status value — unsupported values must return 400
    const allowedStatuses = ['published', 'draft', 'archived', 'all'];
    if (status && !allowedStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid status value' });
    }

    // Authorize: valid HMAC token required for non-published statuses
    const authResult = await verifyAdminAuth();
    if (!authResult.valid && status && status !== 'published') {
      return res.status(401).json({ error: authErrorMessage(authResult) });
    }
    if (!authResult.valid) {
      const rl = rateLimit(req, { limit: 60, windowMs: 60 * 1000 });
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec || 60));
        return res.status(429).json({ error: 'Too many requests' });
      }
    }

    // Determine client and SELECT projection based on authorization.
    // Lists stay light; fetching one post (by slug or id) includes the body so
    // public article pages and the admin editor can render it.
    const isAdmin = authResult.valid;
    const client = isAdmin ? supabaseSrv : supabaseAnon;
    const singleFields = 'excerpt, content';
    const adminListFields = 'id, title, locale, status, slug, cover_image_url, seo_title, seo_description, tags, published_at, created_at, translation_group_id, post_sources(post_id, source_url, source_title, source_type)';
    const publicListFields = 'id, title, locale, status, slug, cover_image_url, seo_title, seo_description, tags, published_at, created_at, translation_group_id';
    const isSingle = Boolean(slug || id);
    let selectQuery = isAdmin ? adminListFields : publicListFields;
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

    let statusFilter = '';

    if (status && status !== 'all') {
      const allowedStatuses = ['draft', 'published', 'archived'];
      if (allowedStatuses.includes(status)) {
        statusFilter = status;
      }
    }

    if (statusFilter) {
      query = query.eq('status', statusFilter);
    } else if (!status && (!isAdmin || !isSingle)) {
      // Public lists and public single-post reads default to published.
      // Admin single-post reads (editor) must be able to open drafts.
      query = query.eq('status', 'published');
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

    return res.status(200).json({
      posts: data || [],
      total: count || 0,
      limit: pageLimit,
      offset: pageOffset,
    });
  }

  // -----------------------------------------------------
  // POST — СЪЗДАВАНЕ НА ПУБЛИКАЦИЯ (admin only)
  // -----------------------------------------------------
  if (req.method === 'POST') {
    // Check admin auth: verify HMAC token
    const authResult = await verifyAdminAuth();
    if (!authResult.valid) {
      return res.status(401).json({ error: authErrorMessage(authResult) });
    }
    // Admin authorization: valid HMAC token grants access.
    // No ADMIN_EMAILS or client-supplied email checks — verifyToken() alone authorizes.
    // Token already verified by verifyAdminAuth() above.

    const {
      title, slug, locale, excerpt, content, status,
      cover_image_url, seo_title, seo_description, tags,
      sources, translation_group_id,
    } = req.body || {};

    if (!title || !slug || !locale) {
      return res.status(400).json({ error: 'title, slug and locale are required' });
    }
    if (locale !== 'bg' && locale !== 'en') {
      return res.status(400).json({ error: 'locale must be "bg" or "en"' });
    }

    if (status && !ALLOWED_STATUSES.includes(String(status).trim())) {
      return res.status(400).json({ error: 'status must be one of: draft, published, archived' });
    }
    if (sources !== undefined && !Array.isArray(sources)) {
      return res.status(400).json({ error: 'sources must be an array' });
    }

    const safeTitle = sanitizeText(title, 200);
    const safeSlug = sanitizeText(slug, 120).toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    const safeExcerpt = sanitizeText(excerpt || '', 500);
    const safeContent = sanitizeRichContent(content || '', 100000);
    const safeStatus = status ? String(status).trim() : 'draft';
    const safeSeoTitle = sanitizeText(seo_title || '', 120);
    const safeSeoDescription = sanitizeText(seo_description || '', 300);
    const safeCover = cover_image_url ? sanitizeText(cover_image_url, 1000) : null;

    for (const [k, v] of Object.entries({ title: safeTitle, excerpt: safeExcerpt, content: safeContent, seo_title: safeSeoTitle, seo_description: safeSeoDescription })) {
      if (hasDangerousContent(String(v))) return res.status(400).json({ error: `${k} contains unsafe content` });
    }
    if (safeCover && !isSafeUrl(safeCover)) return res.status(400).json({ error: 'cover_image_url is invalid' });
    if (!safeSlug) return res.status(400).json({ error: 'slug is required' });

    // Slug is unique per locale (also enforced by a DB unique index).
    // Check explicitly so the API returns a useful 409 instead of a generic DB error.
    const { data: existingSlug } = await supabaseSrv
      .from('posts')
      .select('id')
      .eq('slug', safeSlug)
      .eq('locale', locale)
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
        .single();
      if (!groupCheck) {
        return res.status(400).json({ error: 'Invalid translation group' });
      }
      finalTranslationGroupId = translation_group_id;
    }

    const publishedAt = safeStatus === 'published' ? new Date() : null;

    const postData = {
      title: safeTitle,
      slug: safeSlug,
      locale,
      excerpt: safeExcerpt,
      content: safeContent,
      status: safeStatus,
      cover_image_url: safeCover || null,
      seo_title: safeSeoTitle,
      seo_description: safeSeoDescription,
      tags: normalizeTags(tags),
      translation_group_id: finalTranslationGroupId,
      published_at: publishedAt,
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

    if (safeSources.length > 0) {
      const sourcesToInsert = safeSources.map(s => {
        return {
          post_id: data.id,
          source_url: s.source_url,
          source_title: s.source_title,
          source_type: s.source_type,
        };
      });
      await supabaseSrv.from('post_sources').insert(sourcesToInsert);
    }

    return res.status(201).json({ post: data, sources_saved: safeSources.length || 0 });
  }

  // -----------------------------------------------------
  // PUT — РЕДАКТИРАНЕ (admin only)
  // -----------------------------------------------------
  if (req.method === 'PUT') {
    // Check admin auth: verify HMAC token
    const authResult = await verifyAdminAuth();
    if (!authResult.valid) {
      return res.status(401).json({ error: authErrorMessage(authResult) });
    }
    // Admin authorization: valid HMAC token grants access.
    // No ADMIN_EMAILS or client-supplied email checks — verifyToken() alone authorizes.
    // Token already verified by verifyAdminAuth() above.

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
        .select('id, locale, translation_group_id, status, published_at')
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
        .select('id, locale, translation_group_id, status, published_at')
        .eq('slug', slugParam)
        .single();
      if (fetchError || !foundData) {
        return res.status(404).json({ error: 'Post not found' });
      }
      postData = foundData;
    }

    // Explicitly handle invalid status values using existing validation
    if (updates?.status !== undefined && !ALLOWED_STATUSES.includes(String(updates.status).trim())) {
      return res.status(400).json({ error: 'status must be one of: draft, published, archived' });
    }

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
    };

    Object.keys(safeUpdates).forEach(key => {
      if (safeUpdates[key] === null) {
        delete safeUpdates[key];
      }
    });
    if (safeUpdates.title !== undefined) safeUpdates.title = sanitizeText(safeUpdates.title, 200);
    if (safeUpdates.slug !== undefined) safeUpdates.slug = sanitizeText(safeUpdates.slug, 120).toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    if (safeUpdates.excerpt !== undefined) safeUpdates.excerpt = sanitizeText(safeUpdates.excerpt, 500);
    if (safeUpdates.content !== undefined) safeUpdates.content = sanitizeRichContent(safeUpdates.content, 100000);
    if (safeUpdates.seo_title !== undefined) safeUpdates.seo_title = sanitizeText(safeUpdates.seo_title, 120);
    if (safeUpdates.seo_description !== undefined) safeUpdates.seo_description = sanitizeText(safeUpdates.seo_description, 300);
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
          .single();
        if (!groupCheck) {
          return res.status(400).json({ error: 'Invalid translation group' });
        }
        safeUpdates.translation_group_id = tg;
      }
    }

    // ── published_at lifecycle ──────────────────────────────
    const currentStatus = postData.status;
    const currentPublishedAt = postData.published_at || null;
    const newStatus = (updates?.status !== undefined ? String(updates.status).trim() : currentStatus) || currentStatus;
    const nowIso = new Date().toISOString();

    if (newStatus === 'draft') {
      safeUpdates.published_at = null;            // published -> draft clears
    } else if (newStatus === 'published') {
      // transitioning to published without an existing timestamp -> set now;
      // already-published edits preserve the original timestamp.
      safeUpdates.published_at = currentPublishedAt || nowIso;
    } else {
      // archived (and any other retained state): preserve existing timestamp.
      safeUpdates.published_at = currentPublishedAt;
    }

    const { error: updateError } = await supabaseSrv
      .from('posts')
      .update(safeUpdates)
      .eq('id', postId || postData.id);

    if (updateError) {
      console.error('PUT update error:', updateError);
      return res.status(500).json({ error: 'Failed to update post' });
    }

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
          await supabaseSrv.from('post_sources').insert(sourcesToInsert);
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

    return res.status(200).json({ post: data });
  }

  // -----------------------------------------------------
  // DELETE — изтриване на статия (admin only)
  // -----------------------------------------------------
  if (req.method === 'DELETE') {
    // Check admin auth: verify HMAC token
    const authResult = await verifyAdminAuth();
    if (!authResult.valid) {
      return res.status(401).json({ error: authErrorMessage(authResult) });
    }
    // Admin authorization: valid HMAC token grants access.
    // No ADMIN_EMAILS or client-supplied email checks — verifyToken() alone authorizes.
    // Token already verified by verifyAdminAuth() above.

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
      .select('id, locale')
      .eq('id', idParam)
      .single();

    if (fetchError || !postData) {
      return res.status(404).json({ error: 'Post not found' });
    }

    const { error: deleteError } = await supabaseSrv
      .from('posts')
      .delete()
      .eq('id', idParam);

    if (deleteError) {
      console.error('DELETE error:', deleteError);
      return res.status(500).json({ error: 'Failed to delete post' });
    }

    return res.status(200).json({ deleted: true, post_id: idParam });
  }

  return res.status(405).json({ error: 'Method not allowed' });
};