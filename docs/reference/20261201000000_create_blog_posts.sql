-- 420 Beans — Sprint 9: Blog database for api/posts.js
-- Creates `posts` and `post_sources`. Does NOT touch `products`, `site_content`,
-- Stripe, or any existing data. Safe to re-run (IF NOT EXISTS / OR REPLACE /
-- DROP ... IF EXISTS). NOT EXECUTED against production in this sprint.
--
-- Verify production does not already have `posts` / `post_sources` with a
-- conflicting shape before applying. See "Risks" in the accompanying report.

-- =====================================================================
-- posts
-- =====================================================================
create table if not exists public.posts (
  id                    uuid primary key default gen_random_uuid(),
  title                 text not null,
  slug                  text not null,
  locale                text not null default 'bg'
                        check (locale in ('bg', 'en')),
  excerpt               text not null default '',
  content               text not null default '',
  status                text not null default 'draft'
                        check (status in ('draft', 'published', 'archived')),
  cover_image_url       text,
  seo_title             text not null default '',
  seo_description       text not null default '',
  tags                  text[] not null default '{}',
  published_at          timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  -- Links a bg/en pair (or a standalone post, which has NULL here).
  translation_group_id  uuid
);

-- One slug per locale. A post may exist in only one locale.
create unique index if not exists posts_slug_locale_key
  on public.posts (slug, locale);

-- Public listing: published, newest first.
create index if not exists posts_status_published_at_idx
  on public.posts (status, published_at desc);

-- Filters used by api/posts.js.
create index if not exists posts_locale_idx on public.posts (locale);
create index if not exists posts_status_idx on public.posts (status);
create index if not exists posts_slug_idx on public.posts (slug);
create index if not exists posts_translation_group_id_idx
  on public.posts (translation_group_id);
create index if not exists posts_created_at_idx on public.posts (created_at);

-- =====================================================================
-- post_sources  (editorial sources / notes; NOT publicly readable)
-- =====================================================================
create table if not exists public.post_sources (
  id            uuid primary key default gen_random_uuid(),
  post_id       uuid not null references public.posts(id) on delete cascade,
  source_url    text not null,
  source_title  text not null default '',
  source_type   text not null default 'article',
  created_at    timestamptz not null default now()
);

create index if not exists post_sources_post_id_idx
  on public.post_sources (post_id);

-- =====================================================================
-- updated_at trigger (reuse existing public.set_updated_at() if present)
-- =====================================================================
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists set_updated_at on public.posts;
create trigger set_updated_at
  before update on public.posts
  for each row execute function public.set_updated_at();

-- =====================================================================
-- RLS
--   - anonymous role: read ONLY published posts; no writes; no post_sources
--   - service_role (server-side api/posts.js with SUPABASE_SERVICE_KEY):
--     bypasses RLS automatically; no extra policy required for it
--   - no SUPABASE service key is ever placed in frontend code
-- =====================================================================
alter table public.posts enable row level security;
alter table public.post_sources enable row level security;

-- public read of published posts only
drop policy if exists posts_public_read_published on public.posts;
create policy posts_public_read_published
  on public.posts
  for select
  to anon
  using (status = 'published');

-- No anon insert/update/delete policies on posts  ->  anonymous cannot write.

-- post_sources: no policy for anon  ->  anonymous cannot read.
-- (service_role bypasses RLS for admin operations via api/posts.js.)

-- =====================================================================
-- NOTES / COMPATIBILITY WITH api/posts.js (see report)
--   * translation_group_id has no DB foreign key on purpose: api/posts.js
--     validates it app-side against an existing row, and does not require it
--     to equal posts.id. A standalone post keeps NULL. The app check prevents
--     linking non-existent translation groups.
--   * PUT publishing a draft (status->'published') does NOT currently set
--     published_at in api/posts.js. If you want DB-level guarantee, add a
--     trigger; not added here to avoid changing API behaviour.
--   * slug is sanitized app-side; uniqueness enforced here on (slug, locale).
-- =====================================================================
