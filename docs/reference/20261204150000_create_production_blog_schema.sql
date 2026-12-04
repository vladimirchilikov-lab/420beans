-- 420 Beans production blog schema
-- Additive only: creates missing CMS tables, indexes, helper functions and RLS.
-- Does not modify products, orders, site_content, Stripe, or existing rows.

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  slug text not null,
  locale text not null default 'bg' check (locale in ('bg','en')),
  excerpt text not null default '',
  content text not null default '',
  status text not null default 'draft' check (status in ('draft','scheduled','published','archived')),
  cover_image_url text,
  seo_title text not null default '',
  seo_description text not null default '',
  tags text[] not null default '{}',
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  translation_group_id uuid,
  author_name text not null default '',
  category text not null default '',
  cover_alt text not null default '',
  og_image_url text,
  scheduled_at timestamptz,
  created_by uuid references auth.users(id),
  updated_by uuid references auth.users(id),
  published_by uuid references auth.users(id),
  ai_assisted boolean not null default false,
  ai_metadata jsonb not null default '{}',
  preview_token_hash text,
  preview_expires_at timestamptz,
  last_autosaved_at timestamptz,
  deleted_at timestamptz
);

create unique index if not exists posts_slug_locale_key on public.posts (slug, locale);
create index if not exists posts_status_published_at_idx on public.posts (status, published_at desc);
create index if not exists posts_locale_idx on public.posts (locale);
create index if not exists posts_status_idx on public.posts (status);
create index if not exists posts_slug_idx on public.posts (slug);
create index if not exists posts_translation_group_id_idx on public.posts (translation_group_id);
create index if not exists posts_created_at_idx on public.posts (created_at);

create table if not exists public.post_sources (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  source_url text not null,
  source_title text not null default '',
  source_type text not null default 'article',
  created_at timestamptz not null default now()
);
create index if not exists post_sources_post_id_idx on public.post_sources (post_id);

create table if not exists public.post_revisions (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  revision_no integer not null,
  snapshot jsonb not null,
  reason text not null default 'edit',
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);
create unique index if not exists post_revisions_post_revision_key on public.post_revisions (post_id, revision_no);
create index if not exists post_revisions_post_id_idx on public.post_revisions (post_id, created_at desc);

create table if not exists public.post_audit_log (
  id uuid primary key default gen_random_uuid(),
  post_id uuid references public.posts(id) on delete set null,
  actor_id uuid references auth.users(id),
  actor_role text,
  action text not null,
  from_status text,
  to_status text,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists post_audit_log_post_id_idx on public.post_audit_log (post_id, created_at desc);

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'viewer' check (role in ('owner','editor','author','reviewer','viewer')),
  display_name text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = public
as $$ begin new.updated_at = now(); return new; end $$;

drop trigger if exists posts_set_updated_at on public.posts;
create trigger posts_set_updated_at before update on public.posts
for each row execute function public.set_updated_at();
drop trigger if exists admin_users_set_updated_at on public.admin_users;
create trigger admin_users_set_updated_at before update on public.admin_users
for each row execute function public.set_updated_at();

create or replace function public.admin_has_role(required_roles text[])
returns boolean language sql stable security definer set search_path = public
as $$
  select auth.uid() is not null and exists (
    select 1 from public.admin_users au
    where au.user_id = auth.uid() and au.active and au.role = any(required_roles)
  )
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public
as $$ select public.admin_has_role(array['owner','editor','author','reviewer','viewer']::text[]) $$;

revoke all on function public.admin_has_role(text[]) from public;
revoke all on function public.is_admin() from public;
grant execute on function public.admin_has_role(text[]) to authenticated, service_role;
grant execute on function public.is_admin() to authenticated, service_role;

alter table public.posts enable row level security;
alter table public.post_sources enable row level security;
alter table public.post_revisions enable row level security;
alter table public.post_audit_log enable row level security;
alter table public.admin_users enable row level security;

drop policy if exists posts_public_read_published on public.posts;
create policy posts_public_read_published on public.posts for select to anon
using (status = 'published' and deleted_at is null and (scheduled_at is null or scheduled_at <= now()));
drop policy if exists admins_read_posts on public.posts;
create policy admins_read_posts on public.posts for select to authenticated using (public.is_admin());
drop policy if exists authors_insert_draft_posts on public.posts;
create policy authors_insert_draft_posts on public.posts for insert to authenticated
with check (public.admin_has_role(array['owner','editor','author']) and status = 'draft');
drop policy if exists editors_update_posts on public.posts;
create policy editors_update_posts on public.posts for update to authenticated
using (public.admin_has_role(array['owner','editor'])) with check (public.admin_has_role(array['owner','editor']));
drop policy if exists editors_delete_posts on public.posts;
create policy editors_delete_posts on public.posts for delete to authenticated
using (public.admin_has_role(array['owner','editor']));

drop policy if exists public_read_sources_published on public.post_sources;
create policy public_read_sources_published on public.post_sources for select to anon
using (exists (select 1 from public.posts p where p.id = post_id and p.status = 'published' and p.deleted_at is null and (p.scheduled_at is null or p.scheduled_at <= now())));
drop policy if exists admins_manage_sources on public.post_sources;
create policy admins_manage_sources on public.post_sources for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists admins_read_revisions on public.post_revisions;
create policy admins_read_revisions on public.post_revisions for select to authenticated using (public.is_admin());
drop policy if exists admins_read_audit on public.post_audit_log;
create policy admins_read_audit on public.post_audit_log for select to authenticated using (public.admin_has_role(array['owner','reviewer']));
drop policy if exists owners_manage_admin_users on public.admin_users;
create policy owners_manage_admin_users on public.admin_users for all to authenticated using (public.admin_has_role(array['owner'])) with check (public.admin_has_role(array['owner']));
drop policy if exists self_read_admin_users on public.admin_users;
create policy self_read_admin_users on public.admin_users for select to authenticated using (user_id = auth.uid());
