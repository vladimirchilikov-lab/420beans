# Staging Read-Only SQL Introspection Package

**Target:** `420beans-staging` (Supabase project ref `vwterjebfmgunbjdxffb`)  
**Status:** **EXECUTED READ-ONLY — 2026-12-04**  
**Scope:** Read-only introspection only. No writes, no migrations, no RLS/ACL/grants changes, no schema changes, no data mutations.

## Preconditions
- Explicit user authorization to run read-only SQL against Staging.
- Confirm project identity/ref before execution.
- Use read-only role/connection where possible.
- Capture outputs as evidence artifacts; redact secrets/PII.

## 1. Project / schema / extensions
```sql
select current_database(), current_user, current_schema, version();
select schema_name from information_schema.schemata order by 1;
select extname, extversion from pg_extension order by 1;
```

## 2. Migration/history evidence
```sql
-- Supabase migration history (if present)
select * from supabase_migrations.schema_migrations order by version;
-- Fallback: look for common migration tables
select table_schema, table_name from information_schema.tables
where table_name ilike '%migration%' order by 1,2;
```

## 3. Orders / payment / session tables
```sql
select table_schema, table_name
from information_schema.tables
where table_schema not in ('pg_catalog','information_schema')
  and table_name ilike '%order%'
order by 1,2;

select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema='public' and table_name='orders'
order by ordinal_position;

select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema='public' and table_name='order_items'
order by ordinal_position;
```

## 4. Stripe/session ID uniqueness and integrity
```sql
-- Constraints/indexes on orders
select conname, contype, pg_get_constraintdef(c.oid) as def
from pg_constraint c
join pg_class t on t.oid=c.conrelid
join pg_namespace n on n.oid=t.relnamespace
where n.nspname='public' and t.relname='orders'
order by conname;

select indexname, indexdef
from pg_indexes
where schemaname='public' and tablename='orders'
order by indexname;

-- Duplicate stripe_session_id check (read-only)
select stripe_session_id, count(*) as cnt
from public.orders
where stripe_session_id is not null
group by stripe_session_id
having count(*) > 1
order by cnt desc limit 50;
```

## 5. Foreign keys / referential integrity
```sql
select
  tc.table_name, kcu.column_name,
  ccu.table_name as foreign_table, ccu.column_name as foreign_column,
  tc.constraint_name
from information_schema.table_constraints tc
join information_schema.key_column_usage kcu
  on tc.constraint_name=kcu.constraint_name and tc.table_schema=kcu.table_schema
join information_schema.constraint_column_usage ccu
  on ccu.constraint_name=tc.constraint_name and ccu.table_schema=tc.table_schema
where tc.constraint_type='FOREIGN KEY' and tc.table_schema='public'
order by tc.table_name, tc.constraint_name;
```

## 6. Triggers / functions
```sql
select event_object_table, trigger_name, action_timing, event_manipulation, action_statement
from information_schema.triggers
where trigger_schema='public'
order by event_object_table, trigger_name;

select n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) args,
       l.lanname, pg_get_functiondef(p.oid) as def
from pg_proc p
join pg_namespace n on n.oid=p.pronamespace
join pg_language l on l.oid=p.prolang
where n.nspname='public'
order by p.proname;
```

## 7. RLS / policies / grants
```sql
select schemaname, tablename, rowsecurity
from pg_tables where schemaname='public'
order by tablename;

select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies where schemaname='public'
order by tablename, policyname;

select grantee, table_name, privilege_type
from information_schema.role_table_grants
where table_schema='public'
order by table_name, grantee, privilege_type;
```

## 8. Post sources / CMS tables (relevant blockers)
```sql
select column_name, data_type, is_nullable
from information_schema.columns
where table_schema='public' and table_name='post_sources'
order by ordinal_position;

select conname, contype, pg_get_constraintdef(c.oid)
from pg_constraint c join pg_class t on t.oid=c.conrelid join pg_namespace n on n.oid=t.relnamespace
where n.nspname='public' and t.relname='post_sources';
```

## Expected evidence to capture
- Whether `orders.stripe_session_id` has UNIQUE constraint/index.
- Whether webhook idempotency is backed by DB uniqueness (23505 path).
- Whether `post_sources.notes` exists.
- RLS enabled/policies/grants for orders, posts, post_sources, products.
- Migration history presence/drift.

## Safety
- **NO INSERT/UPDATE/DELETE/ALTER/DROP/TRUNCATE/GRANT/REVOKE.**
- If any query requires elevated privileges, record as BLOCKED.

## Captured result
- Project `vwterjebfmgunbjdxffb` was `ACTIVE_HEALTHY`.
- Public CMS tables were present with RLS enabled: `posts`, `post_sources`, `post_revisions`, `post_audit_log`, `admin_users`.
- `post_sources.notes` was absent.
- `products`, `orders`, and `order_items` were absent from staging, so ecommerce persistence and Stripe webhook idempotency could not be verified there.
- No writes, migrations, policy changes, grants, or data mutations were performed.
