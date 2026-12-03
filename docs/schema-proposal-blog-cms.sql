-- 420 Beans — Blog CMS / RBAC / Revisions / Audit SCHEMA PROPOSAL
-- STATUS: PROPOSAL ONLY — DO NOT APPLY WITHOUT SEPARATE EXPLICIT APPROVAL.
-- Date: 2026-12-03
-- Branch: feature/blog-cms-ai-workflow
--
-- IMPORTANT:
-- 1) This file is a draft proposal for review. It has NOT been executed.
-- 2) Do NOT copy into production migration pipeline without explicit approval.
-- 3) Verify existing Supabase schema/data before any apply.
-- 4) All changes must be additive and data-preserving.
-- 5) RLS/auth model requires product/owner decision (Supabase Auth vs admin_users bootstrap).

BEGIN;

-- =========================================
-- 1) Extend posts (additive)
-- =========================================
ALTER TABLE public.posts
  ADD COLUMN IF NOT EXISTS author_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS cover_alt text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS og_image_url text,
  ADD COLUMN IF NOT EXISTS scheduled_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_by text,
  ADD COLUMN IF NOT EXISTS updated_by text,
  ADD COLUMN IF NOT EXISTS published_by text,
  ADD COLUMN IF NOT EXISTS ai_assisted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS ai_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS preview_token_hash text,
  ADD COLUMN IF NOT EXISTS preview_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_autosaved_at timestamptz;

-- Optional status expansion to include scheduled. Check existing constraint name first.
-- ALTER TABLE public.posts DROP CONSTRAINT IF EXISTS posts_status_check;
-- ALTER TABLE public.posts ADD CONSTRAINT posts_status_check
--   CHECK (status IN ('draft','scheduled','published','archived'));

-- =========================================
-- 2) Revisions (full snapshot, append-only)
-- =========================================
CREATE TABLE IF NOT EXISTS public.post_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  revision_no integer NOT NULL,
  snapshot jsonb NOT NULL,
  reason text NOT NULL DEFAULT 'edit',
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text,
  UNIQUE (post_id, revision_no)
);

CREATE INDEX IF NOT EXISTS post_revisions_post_id_created_at_idx
  ON public.post_revisions (post_id, created_at DESC);

-- =========================================
-- 3) Audit log (append-only)
-- =========================================
CREATE TABLE IF NOT EXISTS public.post_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid REFERENCES public.posts(id) ON DELETE SET NULL,
  actor_id text,
  actor_role text,
  action text NOT NULL,
  from_status text,
  to_status text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS post_audit_log_post_id_created_at_idx
  ON public.post_audit_log (post_id, created_at DESC);
CREATE INDEX IF NOT EXISTS post_audit_log_action_created_at_idx
  ON public.post_audit_log (action, created_at DESC);

-- =========================================
-- 4) RBAC proposal (needs decision)
-- =========================================
-- Option A (recommended): Supabase Auth + admin_users table
-- CREATE TABLE IF NOT EXISTS public.admin_users (
--   user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
--   role text NOT NULL CHECK (role IN ('owner','editor','author','reviewer','viewer')),
--   display_name text NOT NULL DEFAULT '',
--   active boolean NOT NULL DEFAULT true,
--   created_at timestamptz NOT NULL DEFAULT now(),
--   updated_at timestamptz NOT NULL DEFAULT now()
-- );

-- Option B (temporary bootstrap): keep HMAC admin login but add actor identity fields and
-- restrict publish/delete/restore server-side to owner role only after identity model exists.

-- =========================================
-- 5) Indexes for public/admin queries
-- =========================================
CREATE INDEX IF NOT EXISTS posts_status_locale_published_at_idx
  ON public.posts (status, locale, published_at DESC);
CREATE INDEX IF NOT EXISTS posts_category_idx ON public.posts (category);
CREATE INDEX IF NOT EXISTS posts_scheduled_at_idx ON public.posts (scheduled_at) WHERE scheduled_at IS NOT NULL;

-- =========================================
-- 6) RLS (proposal - review carefully)
-- =========================================
-- Public can read only published posts that are not future-scheduled.
-- DROP POLICY IF EXISTS "Public read published posts" ON public.posts;
-- CREATE POLICY "Public read published posts" ON public.posts
--   FOR SELECT TO anon
--   USING (status = 'published' AND (scheduled_at IS NULL OR scheduled_at <= now()));

-- Revisions/audit: no anon access; service role or strict authenticated role policies only.
-- ALTER TABLE public.post_revisions ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.post_audit_log ENABLE ROW LEVEL SECURITY;

COMMIT;

-- ROLLBACK PLAN (additive):
-- - Leave additive columns/tables in place; disable new code paths.
-- - Do NOT drop tables with data unless separately approved and backed up.
-- - Restore old API behavior behind feature flag if needed.