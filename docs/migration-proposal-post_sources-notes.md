# Migration Proposal: `post_sources.notes` (NOT APPLIED)

**Status:** PROPOSAL ONLY — no DB writes/migrations applied.  
**Date:** 2026-12-04  
**Scope:** add optional editorial notes to `post_sources`.

## Problem
Editors need to store internal context about a source (why selected, credibility note, follow-up). Current `post_sources` has no `notes` field. Admin UI cannot safely persist notes without schema support.

## Existing schema (assumed, NOT VERIFIED remotely)
`post_sources`: `id uuid pk`, `post_id uuid fk -> posts.id`, `source_url text`, `source_title text`, `source_type text`, `created_at timestamptz` (verify actual columns/constraints in Staging).

## Proposed change
```sql
ALTER TABLE public.post_sources
  ADD COLUMN IF NOT EXISTS notes text;

ALTER TABLE public.post_sources
  ADD CONSTRAINT post_sources_notes_length_chk
  CHECK (notes IS NULL OR char_length(notes) <= 2000);
```

## Compatibility
- Additive, nullable column; existing rows preserved.
- Existing API/UI behavior unchanged if field omitted.
- Future API can accept/return `notes` only for admin-authenticated requests.

## Backfill
None required; default NULL.

## Data preservation / rollback
- No data rewrite. Rollback: drop constraint then drop column (only after confirming no dependency).
```sql
ALTER TABLE public.post_sources DROP CONSTRAINT IF EXISTS post_sources_notes_length_chk;
ALTER TABLE public.post_sources DROP COLUMN IF EXISTS notes;
```

## RLS/ACL implications
- `post_sources` must remain admin-only for write and private editorial fields. Public endpoints must never expose `notes`.
- If RLS policies select explicit columns, no change; if using `select *` in public views/endpoints, ensure `notes` excluded.

## Verification queries (read-only, run only with authorization)
```sql
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema='public' AND table_name='post_sources'
ORDER BY ordinal_position;

SELECT conname, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid='public.post_sources'::regclass;
```

## Application follow-up (after migration applied)
1. Update `api/sources.js` sanitize/validate/serialize `notes` (max 2000, admin-only).
2. Update admin Sources UI to edit/display notes.
3. Add API tests for notes validation and public non-exposure.
4. Verify no public endpoint selects `notes`.
