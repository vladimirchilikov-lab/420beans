# 420 Beans — Project Handoff

**Updated:** 2026-12-04 (Sprint 19 Demo V1)  
**Implementation workspace:** `C:\420beans-impl` — branch `impl/autonomous-completion`, HEAD `9b58ba32e6bc76730fa3097d57539011833efa5f` (unchanged).

## Latest Codex verification loop — 2026-12-04
- Removed UTF-8 BOM markers from `lib/cart-utils.js` and `test/cart-utils.spec.js`.
- `npm test`: **162/162 passed**.
- `check:encoding`: **PASS**.
- `check:publish`: **PASS**.
- Playwright E2E: **32/32 passed** (local/mock, including responsive 360–1440 px, Demo V1, storefront, blog autosave/recovery).
- No commit, push, deploy, remote Supabase writes, migrations, production changes, or live Stripe activity.

## Authorized staging read-only verification — 2026-12-04
- Supabase project `vwterjebfmgunbjdxffb` is `ACTIVE_HEALTHY`.
- Public schema contains CMS tables (`posts`, `post_sources`, `post_revisions`, `post_audit_log`, `admin_users`) with RLS enabled.
- `post_sources.notes` is absent.
- `products`, `orders`, and `order_items` are absent from staging; therefore ecommerce/Stripe persistence cannot be verified against this staging project.
- No SQL writes, migrations, RLS changes, grants, or data mutations were performed.

## Vercel preview verification — 2026-12-04
- Vercel project `420beans` linked successfully; deployment protection remains enabled.
- Preview deployment `dpl_FTwL7Erqrw8j1D9rDE4NC4XQ99pf` reached `READY` at `https://420beans-l83aypyyy-vladimirchilikov-3300s-projects.vercel.app`.
- Blog HTML served successfully; `/api/products` returned 3 products from the production-linked Supabase project `qgqgxlzrvltzmtpnldfx`.
- `/api/checkout` rejected an empty cart with `Invalid items` before Stripe session creation.
- Stripe Test Mode E2E remains blocked because Vercel prevents reading the hidden key value; the mode cannot be proven from environment metadata alone. No Checkout Session was created.

## Stripe Test Mode verification — 2026-12-04
- Preview was redeployed after setting Preview `STRIPE_SECRET_KEY` to a test key.
- Valid checkout request returned a Stripe Checkout URL with a `cs_test_...` session ID.
- No payment was completed and no live Stripe request was made.
- Production remains intentionally unpromoted because its configured key is `sk_live_...`; production promotion requires explicit live-payment authorization.

## Production blog schema — 2026-12-04
- Applied additive migration `docs/reference/20261204150000_create_production_blog_schema.sql` to production project `qgqgxlzrvltzmtpnldfx`.
- Created the blog/CMS tables, indexes, helper functions and RLS policies required by the current API.
- Verified production `/api/posts` now returns `posts: []` with HTTP success and `/blog.html` loads without the previous `PGRST205` error.
- No posts or admin users were seeded; content and user identity must be supplied through the authorized admin workflow.
- Supabase advisory: existing `public.products` and `public.orders` have RLS disabled. This remains unresolved and was not auto-remediated.

## Protected workspaces (DO NOT TOUCH)
- MAIN: `C:\420beans-integration`, `main`, `8443f1fce4df0c2f98f2c994360c342cfa7d5ec8`, **44 dirty / 0 staged**.
- FEATURE: `C:\420beans-blog-cms-worktree`, `feature/blog-cms-ai-workflow`, `9b58ba32e6bc76730fa3097d57539011833efa5f`, **3 modified / 0 staged** (`api/posts.js, lib/blog-workflow.js, test/blog-api.spec.js`).

## Current state
- Reports: Sprint 07-14B in `C:\Users\wlado chilikov\AppData\Local\Temp\opencode\` (`OPENCODE_SPRINT14B_REPORT.md`).
- Staging DB read-only SQL introspection **NOT AUTHORIZED/AVAILABLE**; prepared package: `docs/staging-readonly-sql-introspection-vwterjebfmgunbjdxffb.md` (NOT EXECUTED). DB policies/ACLs/functions/migrations/`stripe_session_id` uniqueness NOT VERIFIED.
- Full local baseline green: `npm test` EXIT 0 (Vitest 10 files/162 passed, Node 4/4 passed, total 166), `check:encoding` PASS, `check:publish` PASS. Playwright (Edge channel, mocked/local): **17 passed / 0 failed** full suite incl. Demo V1 (4) + previous 13. Responsive smoke separate: 15/15 PASS. Still NOT real Stripe/remote DB/production verified.
- Storefront: `retryLoadProducts()`/`loadDataInFlight` guard and error+Retry UI implemented in `script.js`; `renderProducts`/loadData fallback failures show retry instead of stuck loading. Cart persistence/normalization/qty caps in `script.js` + `lib/cart-utils.js`. Checkout has in-flight guard + attempt-based idempotency key (`checkoutAttemptId`, sessionStorage; reused on ambiguous retry, cleared on success/4xx) and missing-session-url 500 guard in `api/checkout.js`. Webhook has signature verification, lookup+23505 idempotency, 500 on persistence failure, expired/async ack; Supabase env guard added. `api/order-status.js` returns minimal server-confirmed status; `success.html` polls and clears cart only on confirmed paid states.
- Blog/CMS: category/tag filters, inline sources editor, save/reconciliation guards retained. No blog expansion this sprint.
- **NOT VERIFIED:** browser E2E/fault-injection matrix, responsive QA, Stripe test-mode E2E, real webhook retry delivery, DB-level uniqueness/RLS/constraints/migrations.

## Completed this session (Sprint 19 - Demo V1)
- **Runnable local Demo V1:** Added `scripts/demo-server.mjs` (explicit LOCAL DEMO MODE, no Stripe, no remote DB writes) + `npm run demo`. Serves static site and mock APIs (/api/products from products.json, /api/checkout demo redirect, /api/order-status paid for cs_demo_*, /api/posts demo fixtures, admin/sources demo no-write). Admin demo banner via `?demo=1`.
- **Demo guide:** `docs/DEMO_V1_START_HERE.md` (commands, URLs, real vs mocked, limitations).
- **Demo E2E:** `e2e/demo-v1.spec.cjs` (4/4 PASS) — home->catalog->product->cart->checkout demo success, BG/EN switch, cart reload persistence, blog listing/article, admin no-parse-errors + autosave/recovery.
- **Responsive smoke:** `e2e/responsive-smoke.spec.cjs` (15/15 PASS) — 360/390/768/1024/1440, home/catalog + product detail + blog listing, no horizontal overflow + key controls visible.
- **Regression:** `npm test` EXIT 0 (166 pass), `check:encoding` PASS, `check:publish` PASS, Playwright full suite 17/17 PASS.

## Remaining work (high level)
- Browser E2E/fault-injection matrix (timeout/invalid JSON/empty/missing fields/500/slow, corrupt localStorage UI, stale response ordering) — no browser harness installed.
- Stripe test-mode E2E (authorized env only): session creation, redirect, success/cancel, webhook delivery/retry.
- Staging DB read-only introspection execution (authorized): `stripe_session_id` uniqueness, constraints/indexes/FKs/triggers/functions/RLS/policies/grants/migrations, `post_sources.notes`.
- Fallback catalog freshness/ownership confirmation (hardcoded fallback may be stale).
- Responsive/mobile QA (360/390/430/desktop) and storefront UX polish.
- `post_sources.notes` migration — BLOCKED pending authorization.

## Exact next action
Run/observe Demo V1 manually with `npm run demo` and tighten any visible UX issues found. Extend responsive checks to cart drawer/checkout/admin mobile. Expand storefront failure matrix and real admin E2E gaps (history, existing-post-by-id serverUpdatedAt, two-tab conflict). Only with explicit authorization: Stripe test-mode E2E and Staging read-only SQL introspection. Keep MAIN/FEATURE untouched; no commit/push/deploy/DB writes/live Stripe.
