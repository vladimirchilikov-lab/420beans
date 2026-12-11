import { describe, it, expect } from 'vitest';
const wf = require('../lib/blog-workflow.js');

describe('Cycle 8 — status + scheduled validation', () => {
  it('allowed statuses include scheduled', () => {
    expect(wf.ALLOWED_STATUSES).toEqual(['draft', 'scheduled', 'published', 'archived']);
  });
  it('rejects invalid status', () => expect(wf.isAllowedStatus('deleted')).toBe(false));
  it('scheduled_at must be a valid date', () => {
    expect(wf.isValidScheduledAt('not-a-date')).toBe(false);
    expect(wf.isValidScheduledAt('')).toBe(false);
    expect(wf.isValidScheduledAt(null)).toBe(false);
    expect(wf.isValidScheduledAt('2999-01-01T00:00:00.000Z')).toBe(true);
  });
});

describe('Cycle 8 — public visibility', () => {
  const now = new Date('2026-12-03T12:00:00.000Z');
  it('published public; draft/scheduled-future/archived not', () => {
    expect(wf.isPubliclyVisible({ status: 'published', deleted_at: null }, now)).toBe(true);
    expect(wf.isPubliclyVisible({ status: 'draft' }, now)).toBe(false);
    expect(wf.isPubliclyVisible({ status: 'archived' }, now)).toBe(false);
    expect(wf.isPubliclyVisible({ status: 'scheduled', scheduled_at: '2999-01-01T00:00:00.000Z' }, now)).toBe(false);
  });
  it('scheduled becomes public only when due', () => {
    expect(wf.isPubliclyVisible({ status: 'scheduled', scheduled_at: '2026-12-03T11:00:00.000Z' }, now)).toBe(true);
  });
  it('soft-deleted is never public', () => {
    expect(wf.isPubliclyVisible({ status: 'published', deleted_at: '2026-12-01T00:00:00.000Z' }, now)).toBe(false);
  });
});

describe('Cycle 8 — RBAC matrix', () => {
  const owner = { mode: 'supabase-auth', actor_id: 'u1', actor_role: 'owner' };
  const editor = { mode: 'supabase-auth', actor_id: 'u2', actor_role: 'editor' };
  const author = { mode: 'supabase-auth', actor_id: 'u3', actor_role: 'author' };
  const reviewer = { mode: 'supabase-auth', actor_id: 'u4', actor_role: 'reviewer' };
  const viewer = { mode: 'supabase-auth', actor_id: 'u5', actor_role: 'viewer' };
  const hmac = { mode: 'hmac-compat', actor_id: null, actor_role: null };

  it('owner can publish/schedule/archive/restore/soft-delete/revision_restore', () => {
    for (const a of ['publish','unpublish','schedule','archive','restore','soft_delete','revision_restore']) {
      expect(wf.requireRole(owner, a).ok).toBe(true);
    }
  });
  it('editor can publish but cannot manage users', () => {
    expect(wf.requireRole(editor, 'publish').ok).toBe(true);
    expect(wf.requireRole(editor, 'manage_users').ok).toBe(false);
  });
  it('author can create draft but cannot publish/schedule/archive/restore/soft-delete', () => {
    expect(wf.requireRole(author, 'create_draft').ok).toBe(true);
    expect(wf.requireRole(author, 'publish').ok).toBe(false);
    expect(wf.requireRole(author, 'schedule').ok).toBe(false);
    expect(wf.requireRole(author, 'archive').ok).toBe(false);
    expect(wf.requireRole(author, 'soft_delete').ok).toBe(false);
    expect(wf.requireRole(author, 'restore').ok).toBe(false);
  });
  it('reviewer can approve AI draft but cannot publish', () => {
    expect(wf.requireRole(reviewer, 'ai_draft_approval').ok).toBe(true);
    expect(wf.requireRole(reviewer, 'publish').ok).toBe(false);
  });
  it('viewer is read-only', () => {
    expect(wf.requireRole(viewer, 'publish').ok).toBe(false);
    expect(wf.requireRole(viewer, 'create_draft').ok).toBe(false);
  });
  it('sensitive actions blocked without verified supabase-auth actor', () => {
    expect(wf.requireRole(hmac, 'publish').ok).toBe(false);
    expect(wf.requireRole(null, 'publish').ok).toBe(false);
    expect(wf.requireRole({ mode: 'supabase-auth', actor_id: 'x', actor_role: 'owner' }, 'bogus').ok).toBe(false);
  });
  it('no client-provided role is trusted', () => {
    expect(wf.requireRole({ mode: 'hmac-compat', actor_role: 'owner' }, 'publish').ok).toBe(false);
    expect(wf.requireRole({ mode: 'supabase-auth', actor_id: 'x', actor_role: 'nonsense' }, 'publish').ok).toBe(false);
  });
});

describe('Cycle 8 — public projection hides sensitive fields', () => {
  it('toPublicPost omits tokens/actor/ai/revision/audit', () => {
    const p = wf.toPublicPost({
      id: '1', title: 't', status: 'published', content: 'c',
      preview_token_hash: 'x', preview_expires_at: 'x', created_by: 'x', updated_by: 'x', published_by: 'x',
      ai_assisted: true, ai_metadata: { secret: 1 }, deleted_at: null, actor_id: 'x', actor_role: 'owner',
      post_revisions: [], post_audit_log: [],
    }, { single: true });
    for (const k of ['preview_token_hash','preview_expires_at','created_by','updated_by','published_by','ai_assisted','ai_metadata','deleted_at','actor_id','actor_role','post_revisions','post_audit_log']) {
      expect(p[k]).toBeUndefined();
    }
    expect(p.content).toBe('c');
  });
  it('list projection omits content', () => {
    expect(wf.toPublicPost({ id: '1', content: 'c' }, { single: false }).content).toBeUndefined();
  });
});
