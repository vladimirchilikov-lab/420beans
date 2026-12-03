-- 420 Beans — Sprint 9: read-only smoke checks for the blog schema.
-- Run MANUALLY after applying 20261201000000_create_blog_posts.sql on a
-- STAGING / TEST database. NOT executed against production in this sprint.
-- These are SELECT/INSERT-into-a-test-transaction examples; wrap mutations in
-- BEGIN; ... ROLLBACK; when testing on a live-but-disposable database.

-- 1) Schema sanity
select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name in ('posts', 'post_sources')
order by table_name, ordinal_position;

-- 2) Constraints / indexes
select conrelid::regclass as table, conname, contype, pg_get_constraintdef(oid)
from pg_constraint where connamespace = 'public'::regnamespace
and conrelid::regclass::text in ('posts', 'post_sources');

select tablename, indexname, indexdef from pg_indexes
where schemaname = 'public' and tablename in ('posts', 'post_sources');

-- 3) RLS policies
select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies where schemaname = 'public' and tablename in ('posts', 'post_sources');

select relname, relrowsecurity from pg_class
where relnamespace = 'public'::regnamespace and relname in ('posts', 'post_sources');

-- 4) Functional checks (wrap in a transaction; ROLLBACK at the end on a test DB)
-- BEGIN;

-- create draft (bg)
insert into public.posts (title, slug, locale, status, content)
values ('Тест', 'test-bg', 'bg', 'draft', 'съдържание');

-- create english translation in same group (standalone first, then link)
insert into public.posts (title, slug, locale, status, content)
values ('Test', 'test-en', 'en', 'draft', 'content');

-- publish bg + link translation group (use the two ids returned above)
-- update public.posts set status='published', published_at=now(),
--   translation_group_id = (select id from public.posts where slug='test-en' and locale='en')
-- where slug='test-bg' and locale='bg';

-- duplicate slug+locale must FAIL (expect unique violation):
-- insert into public.posts (title, slug, locale, status) values ('dup','test-bg','bg','draft');

-- invalid locale must FAIL: insert ... locale='xx'
-- invalid status must FAIL: insert ... status='published-foo'

-- source attached to a post; deleted automatically when post is deleted
-- insert into public.post_sources (post_id, source_url, source_title, source_type)
-- select id, 'https://example.com', 'Example', 'article' from public.posts where slug='test-bg' limit 1;

-- updated_at trigger:
-- update public.posts set title='Тест 2' where slug='test-bg' and locale='bg';
-- select slug, updated_at from public.posts where slug='test-bg';

-- public (anon) visibility — run as anon role:
-- set local role anon;
-- select count(*) from public.posts;                 -- only published rows
-- select count(*) from public.post_sources;          -- expect 0
-- insert into public.posts(...);                     -- expect RLS violation
-- reset role;

-- ROLLBACK;

-- 5) NOTE: production schema is UNKNOWN here; do not run against production
--    without first inspecting existing `posts` / `post_sources`.
