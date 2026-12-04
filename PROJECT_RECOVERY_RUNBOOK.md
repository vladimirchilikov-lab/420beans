# 420 Beans — Project Recovery Runbook

**Status:** DRAFT — not yet validated by tested restoration procedure. Do not claim backup protection until demonstrated.

## Scope
Covers: blog articles/posts, post_sources, post_revisions, post_audit_log, admin_users, products, orders, site content, migrations, deployment config.

## 1. Backup strategy (to be implemented/verified)
- **Database:** Supabase project backups/PITR depend on plan/tier — **NOT VERIFIED** for staging `vwterjebfmgunbjdxffb` or production. Obtain authoritative plan/backup capability evidence before claiming protection.
- **Application code:** GitHub repo + protected worktrees. MAIN and FEATURE currently have dirty/uncommitted work — **risk** until safely committed in authorized flow.
- **Content/media:** Identify storage locations (Supabase Storage/other) — **NOT VERIFIED**.
- **Config/env:** Environment variables managed in deployment platform; secrets must not be stored in repo. **NOT VERIFIED**.

## 2. Restoration procedure (DRAFT)
- **Precondition:** Authorized isolated test environment; no production/staging data deletion; verified project identity.
- **Article recovery:** Use `post_revisions` snapshots where available; restore as draft via app/API or controlled SQL with authorization. Never overwrite live articles during test without isolation.
- **Soft-delete recovery:** Set `deleted_at=null` through authorized admin flow/controlled operation after verification.
- **DB restore:** Follow Supabase backup/PITR procedure for the project tier — **requires verified capability and explicit authorization**.

## 3. Migration recovery
- Never drop/recreate tables to fix drift.
- Before migration: verify identity, schema, migration history, data, constraints/indexes/triggers/RLS, backward compat; prepare rollback.
- Current blocker: remote migration provenance unknown (`list_migrations()` empty, metadata-only MCP).

## 4. Article recovery
- App-level: `post_revisions` has snapshots; `revision_restore` action exists in code (sensitive, requires verified Supabase Auth+allowed role). Local tests pass; remote DB behavior NOT VERIFIED.
- Preserve revision history and relationships; no hard delete.

## 5. Incident response
- Identify affected project ref first; never touch production without authorization.
- Contain: disable affected endpoint/feature flag if possible via authorized means.
- Preserve evidence: logs, timestamps, request IDs, DB snapshots/backups.
- Recovery: restore from verified backup/revision in authorized environment.
- Postmortem: document root cause, fix, regression test.

## 6. Open items
- [ ] Verify Supabase backup/PITR/retention for staging and production (authorized).
- [ ] Test restoration with isolated test records in authorized test env.
- [ ] Document exact rollback SQL/procedure per migration.
- [ ] Verify storage/media backup.
- [ ] Execute prepared read-only Staging SQL introspection package (`docs/staging-readonly-sql-introspection-vwterjebfmgunbjdxffb.md`) with explicit authorization; capture evidence for `stripe_session_id` uniqueness, RLS/policies/grants, triggers/functions, migration history.

## 7. Frontend cart recovery (Sprint 10)
- Cart persisted in browser `localStorage` key `420beans_cart` (JSON array of `{id,qty,weight,price}`).
- On load, cart is normalized/validated; stale/invalid entries dropped; prices refreshed from catalog when available.
- Cart is cleared only after server-confirmed paid state on `success.html` (never on Stripe redirect alone).
- If cart corruption suspected: clear `420beans_cart` in browser devtools; no server/DB mutation required.

## 8. Checkout/webhook operational notes (Sprint 14B)
- Checkout uses attempt-based idempotency key (`checkoutAttemptId` in sessionStorage). Ambiguous network/5xx/timeout retries reuse same attempt; 4xx and successful session creation clear attempt. This reduces accidental duplicate Stripe sessions without blocking intentional repeat purchases of same cart.
- Webhook requires `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`; missing env returns 500 (safe for Stripe retry after config fix).
- DB-level `orders.stripe_session_id` uniqueness is **NOT VERIFIED** on Staging; webhook handles 23505 as idempotent but constraint evidence requires authorized read-only introspection.

## 9. Blog export/import (Sprint 15)
- Admin UI provides **Export JSON** (read-only): fetches posts across draft/scheduled/published/archived via existing `/api/posts` GET and downloads a JSON file with metadata and selected post fields.
- Admin UI provides **Import JSON validation** (no remote DB writes): parses file, validates structure, checks duplicate id and locale+slug against currently loaded posts, shows report. **Does not import into remote DB.** Actual import requires authorized DB write workflow.
- Export/import is a local recovery/transfer aid, not a DB backup replacement.


## Sprint 17 blog draft recovery (local)
- Admin editor autosaves drafts to localStorage key: `420beans.blog.draft.v1:{postId|new}:{locale}:{translation_group_id|nogroup}`.
- Max 5 snapshots per key. Each snapshot stores ts + fields (title/slug/excerpt/content/cover/tags/seo/translation_group_id/locale).
- On editor open, if a local snapshot differs from loaded content, banner offers Restore / Discard / Keep both (no silent overwrite).
- "History" button lists snapshots and restores selected one (editor only; no server save).
- Failed/ambiguous saves and close-confirm preserve local draft. Successful server save clears matching key.
- No remote DB import/write. Export JSON remains read-only.

## Sprint 18 admin parse fix
- Symptom: admin page loads but script fails with browser SyntaxError "Invalid or unexpected token" (line ~1884), so openPostModal/savePost/autosave undefined.
- Cause: literal line breaks inside JS single-quoted strings in import-validation notice block.
- Fix: escaped newlines (\n). Verify with Playwright console capture + check:encoding.
