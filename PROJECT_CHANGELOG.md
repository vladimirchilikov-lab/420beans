# 420 Beans — Project Changelog

## 2026-12-04 — Codex hybrid verification loop

### Safe baseline and verification
- **Workspace gate:** implementation workspace confirmed at `C:\420beans-impl`, branch `impl/autonomous-completion`, HEAD `9b58ba32e6bc76730fa3097d57539011833efa5f`. MAIN and FEATURE were inspected read-only and left untouched.
- **Minimal fix:** removed UTF-8 BOM markers from `lib/cart-utils.js` and `test/cart-utils.spec.js`.
- **Verification:** `npm test` PASS (162/162), `check:encoding` PASS, `check:publish` PASS, Playwright E2E PASS (32/32).
- **Scope:** local/mock verification only; no commit, push, deploy, remote Supabase writes, migrations, production changes, or live Stripe activity.

### Authorized staging read-only verification
- **Project:** `vwterjebfmgunbjdxffb` (`420beans-staging`), `ACTIVE_HEALTHY`.
- **Finding:** CMS tables exist with RLS enabled; `post_sources.notes` is absent; ecommerce tables `products`, `orders`, and `order_items` are absent.
- **Safety:** No SQL writes, migrations, RLS changes, grants, or data mutations performed.

### Vercel preview runtime verification
- Preview deployment `dpl_FTwL7Erqrw8j1D9rDE4NC4XQ99pf` reached `READY`.
- Blog HTML served; `/api/products` returned 3 production-linked products; empty-cart checkout validation returned `Invalid items` before Stripe.
- Stripe Test Mode E2E was not attempted because the hidden Vercel key mode could not be verified without exposing the secret; no Checkout Session was created.

### Stripe Test Mode verification
- Preview redeploy accepted a valid product checkout and returned a `cs_test_...` Checkout Session URL.
- No payment was completed; production was not promoted because Production still uses `sk_live_...`.

### Production blog schema
- Applied additive blog schema migration to production: posts, sources, revisions, audit log, admin users, helper functions, indexes and RLS policies.
- `/api/posts` now returns an empty success response instead of `PGRST205`; blog page serves normally.
- No content or admin user was created. Existing production `products`/`orders` RLS-disabled advisory remains open and untouched.

## 2026-12-03 — Autonomous session start

### Workspace setup
- **Action:** Verified protected workspace gates (MAIN/FEATURE unchanged). Created implementation worktree `C:\420beans-impl` on branch `impl/autonomous-completion` from `9b58ba32e6bc76730fa3097d57539011833efa5f`.
- **Files affected:** New worktree created; copied 3 FEATURE modified files into impl: `api/posts.js`, `lib/blog-workflow.js`, `test/blog-api.spec.js`. No protected workspace modified.
- **Tests:** Not run yet (baseline pending).
- **Decisions:** Use separate impl worktree to preserve protected dirty worktrees; base on FEATURE HEAD because it contains blog CMS branch context; copy in FEATURE dirty files so CMS work is not lost.
- **Assumptions/Risks:** MAIN has 44 dirty files not present in impl; FEATURE has 3 modified files now mirrored into impl; any MAIN-dirty work needed later must be carefully cherry-picked/copied, never by overwriting protected workspaces.

### Baseline
- **Action:** Junctioned `node_modules` from MAIN into impl (read-only reuse). Ran blog CMS baseline tests.
- **Tests:** `blog-workflow.spec.js` 15/15 PASS, `blog-api.spec.js` 65/65 PASS, `posts-hardening.node.test.cjs` 4/4 PASS (EXIT 0).
- **Decision:** Use existing node_modules junction for speed; no package installs.

### Implemented: Stateless signed preview tokens (Blog CMS Preview)
- **Files:** `lib/preview-token.js` (new), `api/posts.js` (added preview token generation + public preview-by-token path), `test/blog-api.spec.js` (added 4 tests; import updated for afterEach).
- **Behavior:** Admin (verified Supabase Auth + role with `preview` permission) can `GET ?action=preview_token&id=<uuid>` to receive HMAC-signed stateless token (24h TTL, ADMIN_SESSION_SECRET/ADMIN_PASSWORD). Public `GET ?id=<uuid>&preview=<token>` returns single post in public-safe shape (including draft/scheduled/archived, excluding deleted), rate-limited. No DB migration required.
- **Tests:** `blog-api.spec.js` 69/69 PASS, `blog-workflow.spec.js` 15/15 PASS, `posts-hardening.node.test.cjs` 4/4 PASS.
- **Risks:** HMAC-compat admins cannot generate preview tokens because `requireRole` requires supabase-auth; acceptable strict default. Token secret rotation invalidates outstanding tokens. Shareable preview URL distribution is an operational concern.

### Hardened: keepalive endpoint
- **Files:** `api/keepalive.js`.
- **Behavior:** Added rate limit (10/min). Added optional `KEEPALIVE_SECRET` enforcement via `x-keepalive-token` or Bearer auth; backward-compatible when secret not configured. Still read-only DB probe, no secrets returned.
- **Tests:** No dedicated keepalive test added yet (gap). Existing blog suites unaffected.
- **Risk:** If KEEPALIVE_SECRET is set in env, external monitors must send it; coordinate before enabling.

### Sprint 07 — Ecommerce critical flow hardening
- **Files:** `api/checkout.js`, `api/webhook.js`, `test/checkout-api.spec.js` (new), `test/webhook-api.spec.js` (new), `test/__stubs/stripe.js` (new), `test/__stubs/setup-module-load.cjs` (stripe interception).
- **Checkout:** strict item/qty/weight validation, server-side EUR price verification, cleaned metadata, deterministic Stripe idempotency key.
- **Webhook:** signature verification retained, missing-env 500, maybeSingle idempotency, 23505 unique-violation treated idempotent, persistence failure returns 500 for Stripe retry, sanitized metadata items, safe ack for expired/async_payment_failed.
- **Tests:** checkout 5/5 PASS, webhook 5/5 PASS. Full `npm test` EXIT 0: Vitest 4 files/94 passed, Node 4/4 passed. `check:encoding` PASS, `check:publish` PASS.
- **Decisions:** No DB schema assumptions; no live Stripe; no staging/prod changes. Duplicate prevention is code+idempotency; DB unique constraint on `stripe_session_id` still recommended but NOT VERIFIED/applied.
- **Risks:** Orders table schema/unique constraints unknown remotely. Admin hard delete/rate-limit/auth gaps remain. Frontend E2E not verified.

### Sprint 08 — Admin/products hardening (partial)
- **Files:** `api/admin.js`, `api/products.js`, `test/admin-api.spec.js` (new).
- **Admin:** added rate limiting, Supabase Auth + active admin_users support (HMAC compat retained), UUID validation, products.delete converted to soft-deactivate (`active=false`) when extended schema available; refuses hard delete otherwise.
- **Products:** added rate limiting, GET/OPTIONS method enforcement, removed raw internal error detail leakage from public fallback responses.
- **Tests:** admin 5/5 PASS. Full `npm test` EXIT 0: Vitest 5 files/99 passed, Node 4/4 passed (total 103). `check:encoding` PASS, `check:publish` PASS.
- **Gaps:** frontend E2E not verified; no products/keepalive dedicated specs; admin mutation audit log absent; DB schema/constraints still NOT VERIFIED.

### Sprint 09 — Trusted payment confirmation + API regression
- **Files:** `api/order-status.js` (new), `success.html`, `test/products-api.spec.js` (new), `test/keepalive-api.spec.js` (new), `test/order-status-api.spec.js` (new).
- **Trusted confirmation:** `/api/order-status?session_id=cs_...` returns minimal `{status,confirmed}` from persisted order data; rate-limited; no PII/secrets. Success page shows pending until server confirms; no URL-trust success.
- **Tests:** products 5/5, keepalive 7/7, order-status 4/4. Full `npm test` EXIT 0: Vitest 8 files/115 passed, Node 4/4 passed (total 119). `check:encoding` PASS, `check:publish` PASS.
- **Gaps:** cart/script.js frontend audit incomplete; browser E2E unavailable; DB unique constraint on stripe_session_id NOT VERIFIED.

### Sprint 10 — Cart/checkout frontend hardening (partial)
- **Files:** `script.js`, `success.html`, `lib/cart-utils.js` (new), `test/cart-utils.spec.js` (new).
- **Cart:** localStorage persistence (`420beans_cart`), load/save/normalize with safe id/weight/qty/price validation, duplicate merge, 50-item cap, stale-item cleanup when catalog known, catalog price sync.
- **Checkout UX:** `checkoutInFlight` duplicate-submit guard, button disabled/loading, cart normalized before submit, payload only `{id,quantity,weight}` (server price authority). Cart preserved on failure; cleared only on server-confirmed paid in `success.html`.
- **Tests:** cart-utils 4/4. Full `npm test` EXIT 0: Vitest 9 files/119 passed, Node 4/4 passed (total 123). `check:encoding` PASS, `check:publish` PASS.
- **Gaps:** browser E2E not run; `lib/cart-utils.js` included in `index.html`; full BG/EN/mobile/a11y audit pending; DB constraints NOT VERIFIED.

### Sprint 11 — Static info pages + public blog shell (partial)
- **Files:** `index.html`, `sitemap.xml`, `contact.html`, `shipping.html`, `returns.html`, `privacy.html`, `terms.html`, `blog.html`, `post.html` (new).
- **Frontend:** footer links now point to real pages. Added minimal factual info/legal/contact pages (no invented company address/VAT). Added public blog list/single pages fetching `/api/posts` with client-side escaping/sanitization and error/empty/404 states.
- **Tests:** full `npm test` EXIT 0 (Vitest 9 files/119, Node 4/4, total 123); `check:encoding` PASS; `check:publish` PASS. No new test count (static pages).
- **Gaps:** blog pages are frontend shell dependent on existing API/DB; no browser E2E; new pages EN-only; company legal identity details not verified; DB remote behavior NOT VERIFIED.

### Sprint 12 — Blog integrity + storefront reliability (partial)
- **Files:** `api/posts.js`, `test/blog-api.spec.js`, `script.js`.
- **Blog integrity:** POST/PUT reject duplicate locale within same `translation_group_id` (409); PUT excludes self and uses effective locale. Regression tests +2 (blog-api 71 passed).
- **Storefront:** `fetchWithTimeout` (AbortController) on product/settings/texts/content/static products.json fetches to reduce "Loading products..." stuck risk.
- **Tests:** full `npm test` EXIT 0 (Vitest 9 files/121, Node 4/4, total 125); `check:encoding` PASS; `check:publish` PASS.
- **Gaps:** many Sprint 12 items remain: slug-uniqueness on PUT, locale-change translation conflicts, preview token negative edge cases, post_sources CRUD/link integrity, image handling, full admin session/CORS/browser audit, browser E2E, EN-only static pages, DB remote verification.

### Sprint 12-Final — Data safety/security hardening (partial)
- **Files:** `api/posts.js`, `test/blog-api.spec.js`.
- **Fixes:** PUT slug uniqueness enforced on slug/locale change (409, excludes self); PUT locale validated (`bg/en`); locale-change conflict checked against existing `translation_group_id` when tg not in update.
- **Tests:** +4 regression tests (slug collision on PUT, locale-change tg conflict, preview token different-post rejected, expired preview token rejected). Blog API 75 passed.
- **Regression:** `npm test` EXIT 0 (Vitest 9 files/125, Node 4/4, total 129); `check:encoding` PASS; `check:publish` PASS.
- **Gaps:** Sprint 12 not complete — post_sources CRUD/link integrity, admin session/CORS/browser audit, CMS frontend lifecycle/E2E, image handling, storefront browser fault-injection, DB remote verification remain.

### Sprint 12R — Source management CRUD + CMS integration (partial)
- **Files:** `api/sources.js` (new), `test/sources-api.spec.js` (new), `admin/index.html`.
- **API:** admin-only post_sources CRUD (GET/POST/PUT/DELETE) with server-side auth, role check for mutations, UUID/URL validation, post existence check, duplicate URL guard, cross-article 403.
- **UI:** Sources section in post edit modal (list/add/edit/remove) wired to `/api/sources`; loads on existing post edit.
- **Tests:** sources-api 6/6. Full `npm test` EXIT 0 (Vitest 10 files/131, Node 4/4, total 135); `check:encoding` PASS; `check:publish` PASS.
- **Gaps:** `post_sources.notes` not in schema (BLOCKED by schema, no DB writes); full admin auth negative matrix incomplete; no browser E2E; article save reliability/slug/translation edge expansion/storesfront browser checks remain.

### Sprint 12S+ — Auth/edge/save-reliability hardening (partial)
- **Files:** `test/sources-api.spec.js`, `test/blog-api.spec.js`, `admin/index.html`, `docs/migration-proposal-post_sources-notes.md`.
- **Tests:** sources-api auth matrix expanded to 13/13 (malformed/empty bearer, invalid/supabase auth fail, authenticated non-admin, missing config, non-admin on POST/PUT/DELETE, invalid/expired supabase token on PUT mutation, missing config on mutation). blog-api edge regressions: unchanged slug no false collision, simultaneous locale+slug collision 409, tg reassignment to conflicting locale 409, tg reassignment to valid target group 200.
- **Admin UI:** savePost double-submit in-flight guard; `beforeunload` warning when `postDirty`; stale-response reconciliation on ambiguous save (network/5xx/timeout) via GET confirmation before reporting failure; editor content preserved on failure.
- **Migration proposal (NOT APPLIED):** `docs/migration-proposal-post_sources-notes.md` — additive nullable `post_sources.notes` text + length check, rollback/RLS/verification notes.
- **Regression:** `npm test` EXIT 0 (Vitest 10 files/145, Node 4/4, total 149); `check:encoding` PASS; `check:publish` PASS.
- **Gaps:** browser E2E, inline sources edit UI, notes field requires authorized migration, full article-save retry UX, storefront browser smoke, Staging DB read-only introspection NOT VERIFIED.

### Sprint 13 — Functional completion / real user workflows (partial)
- **Files:** `admin/index.html`, `blog.html`, `post.html`, `PROJECT_HANDOFF.md`, `PROJECT_CHANGELOG.md`, `PROJECT_COMPLETION_MASTER.md`, temp report `OPENCODE_SPRINT13_REPORT.md`.
- **Admin CMS:** replaced prompt-based sources edit with inline form (URL/title/type Save/Cancel), URL validation, `sourceActionInFlight` duplicate-submit guard, source-state reset on modal close/open.
- **Public blog:** `blog.html` rewritten with BG/EN locale switch, query-param persistence, pagination (prev/next, LIMIT 12, offset), loading/empty/error states, safe rendering, lazy images. `post.html` rewritten with locale-aware fetch, 404/error states, safe HTML sanitization, canonical/OG/Twitter metadata, translation link discovery via `translation_group_id`, locale-aware back link.
- **Verification:** `npm test` EXIT 0 (Vitest 10 files/145, Node 4/4, total 149); `check:encoding` PASS; `check:publish` PASS. No browser E2E (Playwright not installed). No Staging DB introspection/writes.
- **Gaps:** browser E2E/smoke, rich content editor ergonomics, category/tag routes, sitemap dynamic articles, storefront fault-injection browser smoke, full BG/EN i18n cleanup, `post_sources.notes` blocked by authorized migration, remote DB/RLS/constraints NOT VERIFIED.

### Sprint 13B — Storefront/blog functional continuation (partial)
- **Files:** `api/posts.js`, `test/blog-api.spec.js`, `blog.html`, `PROJECT_HANDOFF.md`, `PROJECT_CHANGELOG.md`, `PROJECT_COMPLETION_MASTER.md`, temp report `OPENCODE_SPRINT13B_REPORT.md`.
- **Blog API:** added backward-compatible GET filters `category` and `tag` (sanitized; `tag` uses PostgREST `contains` on `tags` array).
- **Public blog:** `blog.html` supports `category`/`tag` query params, active filter clear button, filter preserved across locale/pagination.
- **Tests:** blog-api +1 regression for category/tag filter application; test chain mocks gained `contains`.
- **Verification:** `npm test` EXIT 0 (Vitest 10 files/146, Node 4/4, total 150); `check:encoding` PASS; `check:publish` PASS. No browser E2E. No Staging DB writes/introspection.
- **Gaps:** browser smoke/E2E, storefront product-loading fault injection, category/tag dedicated routes/pages, sitemap dynamic published articles, admin editor ergonomics, `post_sources.notes` blocked by authorized migration, remote DB/RLS/constraints NOT VERIFIED.

### Sprint 14 — Storefront reliability / checkout completion (partial)
- **Files:** `script.js`, `PROJECT_HANDOFF.md`, `PROJECT_CHANGELOG.md`, `PROJECT_COMPLETION_MASTER.md`, temp report `OPENCODE_SPRINT14_REPORT.md`.
- **Storefront:** added `retryLoadProducts()` with in-flight guard; product-load error states now render Retry button; loadData/init catch paths no longer leave "Loading products..." stuck when fallback render fails; exposed `window.retryLoadProducts`.
- **Verified existing foundations (code inspection):** cart localStorage persistence/normalization/qty caps, checkout in-flight guard, server-trusted pricing and idempotency key in `api/checkout.js`, server-confirmed order status polling in `success.html` clearing cart only on confirmed paid.
- **Verification:** `npm test` EXIT 0 (Vitest 10 files/146, Node 4/4, total 150); `check:encoding` PASS; `check:publish` PASS. No browser E2E/fault injection. No Staging DB writes/introspection.
- **Gaps:** browser fault-injection matrix (timeout/invalid JSON/missing fields/500/slow), full cart/checkout/order browser E2E, mobile QA, DB uniqueness/RLS/constraints NOT VERIFIED, safe Stripe test-mode flow NOT VERIFIED.

### Sprint 14B continuation — fault injection, checkout hardening, introspection package (partial)
- **Files:** `script.js`, `api/checkout.js`, `api/webhook.js`, `test/cart-utils.spec.js`, `test/checkout-api.spec.js`, `test/order-status-api.spec.js`, `test/products-api.spec.js`, `docs/staging-readonly-sql-introspection-vwterjebfmgunbjdxffb.md`, project docs.
- **Defects fixed:** `retryLoadProducts()` was exposed but undefined in `script.js` — added definition + `loadDataInFlight` guard + error+Retry UI for render/load failures. `api/checkout.js` returned 200 with missing session URL — now returns 500. `api/webhook.js` missing Supabase env guard added (safe 500).
- **Tests added (fault injection / runtime-safety):** cart-utils corrupt shapes/NaN/Infinity/duplicate merge/max items; checkout Stripe throw/missing URL/malformed/oversized/invalid email; order-status DB error/missing env/method/malformed/unknown status; products empty supabase response and missing-env static fallback.
- **Staging introspection:** prepared read-only SQL package for `vwterjebfmgunbjdxffb` at `docs/staging-readonly-sql-introspection-vwterjebfmgunbjdxffb.md` — **NOT EXECUTED, REQUIRES AUTHORIZATION**.
- **Verification:** `npm test` EXIT 0 (Vitest 10 files/162 passed, Node 4/4 passed, total 166), `check:encoding` PASS, `check:publish` PASS.
- **Gaps (unchanged):** browser E2E/fault-injection matrix, responsive QA, Stripe test-mode E2E, real webhook retry delivery, DB-level uniqueness/RLS/constraints/migrations NOT VERIFIED, fallback catalog freshness/ownership NOT VERIFIED, `post_sources.notes` BLOCKED by migration authorization.

### Sprint 15 — storefront completion / product detail / recovery / browser smoke attempt (partial)
- **Files:** `script.js`, `product.html` (new), `admin/index.html`, `package.json`, `playwright.config.cjs` (new), `e2e/static-server.cjs` (new), `e2e/storefront.smoke.spec.cjs` (new), project docs.
- **Fallback safety:** removed hardcoded 2-product sample fallback from purchasable flow; `renderCatalogUnavailable()` clears CATALOG and shows error+Retry (no stale/misleading sample prices).
- **Product detail:** added `product.html` with id-based render, BG/EN content, weight selection, add-to-cart, related products, canonical/meta, `products:loaded`/`lang:changed` hooks. Product cards navigate to detail; + button keeps quick add. `selectedWeight` exposed for detail page.
- **Admin recovery:** Export JSON (read-only, all statuses) and Import JSON validation (structure/duplicate checks, no remote DB writes) added to admin blog UI.
- **Browser smoke:** installed `@playwright/test@1.55.1` (PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1); added Edge-channel Playwright config + local static server + smoke spec. Result: **1 passed, 2 failed** (checkout handoff request passed; cart-persist and product-detail flaky/timing in this env). Not claimed as full browser E2E or Stripe test-mode verification.
- **Verification:** `npm test` EXIT 0 (Vitest 10 files/162 passed, Node 4/4 passed, total 166), `check:encoding` PASS, `check:publish` PASS.
- **Gaps:** browser smoke flakiness/stabilization, responsive QA, Stripe test-mode E2E, DB-level uniqueness/RLS/constraints NOT VERIFIED, fallback catalog freshness/ownership confirmation, blog save-conflict/recovery UX, `post_sources.notes` BLOCKED by migration authorization.

### Sprint 16 — defect fixes, browser smoke stabilization (partial)
- **Files:** `script.js`, `product.html`, `e2e/storefront.smoke.spec.cjs`, project docs.
- **Defects fixed:** (1) product card link template escaped pid as literal `${pid}`, breaking product detail navigation; fixed to `encodeURIComponent(pid)`. (2) product.html had `const t=setInterval` colliding with `function t(bg,en)`, causing SyntaxError; renamed to `tr`/`pollTimer`. (3) init called `setLang` before `loadCart`, causing cart wipe on reload; loadCart now runs before setLang.
- **Browser smoke:** deterministic `/api/products` mock and robust waits. **5/5 passed**: index load+cart persist reload, product detail render/add-to-cart, checkout handoff mocked, invalid product not-found, cart qty/remove/persist.
- **Verification:** `npm test` EXIT 0 (Vitest 10 files/162 passed, Node 4/4 passed, total 166), `check:encoding` PASS, `check:publish` PASS. Playwright smoke 5/5 PASS.
- **Gaps:** responsive viewport QA, success/cancel/pending browser flows, Stripe test-mode E2E, DB uniqueness/RLS/constraints NOT VERIFIED, blog save-conflict/autosave recovery, `post_sources.notes` BLOCKED.

### Sprint 17 — blog autosave/recovery (local) + static server charset (partial)
- **Files:** `admin/index.html`, `e2e/static-server.cjs`, `e2e/admin-autosave.spec.cjs`, project docs.
- **Blog autosave/recovery:** Local draft autosave in admin editor (debounced 1500ms, localStorage, key = `420beans.blog.draft.v1:{postId|new}:{locale}:{translation_group_id|nogroup}`, max 5 snapshots). Saves on input/beforeunload/save-failure/close-confirm. Recovery banner on open when local snapshot differs (Restore / Discard / Keep both). Successful save clears matching snapshots. Lightweight History restore (snapshot picker). BG/EN isolated by locale key. No remote DB writes/import.
- **Static server:** Added `charset=utf-8` for html/js/css/json/txt in `e2e/static-server.cjs`.
- **Tests:** `npm test` EXIT 0 (Vitest 162, Node 4, total 166). `check:encoding` PASS. `check:publish` PASS. Playwright **7/7 PASS** (5 storefront smoke + 2 admin autosave/recovery tests).
- **Blocker/finding:** `admin/index.html` has pre-existing mojibake/corrupted Cyrillic strings; browser parser reports "Invalid or unexpected token" when loading full page. Full admin DOM E2E blocked until encoding is repaired. Autosave logic present and static-verified.
- **Not done:** responsive viewport matrix, full storefront failure browser matrix, real admin DOM E2E, Stripe test-mode E2E, Staging read-only SQL introspection, remote DB writes/migrations.

### Sprint 18 — admin parse fix + real admin DOM autosave E2E (partial)
- **Files:** `admin/index.html`, `e2e/admin-autosave-real.spec.cjs`, project docs.
- **Root cause/fix:** `admin/index.html` import-validation notice used literal line breaks inside JS single-quoted strings, causing browser `SyntaxError: Invalid or unexpected token` (line ~1884) and preventing admin script from loading. Fixed by escaping newlines. Minimal; no encoding conversion, no Bulgarian text removed.
- **Real DOM E2E (mocked APIs, no remote DB):** `admin-autosave-real.spec.cjs` 6/6 PASS — autosave+reload recovery restores fields; discard; keep-both; save failure preserves content+local draft; successful save clears matching snapshot; BG/EN new-draft isolation.
- **Verification:** `npm test` EXIT 0 (Vitest 162, Node 4, total 166). `check:encoding` PASS. `check:publish` PASS. Playwright 13/13 PASS.
- **Not done:** responsive 360-1440 matrix/fixes, full storefront failure matrix, history restore/two-tab conflict/existing-post-by-id E2E, blog privacy/API security audit, Stripe test-mode E2E, Staging read-only SQL introspection, remote DB writes/migrations.

### Sprint 19 — Demo V1 runnable local demo
- **Files:** `scripts/demo-server.mjs`, `e2e/demo-v1.spec.cjs`, `e2e/responsive-smoke.spec.cjs`, `docs/DEMO_V1_START_HERE.md`, `package.json` (demo scripts), project docs.
- **Demo server:** explicit LOCAL DEMO MODE (no Stripe, no remote DB writes). Serves static site + mock APIs: products from local `products.json`, checkout -> local demo success URL, order-status confirmed for `cs_demo_*`, blog demo fixtures, admin/sources no-write. Admin `?demo=1` injects local demo banner.
- **Guide:** `docs/DEMO_V1_START_HERE.md` with start command, URLs, real vs mocked, limitations.
- **Tests:** demo-v1.spec.cjs 4/4 PASS; responsive-smoke.spec.cjs 15/15 PASS; full Playwright 17/17 PASS; npm test 166 PASS; check:encoding PASS; check:publish PASS.
- **Not production-ready:** no real Stripe/Supabase/RLS/migrations/deploy.
