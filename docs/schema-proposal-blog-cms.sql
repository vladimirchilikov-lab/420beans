-- 420 Beans — Blog CMS / RBAC / Revisions / Audit SCHEMA PROPOSAL
-- STATUS: PROPOSAL ONLY — DO NOT APPLY WITHOUT SEPARATE EXPLICIT APPROVAL.
-- Date: 2026-12-03
-- Branch: feature/blog-cms-ai-workflow
--
-- IMPORTANT:
-- 1) This file is a draft proposal for review. It has NOT been executed.
-- 2) Do NOT copy into production migration pipeline without explicit approval.
-- 3) Verify existing Supabase schema/data before any apply. Read-only inspection
--    queries are included at the end; run them FIRST. Nothing here is applied.
-- 4) All changes must be additive and data-preserving. No DROP TABLE / DROP COLUMN
--    on real data. The single constraint swap in section 1c is data-safe inside a
--    transaction and re-adds a strictly wider check after a pre-check.
-- 5) RLS/auth model: OWNER DECISION REQUIRED.
--    Chosen for review: Option A — Supabase Auth + public.admin_users.
--    Option B (temporary HMAC bootstrap, section 1e) is kept commented.
--
-- MIGRATION ORDER:
--   (a) Backup (Supabase point-in-time + pg_dump) + read-only inspection.
--   (b) Apply section 0 baseline ONLY if posts/post_sources are missing.
--   (c) Apply sections 1-4 additive changes.
--   (d) Create Option A identity + admin_users; populate owner (manually, not here).
--   (e) Enable RLS + policies LAST; verify app still works; then lock down service key use.
--   (f) Smoke tests (see supabase reference smoke_tests_blog.sql + end of file).
--   ROLLBACK: see ROLLBACK PLAN at end. Transactional: any error rolls back.
--
-- NOTE: api/posts.js currently uses a SERVICE KEY which BYPASSES RLS and performs
-- its own auth/sanitization. RLS here is defense-in-depth, not a replacement.

BEGIN;

-- =========================================
-- 0) Baseline IF posts / post_sources are missing
--    (only runs when tables do not already exist; never alters existing shape)
-- =========================================
create table if not exists public.posts (
  id                    uuid primary key default gen_random_uuid(),
  title                 text not null,
  slug                  text not null,
  locale                text not null default 'bg'
                        check (locale in ('bg','en')),
  excerpt               text not null default '',
  content               text not null default '',
  status                text not null default 'draft'
                        check (status in ('draft','published','archived')),
  cover_image_url       text,
  seo_title             text not null default '',
  seo_description       text not null default '',
  tags                  text[] not null default '{}',
  published_at          timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  translation_group_id  uuid
);

-- one slug per locale (created only if missing; if a conflicting index exists,
-- inspection must catch it and apply must pause)
create unique index if not exists posts_slug_locale_key
  on public.posts (slug, locale);

create index if not exists posts_locale_idx on public.posts (locale);
create index if not exists posts_status_idx on public.posts (status);
create index if not exists posts_slug_idx on public.posts (slug);
create index if not exists posts_translation_group_id_idx on public.posts (translation_group_id);
create index if not exists posts_created_at_idx on public.posts (created_at);
create index if not exists posts_status_published_at_idx on public.posts (status, published_at desc);

create table if not exists public.post_sources (
  id            uuid primary key default gen_random_uuid(),
  post_id       uuid not null references public.posts(id) on delete cascade,
  source_url    text not null,
  source_title  text not null default '',
  source_type   text not null default 'article',
  created_at    timestamptz not null default now()
);
create index if not exists post_sources_post_id_idx on public.post_sources (post_id);

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- =========================================
-- 1) Extend posts (additive)
-- =========================================
-- 1a) editorial / SEO metadata + actor + AI + preview + soft delete
ALTER TABLE public.posts
  ADD COLUMN IF NOT EXISTS author_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS cover_alt text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS og_image_url text,
  ADD COLUMN IF NOT EXISTS scheduled_at timestamptz,
  -- 1b) UUID actor fields (Option A: reference Supabase Auth users; nullable + SET NULL)
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS published_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  -- AI assistance metadata (AI may only create drafts; never publishes)
  ADD COLUMN IF NOT EXISTS ai_assisted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS ai_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- preview tokens: store HASH only, never the raw token; short expiry
  ADD COLUMN IF NOT EXISTS preview_token_hash text,
  ADD COLUMN IF NOT EXISTS preview_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_autosaved_at timestamptz,
  -- soft delete (never hard-delete real content)
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

-- If a previous proposal created TEXT actor columns, switch to UUID only after
-- verifying the columns are empty/non-conflicting (inspection). Examples:
-- ALTER TABLE public.posts ALTER COLUMN created_by TYPE uuid USING NULLIF(created_by,'')::uuid;

-- 1c) scheduled status (data-safe: widen check after verifying no unknown values)
DO $$
DECLARE cname text;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.posts
    WHERE status NOT IN ('draft','scheduled','published','archived')
  ) THEN
    RAISE EXCEPTION 'Unknown posts.status values present; inspect data before widening constraint';
  END IF;

  SELECT conname INTO cname
  FROM pg_constraint
  WHERE conrelid = 'public.posts'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%status%'
  LIMIT 1;

  IF cname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.posts DROP CONSTRAINT %I', cname);
  END IF;
END$$;

ALTER TABLE public.posts
  ADD CONSTRAINT posts_status_check
  CHECK (status IN ('draft','scheduled','published','archived'));

-- =========================================
-- 2) Revisions (append-only snapshot). REVISIONS ARE KEPT ON SOFT DELETE.
--    No app hard-delete; FK ON DELETE RESTRICT protects history.
-- =========================================
CREATE TABLE IF NOT EXISTS public.post_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE RESTRICT,
  revision_no integer NOT NULL,
  snapshot jsonb NOT NULL,
  reason text NOT NULL DEFAULT 'edit',
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  UNIQUE (post_id, revision_no)
);

CREATE INDEX IF NOT EXISTS post_revisions_post_id_created_at_idx
  ON public.post_revisions (post_id, created_at DESC);

-- =========================================
-- 3) Audit log (append-only; survives soft delete; post FK SET NULL)
-- =========================================
CREATE TABLE IF NOT EXISTS public.post_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid REFERENCES public.posts(id) ON DELETE SET NULL,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,   -- UUID actor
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
CREATE INDEX IF NOT EXISTS post_audit_log_actor_id_created_at_idx
  ON public.post_audit_log (actor_id, created_at DESC);

-- =========================================
-- 4) Indexes for public/admin queries
-- =========================================
CREATE INDEX IF NOT EXISTS posts_status_locale_published_at_idx
  ON public.posts (status, locale, published_at DESC);
CREATE INDEX IF NOT EXISTS posts_category_idx ON public.posts (category);
CREATE INDEX IF NOT EXISTS posts_scheduled_at_idx
  ON public.posts (scheduled_at) WHERE scheduled_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS posts_deleted_at_idx ON public.posts (deleted_at) WHERE deleted_at IS NOT NULL;
-- preview token lookup (hash only)
CREATE INDEX IF NOT EXISTS posts_preview_token_hash_idx
  ON public.posts (preview_token_hash) WHERE preview_token_hash IS NOT NULL;

-- =========================================
-- 1e) RBAC — OPTION A (CHOSEN FOR REVIEW): Supabase Auth + admin_users
--     Roles: owner | editor | author | reviewer | viewer
--     (NOT created with rows here; populate owner manually after apply.)
-- =========================================
CREATE TABLE IF NOT EXISTS public.admin_users (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'viewer'
    CHECK (role IN ('owner','editor','author','reviewer','viewer')),
  display_name text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS admin_users_role_active_idx
  ON public.admin_users (role, active);

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admin_users
    WHERE user_id = auth.uid() AND active
  );
$$;

CREATE OR REPLACE FUNCTION public.admin_role()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT role FROM public.admin_users
  WHERE user_id = auth.uid() AND active
  LIMIT 1;
$$;

-- has_min role helper: owner>editor>author>reviewer>viewer for future hardening
CREATE OR REPLACE FUNCTION public.admin_has_role(required text[])
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admin_users
    WHERE user_id = auth.uid() AND active AND role = ANY(required)
  );
$$;

-- Option B (temporary bootstrap, commented): keep existing HMAC admin login but add
-- UUID actor identity fields and restrict publish/delete/restore server-side to
-- owner-only AFTER an identity model exists. NOT enabled here.
-- (no SQL; see lib/admin-auth.js — service key continues to bypass RLS.)

-- =========================================
-- 5) updated_at triggers
-- =========================================
DROP TRIGGER IF EXISTS set_updated_at ON public.posts;          -- baseline name
DROP TRIGGER IF EXISTS posts_set_updated_at ON public.posts;
CREATE TRIGGER posts_set_updated_at BEFORE UPDATE ON public.posts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS admin_users_set_updated_at ON public.admin_users;
CREATE TRIGGER admin_users_set_updated_at BEFORE UPDATE ON public.admin_users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =========================================
-- 6) RLS proposal (review carefully; applied LAST; app uses service key which BYPASSES RLS)
-- =========================================
ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;

-- posts: anon/public read ONLY published, not soft-deleted, not future-scheduled
DROP POLICY IF EXISTS "Public read published posts" ON public.posts;
DROP POLICY IF EXISTS posts_public_read_published ON public.posts;   -- baseline name
CREATE POLICY "Public read published posts" ON public.posts
  FOR SELECT TO anon
  USING (
    status = 'published'
    AND deleted_at IS NULL
    AND (scheduled_at IS NULL OR scheduled_at <= now())
  );

-- posts: admins read everything; roles gate writes. Drafts/scheduled not public.
DROP POLICY IF EXISTS "Admins read posts" ON public.posts;
CREATE POLICY "Admins read posts" ON public.posts
  FOR SELECT TO authenticated USING (public.is_admin());

DROP POLICY IF EXISTS "Authors+ write posts" ON public.posts;
CREATE POLICY "Authors+ write posts" ON public.posts
  FOR INSERT TO authenticated
  WITH CHECK (
    public.admin_has_role(ARRAY['owner','editor','author'])
    AND status = 'draft'
  );

-- Publish/unpublish + update reserved to owner/editor (app must also enforce server-side).
-- (Author drafts are created via INSERT; editing existing content requires owner/editor,
--  which also prevents an author from flipping status->published.)
DROP POLICY IF EXISTS "Authors+ update posts" ON public.posts;
DROP POLICY IF EXISTS "Owner editor publish" ON public.posts;
CREATE POLICY "Owner editor publish" ON public.posts
  FOR UPDATE TO authenticated
  USING (public.admin_has_role(ARRAY['owner','editor']))
  WITH CHECK (public.admin_has_role(ARRAY['owner','editor']));

-- no public hard delete; soft delete only. No DELETE policy for anon; restrict admins.
DROP POLICY IF EXISTS "Owner editor delete" ON public.posts;
CREATE POLICY "Owner editor delete" ON public.posts
  FOR DELETE TO authenticated USING (public.admin_has_role(ARRAY['owner','editor']));

-- post_sources: public read only sources of published non-deleted posts; editorial otherwise
DROP POLICY IF EXISTS "Public read sources of published" ON public.post_sources;
CREATE POLICY "Public read sources of published" ON public.post_sources
  FOR SELECT TO anon
  USING (EXISTS (
    SELECT 1 FROM public.posts p
    WHERE p.id = post_sources.post_id
      AND p.status = 'published' AND p.deleted_at IS NULL
      AND (p.scheduled_at IS NULL OR p.scheduled_at <= now())
  ));

DROP POLICY IF EXISTS "Admins manage sources" ON public.post_sources;
CREATE POLICY "Admins manage sources" ON public.post_sources
  FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- revisions + audit: NO anon access; admins read; only server/owner writes; append-only (no UPDATE/DELETE policy)
DROP POLICY IF EXISTS "Admins read revisions" ON public.post_revisions;
CREATE POLICY "Admins read revisions" ON public.post_revisions
  FOR SELECT TO authenticated USING (public.is_admin());

DROP POLICY IF EXISTS "Admins read audit" ON public.post_audit_log;
CREATE POLICY "Admins read audit" ON public.post_audit_log
  FOR SELECT TO authenticated USING (public.admin_has_role(ARRAY['owner','reviewer']));

-- admin_users: a user can see own row; only owner manages membership
DROP POLICY IF EXISTS "Self read admin_users" ON public.admin_users;
CREATE POLICY "Self read admin_users" ON public.admin_users
  FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Owner read admin_users" ON public.admin_users;
CREATE POLICY "Owner read admin_users" ON public.admin_users
  FOR SELECT TO authenticated USING (public.admin_has_role(ARRAY['owner']));

DROP POLICY IF EXISTS "Owner manage admin_users" ON public.admin_users;
CREATE POLICY "Owner manage admin_users" ON public.admin_users
  FOR ALL TO authenticated
  USING (public.admin_has_role(ARRAY['owner'])) WITH CHECK (public.admin_has_role(ARRAY['owner']));

COMMIT;

-- =========================================================================
-- READ-ONLY INSPECTION (run BEFORE any apply; no changes). Read-only role/snapshot.
-- =========================================================================
-- -- tables
-- SELECT to_regclass('public.posts') AS posts, to_regclass('public.post_sources') AS post_sources;
-- -- columns
-- SELECT table_name, column_name, data_type, is_nullable, column_default
-- FROM information_schema.columns
-- WHERE table_schema='public' AND table_name IN ('posts','post_sources')
-- ORDER BY table_name, ordinal_position;
-- -- constraints
-- SELECT conname, contype, pg_get_constraintdef(oid) AS def
-- FROM pg_constraint WHERE conrelid IN ('public.posts'::regclass,'public.post_sources'::regclass);
-- -- indexes
-- SELECT tablename, indexname, indexdef FROM pg_indexes
-- WHERE schemaname='public' AND tablename IN ('posts','post_sources') ORDER BY tablename, indexname;
-- -- RLS enabled + policies
-- SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('posts','post_sources');
-- SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
-- FROM pg_policies WHERE schemaname='public' AND tablename IN ('posts','post_sources');
-- -- triggers
-- SELECT event_object_table, trigger_name, event_manipulation, action_timing, action_statement
-- FROM information_schema.triggers WHERE trigger_schema='public' AND event_object_table IN ('posts','post_sources');
-- -- data presence + row counts
-- SELECT count(*) AS posts_total FROM public.posts;
-- SELECT count(*) AS post_sources_total FROM public.post_sources;
-- SELECT status, count(*) FROM public.posts GROUP BY status;
-- SELECT locale, count(*) FROM public.posts GROUP BY locale;
-- -- DUPLICATE slug per locale (must return 0 rows before adding/keeping unique index)
-- SELECT slug, locale, count(*) AS n FROM public.posts GROUP BY slug, locale HAVING count(*) > 1;
-- -- unknown status values (must return 0 rows before widening constraint)
-- SELECT DISTINCT status FROM public.posts WHERE status NOT IN ('draft','scheduled','published','archived');

-- =========================================================================
-- ROLLBACK PLAN + BACKUP
-- =========================================================================
-- BACKUP (before apply): Supabase Point-in-Time recovery + pg_dump:
--   pg_dump --schema-only public > before_blog_cms_schema.sql
--   pg_dump --data-only public.posts public.post_sources > before_blog_cms_data.sql
--   (also back up auth if touching admin_users; verify restore into a scratch project.)
--
-- ROLLBACK (additive; run as separate reviewed migration; never drop real data):
--   1) Disable new code paths / feature flag; app falls back to existing columns.
--   2) This migration runs in a transaction; any error auto-rolls-back. After commit,
--      to undo manually in a NEW transaction:
--        DROP TABLE IF EXISTS public.post_revisions;     -- only if it contains no real data
--        DROP TABLE IF EXISTS public.post_audit_log;     -- only if it contains no real data
--        DROP TABLE IF EXISTS public.admin_users;        -- only if unused; keep backup
--        ALTER TABLE public.posts DROP COLUMN IF EXISTS <added column>;  -- only if empty; keep backup
--        -- restore prior status constraint name if it was swapped (see inspection).
--        ALTER TABLE public.posts DROP CONSTRAINT IF EXISTS posts_status_check;
--        ALTER TABLE public.posts ADD CONSTRAINT <original_name>
--          CHECK (status IN ('draft','published','archived'));
--   3) Do NOT drop tables/columns with data unless separately approved AND backed up.
--   4) Disable RLS to recover access if policies misconfigured: ALTER TABLE ... DISABLE ROW LEVEL SECURITY;
--      then re-apply corrected policies.

-- =========================================================================
-- SMOKE TESTS (run in a transaction + ROLLBACK after apply; never on real data destructively)
-- See also docs/reference/smoke_tests_blog.sql.
-- =========================================================================
-- BEGIN;
--   -- public sees published only
--   SET LOCAL ROLE anon;
--   SELECT count(*) FROM public.posts WHERE status <> 'published' AND deleted_at IS NULL;  -- expect no rows via policy
--   RESET ROLE;
--   -- scheduled status accepted
--   INSERT INTO public.posts(title,slug,locale,status) VALUES ('t','smoke-sched','bg','scheduled');
--   -- duplicate slug per locale rejected
--   INSERT INTO public.posts(title,slug,locale) VALUES ('t','smoke-sched','bg');  -- expect unique violation
--   -- soft delete keeps revisions
--   UPDATE public.posts SET deleted_at=now() WHERE slug='smoke-sched';
--   SELECT count(*) FROM public.post_revisions WHERE post_id=(SELECT id FROM public.posts WHERE slug='smoke-sched');
--   -- preview token expiry indexed + only hash stored
--   SELECT preview_token_hash, preview_expires_at FROM public.posts WHERE slug='smoke-sched';
--   -- hard delete blocked while revisions exist
--   DELETE FROM public.posts WHERE slug='smoke-sched';  -- expect FK RESTRICT violation if revisions exist
--   -- audit append-only presence
--   SELECT count(*) FROM public.post_audit_log;
-- ROLLBACK;
