const { verifyToken } = require('../lib/admin-auth');
const { rateLimit } = require('../lib/rate-limit');
const { sanitizeText, isSafeUrl } = require('../lib/sanitize');
const { requireRole } = require('../lib/blog-workflow');

let createClientFn = null;
function getCreateClient() {
  if (!createClientFn) createClientFn = require('@supabase/supabase-js').createClient;
  return createClientFn;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOURCE_TYPES = new Set(['article', 'study', 'video', 'book', 'website', 'other']);

function json(res, status, body) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json(body);
}

function getBearer(req) {
  const h = (req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
}

async function supabaseActorFromToken(token, supabaseSrv) {
  try {
    if (!supabaseSrv || !supabaseSrv.auth || typeof supabaseSrv.auth.getUser !== 'function') return null;
    const { data, error } = await supabaseSrv.auth.getUser(token);
    if (error || !data || !data.user || !data.user.id) return null;
    const user = data.user;
    const { data: admin } = await supabaseSrv
      .from('admin_users')
      .select('user_id, role, active')
      .eq('user_id', user.id)
      .eq('active', true)
      .maybeSingle();
    if (!admin || !admin.active) return null;
    return { actor_id: user.id, actor_role: admin.role, mode: 'supabase-auth' };
  } catch (_) { return null; }
}

async function verifyAdminAuth(req, supabaseSrv) {
  const token = getBearer(req);
  if (!token) return { valid: false, reason: 'missing' };
  let hmac = false;
  try { hmac = verifyToken(token); } catch (_) { hmac = false; }
  const sa = await supabaseActorFromToken(token, supabaseSrv);
  if (sa) return { valid: true, token, ...sa };
  if (hmac) return { valid: true, token, mode: 'hmac-compat', actor_id: null, actor_role: null };
  return { valid: false, reason: 'invalid' };
}

function authError(authResult) {
  return authResult && authResult.reason === 'invalid' ? 'Token verification failed' : 'Missing token';
}

function sanitizeSourceInput(body) {
  const source_url = sanitizeText(body.source_url, 1000);
  const source_title = sanitizeText(body.source_title || '', 300);
  const rawType = sanitizeText(body.source_type || 'article', 40).toLowerCase();
  const source_type = SOURCE_TYPES.has(rawType) ? rawType : 'article';
  return { source_url, source_title, source_type };
}

async function authorizeMutationForPost(supabaseSrv, postId, actor) {
  if (!actor || actor.mode !== 'supabase-auth' || !actor.actor_role) {
    return { ok: false, status: 403, error: 'Verified Supabase Auth actor required' };
  }

  const { data: post, error } = await supabaseSrv
    .from('posts')
    .select('id, created_by, status, deleted_at')
    .eq('id', postId)
    .maybeSingle();
  if (error) return { ok: false, status: 500, error: 'Failed to verify post' };
  if (!post) return { ok: false, status: 404, error: 'Post not found' };

  if (actor.actor_role === 'owner' || actor.actor_role === 'editor') {
    return { ok: true };
  }

  if (actor.actor_role === 'author') {
    const ownsPost = Boolean(actor.actor_id) && post.created_by === actor.actor_id;
    const isDraft = post.status === 'draft';
    const isNotDeleted = !post.deleted_at;
    if (!ownsPost || !isDraft || !isNotDeleted) {
      return { ok: false, status: 403, error: 'Authors may only manage sources on their own drafts' };
    }
    return { ok: true };
  }

  return { ok: false, status: 403, error: 'Forbidden' };
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const rl = rateLimit(req, { limit: 60, windowMs: 60 * 1000 });
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec || 60));
    return json(res, 429, { error: 'Too many requests' });
  }

  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
    return json(res, 500, { error: 'Server misconfiguration' });
  }

  const createClient = getCreateClient();
  const supabaseSrv = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

  const auth = await verifyAdminAuth(req, supabaseSrv);
  if (!auth.valid) return json(res, 401, { error: authError(auth) });

  // For mutations, require a verified role (hmac-compat has no role)
  if (['POST', 'PUT', 'DELETE'].includes(req.method)) {
    const authz = requireRole({ actor_role: auth.actor_role, mode: auth.mode }, 'update');
    if (!authz.ok) return json(res, authz.status || 403, { error: authz.error || 'Forbidden' });
  }

  const query = req.query || {};
  const body = req.body && typeof req.body === 'object' ? req.body : {};

  try {
    if (req.method === 'GET') {
      const postId = String(query.post_id || '').trim();
      if (!UUID.test(postId)) return json(res, 400, { error: 'Invalid post_id' });
      const { data: post, error: postErr } = await supabaseSrv.from('posts').select('id').eq('id', postId).maybeSingle();
      if (postErr) return json(res, 500, { error: 'Failed to verify post' });
      if (!post) return json(res, 404, { error: 'Post not found' });
      const { data, error } = await supabaseSrv
        .from('post_sources')
        .select('id, post_id, source_url, source_title, source_type, created_at')
        .eq('post_id', postId)
        .order('created_at', { ascending: true });
      if (error) return json(res, 500, { error: 'Failed to list sources' });
      return json(res, 200, { sources: data || [] });
    }

    if (req.method === 'POST') {
      const postId = String(body.post_id || query.post_id || '').trim();
      if (!UUID.test(postId)) return json(res, 400, { error: 'Invalid post_id' });
      const postAuthz = await authorizeMutationForPost(supabaseSrv, postId, auth);
      if (!postAuthz.ok) return json(res, postAuthz.status, { error: postAuthz.error });
      const src = sanitizeSourceInput(body);
      if (!src.source_url || !isSafeUrl(src.source_url)) return json(res, 400, { error: 'Valid source_url is required' });
      // Prevent exact duplicate association
      const { data: dup } = await supabaseSrv
        .from('post_sources')
        .select('id')
        .eq('post_id', postId)
        .eq('source_url', src.source_url)
        .maybeSingle();
      if (dup) return json(res, 409, { error: 'Source already exists for this post' });
      const { data, error } = await supabaseSrv
        .from('post_sources')
        .insert({ post_id: postId, ...src })
        .select('id, post_id, source_url, source_title, source_type, created_at')
        .single();
      if (error) return json(res, 500, { error: 'Failed to create source' });
      return json(res, 201, { source: data });
    }

    if (req.method === 'PUT') {
      const sourceId = String(body.id || query.id || '').trim();
      const postId = String(body.post_id || query.post_id || '').trim();
      if (!UUID.test(sourceId)) return json(res, 400, { error: 'Invalid source id' });
      if (!UUID.test(postId)) return json(res, 400, { error: 'Invalid post_id' });
      const { data: existing, error: exErr } = await supabaseSrv
        .from('post_sources')
        .select('id, post_id, source_url, source_title, source_type, created_at')
        .eq('id', sourceId)
        .maybeSingle();
      if (exErr) return json(res, 500, { error: 'Failed to load source' });
      if (!existing) return json(res, 404, { error: 'Source not found' });
      if (existing.post_id !== postId) return json(res, 403, { error: 'Source does not belong to this post' });
      const postAuthz = await authorizeMutationForPost(supabaseSrv, postId, auth);
      if (!postAuthz.ok) return json(res, postAuthz.status, { error: postAuthz.error });

      const updates = {};
      if (body.source_url !== undefined) {
        const url = sanitizeText(body.source_url, 1000);
        if (!url || !isSafeUrl(url)) return json(res, 400, { error: 'Valid source_url is required' });
        updates.source_url = url;
      }
      if (body.source_title !== undefined) updates.source_title = sanitizeText(body.source_title, 300);
      if (body.source_type !== undefined) {
        const rawType = sanitizeText(body.source_type, 40).toLowerCase();
        updates.source_type = SOURCE_TYPES.has(rawType) ? rawType : 'article';
      }
      if (Object.keys(updates).length === 0) return json(res, 400, { error: 'No valid fields to update' });

      // Prevent duplicate URL within same post when changing URL
      if (updates.source_url && updates.source_url !== existing.source_url) {
        const { data: dup } = await supabaseSrv
          .from('post_sources')
          .select('id')
          .eq('post_id', postId)
          .eq('source_url', updates.source_url)
          .neq('id', sourceId)
          .maybeSingle();
        if (dup) return json(res, 409, { error: 'Source URL already exists for this post' });
      }

      const { data, error } = await supabaseSrv
        .from('post_sources')
        .update(updates)
        .eq('id', sourceId)
        .eq('post_id', postId)
        .select('id, post_id, source_url, source_title, source_type, created_at')
        .single();
      if (error) return json(res, 500, { error: 'Failed to update source' });
      return json(res, 200, { source: data });
    }

    if (req.method === 'DELETE') {
      const sourceId = String(query.id || body.id || '').trim();
      const postId = String(query.post_id || body.post_id || '').trim();
      if (!UUID.test(sourceId)) return json(res, 400, { error: 'Invalid source id' });
      if (!UUID.test(postId)) return json(res, 400, { error: 'Invalid post_id' });
      const { data: existing, error: exErr } = await supabaseSrv
        .from('post_sources')
        .select('id, post_id')
        .eq('id', sourceId)
        .maybeSingle();
      if (exErr) return json(res, 500, { error: 'Failed to load source' });
      if (!existing) return json(res, 404, { error: 'Source not found' });
      if (existing.post_id !== postId) return json(res, 403, { error: 'Source does not belong to this post' });
      const postAuthz = await authorizeMutationForPost(supabaseSrv, postId, auth);
      if (!postAuthz.ok) return json(res, postAuthz.status, { error: postAuthz.error });
      const { error } = await supabaseSrv
        .from('post_sources')
        .delete()
        .eq('id', sourceId)
        .eq('post_id', postId);
      if (error) return json(res, 500, { error: 'Failed to delete source' });
      return json(res, 200, { ok: true });
    }

    return json(res, 405, { error: 'Method not allowed' });
  } catch (err) {
    console.error('Sources API error', err && err.message ? err.message : err);
    return json(res, 500, { error: 'Internal server error' });
  }
};