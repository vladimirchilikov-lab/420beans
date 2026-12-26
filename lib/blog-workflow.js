'use strict';

// Cycle 8 — blog lifecycle + RBAC helpers.
// Pure functions; no secrets, no DB, no logging. Server-side only.

const ALLOWED_STATUSES = ['draft', 'scheduled', 'published', 'archived'];
const PUBLIC_STATUSES = ['published', 'scheduled']; // scheduled public only when due
const ROLES = ['owner', 'editor', 'author', 'reviewer', 'viewer'];

// Sensitive actions require a verified Supabase Auth actor + allowed role.
// (No client-provided role. No fallback "every admin is owner".)
const SENSITIVE_ACTIONS = [
  'publish', 'unpublish', 'schedule', 'archive', 'restore',
  'soft_delete', 'revision_restore', 'ai_draft_approval',
];

const ROLE_ALLOWED = {
  owner: {
    create_draft: true, update: true, preview: true, revision_restore: true,
    publish: true, unpublish: true, schedule: true, archive: true, restore: true,
    soft_delete: true, ai_draft_approval: true, read_audit: true, read_revisions: true,
    manage_users: true,
    // Stage A1 — admin panel (commerce/content) actions; owner/editor only.
    'products.save': true, 'products.delete': true, 'content.save': true,
    'image.upload': true, 'orders.setStatus': true, 'orders.list': true,
  },
  editor: {
    create_draft: true, update: true, preview: true, revision_restore: true,
    publish: true, unpublish: true, schedule: true, archive: true, restore: true,
    soft_delete: true, ai_draft_approval: true, read_audit: true, read_revisions: true,
    manage_users: false,
    // Stage A1 — admin panel (commerce/content) actions; owner/editor only.
    'products.save': true, 'products.delete': true, 'content.save': true,
    'image.upload': true, 'orders.setStatus': true, 'orders.list': true,
  },
  author: {
    create_draft: true, update: true, preview: true, revision_restore: false,
    publish: false, unpublish: false, schedule: false, archive: false, restore: false,
    soft_delete: false, ai_draft_approval: false, read_audit: false, read_revisions: true,
    manage_users: false,
  },
  reviewer: {
    create_draft: false, update: false, preview: true, revision_restore: false,
    publish: false, unpublish: false, schedule: false, archive: false, restore: false,
    soft_delete: false, ai_draft_approval: true, read_audit: true, read_revisions: true,
    manage_users: false,
  },
  viewer: {
    create_draft: false, update: false, preview: true, revision_restore: false,
    publish: false, unpublish: false, schedule: false, archive: false, restore: false,
    soft_delete: false, ai_draft_approval: false, read_audit: false, read_revisions: false,
    manage_users: false,
  },
};

function isAllowedStatus(s) { return ALLOWED_STATUSES.includes(s); }
function isSensitiveAction(a) { return SENSITIVE_ACTIONS.includes(a); }
function normalizeRole(role) { return ROLES.includes(role) ? role : null; }

function can(actor, action) {
  if (!actor || actor.mode !== 'supabase-auth') return false;
  const role = normalizeRole(actor.actor_role);
  if (!role) return false;
  return Boolean(ROLE_ALLOWED[role] && ROLE_ALLOWED[role][action]);
}

// Draft creation/update are allowed for verified admins; sensitive actions are not.
// `hmac-compat` (temporary, non-production) has NO verified actor/role.
function requireRole(actor, action) {
  if (!actor || actor.mode !== 'supabase-auth' || !normalizeRole(actor.actor_role)) {
    // non-sensitive reads need not be blocked here, but nothing is granted without a verified actor
    return { ok: false, status: 403, error: 'Verified Supabase Auth actor with allowed role required' };
  }
  if (!can(actor, action)) {
    return { ok: false, status: 403, error: `Role '${actor.actor_role}' not allowed for ${action}` };
  }
  return { ok: true };
}

function isValidScheduledAt(value, { requireFuture = false, now = new Date() } = {}) {
  if (value === undefined || value === null || value === '') return false;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return false;
  if (requireFuture && d.getTime() <= now.getTime()) return false;
  return true;
}

function isPubliclyVisible(post, now = new Date()) {
  if (!post) return false;
  if (post.deleted_at) return false;
  if (post.status === 'published') return true;
  if (post.status === 'scheduled') {
    if (!post.scheduled_at) return false;
    const t = new Date(post.scheduled_at).getTime();
    if (Number.isNaN(t)) return false;
    return t <= now.getTime();
  }
  return false;
}

// Fields never exposed publicly.
const SENSITIVE_PUBLIC_FIELDS = [
  'preview_token_hash', 'preview_expires_at', 'ai_metadata', 'ai_assisted',
  'created_by', 'updated_by', 'published_by', 'actor_id', 'actor_role',
  'post_audit_log', 'post_revisions', 'deleted_at', 'last_autosaved_at',
];
const PUBLIC_POST_FIELDS = [
  'id', 'title', 'locale', 'status', 'slug', 'excerpt', 'content',
  'cover_image_url', 'cover_alt', 'seo_title', 'seo_description', 'tags',
  'published_at', 'created_at', 'updated_at', 'translation_group_id',
  'category', 'author_name', 'og_image_url', 'scheduled_at',
];

// Admin GET response minimization (Sprint 06I): never return raw preview tokens,
// internal AI metadata, or internal actor identifiers. Keep fields needed for
// legitimate CMS workflows (status, scheduling, slug, locale, content, sources).
const ADMIN_REDACTED_FIELDS = [
  'preview_token_hash', 'preview_expires_at', 'ai_metadata',
  'created_by', 'updated_by', 'published_by',
];

function toPublicPost(post, { single = false } = {}) {
  if (!post) return null;
  const out = {};
  for (const k of PUBLIC_POST_FIELDS) {
    if (k === 'content' && !single) continue;
    if (post[k] !== undefined) out[k] = post[k];
  }
  return out;
}

function stripSensitive(post) {
  if (!post || typeof post !== 'object') return post;
  const out = { ...post };
  for (const k of SENSITIVE_PUBLIC_FIELDS) delete out[k];
  return out;
}

// Admin projection: redact sensitive internal fields while preserving CMS fields.
function toAdminPost(post, { single = false } = {}) {
  if (!post || typeof post !== 'object') return post;
  const out = { ...post };
  for (const k of ADMIN_REDACTED_FIELDS) delete out[k];
  // Do not return internal post_sources join shape beyond what's needed? Keep post_sources.
  // List responses don't include content; single does (already controlled by query).
  if (!single && out.content !== undefined) delete out.content;
  if (!single && out.excerpt !== undefined) delete out.excerpt;
  return out;
}

// status transition guard. `action` used for audit. Sensitive checks done by caller.
function assertTransition(current, next) {
  const cur = current || 'draft';
  if (!isAllowedStatus(next)) return { ok: false, error: 'Invalid status' };
  if (cur === 'archived' && next !== 'archived') {
    // restore is a sensitive action; only allow out of archived explicitly
    return { ok: true, restore: true };
  }
  return { ok: true };
}

function makeRequestId() {
  return 'req-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

module.exports = {
  ALLOWED_STATUSES, PUBLIC_STATUSES, ROLES, SENSITIVE_ACTIONS, ROLE_ALLOWED,
  isAllowedStatus, isSensitiveAction, normalizeRole, can, requireRole,
  isValidScheduledAt, isPubliclyVisible, toPublicPost, stripSensitive, toAdminPost,
  assertTransition, makeRequestId, PUBLIC_POST_FIELDS, ADMIN_REDACTED_FIELDS,
};
