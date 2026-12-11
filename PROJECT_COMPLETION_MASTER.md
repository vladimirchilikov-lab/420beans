# 420 Beans — Project Completion Master

**Status:** IN PROGRESS (Autonomous implementation started 2026-12-03)  
**Implementation workspace:** `C:\420beans-impl` (branch `impl/autonomous-completion`, base `9b58ba32e6bc76730fa3097d57539011833efa5f` + 3 FEATURE modified files copied in)  
**Protected workspaces preserved:** MAIN `C:\420beans-integration` (main, 8443f1f, 44 dirty/0 staged) UNTOUCHED; FEATURE `C:\420beans-blog-cms-worktree` (feature/blog-cms-ai-workflow, 9b58ba3, 3 modified/0 staged) UNTOUCHED.  
**Last local regression (Sprint 13B):** Vitest 146 + Node 4 = 150 passed; `check:encoding` PASS; `check:publish` PASS. No browser E2E; no remote DB verification.

## Scope checklist

| Area | Requirement | Status | Evidence | Blockers / Notes |
|---|---|---|---|---|
| **A. Public website** | Homepage/navigation | UNKNOWN | Not yet verified in impl baseline | Need baseline inspection |
| | BG/EN localization | UNKNOWN | i18n.js exists; coverage not verified | |
| | Responsive desktop/tablet/mobile | UNKNOWN | | |
| | Product catalogue/details | UNKNOWN | products.json/api/products.js exist | |
| | Brand identity/visual consistency | UNKNOWN | | Preserve existing branding |
| | Contact/company info | PARTIAL | `contact.html` with hello@420beans.com; footer links updated | Company address/VAT/registered entity not verified |
| | Legal/privacy/delivery/returns | PARTIAL | `privacy.html`, `shipping.html`, `returns.html`, `terms.html` added | Minimal factual content; legal review needed; EN-only |
| | SEO metadata/sitemap/robots/structured data | PARTIAL | sitemap.xml, robots.txt exist in root | Need verification |
| | Accessibility/performance | UNKNOWN | | |
| **B. Ecommerce** | Product/category management | UNKNOWN | admin.js exists | |
| | EUR pricing consistency | UNKNOWN | | |
| | Cart/persistent cart state | UNKNOWN | script.js likely | |
| | Checkout/validation | PARTIAL (local) | `api/checkout.js` hardened; 5 tests pass | Weight/qty/id/item validation, server-side EUR price, cleaned metadata, Stripe idempotency key |
| | Order creation/persistence | PARTIAL (local) | `api/webhook.js` hardened + Supabase env guard; 6 tests pass | Webhook creates paid order; DB schema/constraints NOT VERIFIED |
| | Shipping integrations/rules | UNKNOWN | | May need business rules |
| | Free shipping threshold | UNKNOWN | | Business decision if not defined |
| | Inventory/stock management | UNKNOWN | | |
| | Duplicate order prevention | PARTIAL (local, improved) | checkout attempt-based idempotency key (same-attempt retry/new intentional attempt distinction) UNIT TESTED; webhook maybeSingle + 23505 idempotent + 500 on failure UNIT TESTED | DB unique constraint on stripe_session_id NOT VERIFIED; parallel/timeout-after-success/runtime E2E NOT VERIFIED |
| | Customer order confirmation | UNKNOWN | | |
| | Order admin/status management | PARTIAL | admin.js orders.list/setStatus exists | No audit/rate-limit hardening yet |
| **C. Payments** | Stripe Checkout | PARTIAL (local) | checkout.js hardened (attempt idempotency, missing URL 500 guard); 10 tests pass | Test-mode E2E not verified; no live Stripe |
| | Webhook signature verification | PARTIAL (local) | webhook.js constructEvent + bodyParser:false; test pass | |
| | Idempotent webhook processing | PARTIAL (local) | maybeSingle + 23505 + retry-on-failure 500; 6 tests pass | DB unique constraint NOT VERIFIED; real Stripe retry delivery NOT VERIFIED |
| | Order/payment reconciliation | PARTIAL (local) | webhook persists paid; `api/order-status.js` returns trusted minimal status | Full reconciliation/refund flow incomplete; DB constraints NOT VERIFIED |
| | Failure/cancellation/refund handling | PARTIAL | expired/async_payment_failed acked | Refund/cancel state transitions not fully implemented |
| | Staging/production credential separation | UNKNOWN | | No prod changes |
| **D. Blog CMS** | Draft/published articles | PARTIAL | api/posts.js, blog-workflow.js; local tests pass; `blog.html`/`post.html` public shell added | DB RLS/ACL not verified on Staging; browser E2E not run |
| | BG/EN translations | PARTIAL | locale fields in code | |
| | Source management | PARTIAL | `api/sources.js` CRUD + `test/sources-api.spec.js` 13/13; admin modal Sources UI in `admin/index.html`; `docs/migration-proposal-post_sources-notes.md` (NOT APPLIED) | Schema has no `notes` column (migration proposal only, no DB writes); inline sources edit UI/browser E2E pending |
| | Revision history | PARTIAL | recordRevision in code | DB protections NOT VERIFIED |
| | Audit log | PARTIAL | recordAudit in code | Best-effort insert; DB protections NOT VERIFIED |
| | Preview | PARTIAL (local) | `lib/preview-token.js`, `api/posts.js` action=preview_token + `?preview=`; 4 new tests; blog-api 69/69 | Stateless HMAC token, no DB migration; admin UI still client-side local preview; shareable URL flow can be improved |
| | Scheduling/publishing | PARTIAL | code/tests local pass | Remote DB unverified |
| | Unpublish/archive/soft delete/restore | PARTIAL | code/tests local pass | |
| | Secure administration | PARTIAL | Supabase Auth + HMAC compat boundary | DB ACL/RLS NOT VERIFIED |
| | Reliable article persistence | UNKNOWN | | Needs backup/recovery proof |
| **E. Data durability** | DB persistence | PARTIAL | Supabase used | Staging schema/provenance gap |
| | Revision history | PARTIAL | app-level | DB integrity unknown |
| | Soft-delete safeguards | PARTIAL | deleted_at in app | DB constraints unknown |
| | Backup strategy | NOT VERIFIED | | Need documented/tested procedure |
| | Backup retention | NOT VERIFIED | | |
| | Recovery documentation | NOT VERIFIED | | PROJECT_RECOVERY_RUNBOOK.md to be built |
| | Tested restoration procedure | NOT VERIFIED | | Requires authorized isolated test env |
| | Migration safety/schema consistency | BLOCKED | list_migrations empty on staging; local migration drift | Read-only SQL auth needed |
| **F. Security** | Supabase RLS | PARTIAL-UNKNOWN | RLS enabled on 5 CMS tables (MCP metadata) | Policies/ACLs NOT VERIFIED |
| | API authorization | PARTIAL | posts/admin routes have checks | Needs full audit |
| | Admin role enforcement | PARTIAL | blog workflow RBAC | |
| | Service-role key protection | PARTIAL | server-side only; keepalive public triggers it | |
| | Stripe webhook security | UNKNOWN | | |
| | CORS | UNKNOWN | | |
| | Input validation | PARTIAL | sanitize in posts | |
| | Rate limiting | PARTIAL | rateLimit in posts; keepalive now rate-limited + optional secret | Add tests; review other endpoints |
| | Environment isolation | PARTIAL | staging ref known; prod prohibited | |
| | Least privilege | NOT VERIFIED | DB grants unknown | |
| | No sensitive data leakage | PARTIAL | response minimization in blog | |
| **G. Infrastructure** | GitHub repo/branch integrity | PARTIAL | worktrees/gates verified | MAIN dirty; FEATURE dirty |
| | Vercel deployment readiness | UNKNOWN | vercel.json exists | No deploy |
| | Cloudflare Workers config | UNKNOWN | wrangler.jsonc exists | |
| | Supabase Staging | PARTIAL | ref vwterjebfmgunbjdxffb known; metadata-only access | Read-only SQL auth needed |
| | Env vars | UNKNOWN | .env exists locally (do not expose) | |
| | Logging/monitoring | UNKNOWN | | |
| | Error handling | PARTIAL | | |
| | Production domain readiness | BLOCKED | No prod changes authorized | |

## Known critical blockers (authorization/external)
- Read-only Staging SQL/introspection authorization for `vwterjebfmgunbjdxffb` (06K-S pack) — needed for DB RLS/ACL/function/migration truth.
- Staging write/migration/external config changes require explicit authorization.
- Production any change — prohibited.
- Backup/restore test requires authorized isolated environment; no prod/staging data deletion.

## Next task
1. Repair pre-existing `admin/index.html` mojibake encoding so browser can parse it; then run real admin DOM E2E for autosave/recovery/conflict/reload.
2. Extend Playwright to responsive viewports (360/390/430/768/1024/1440) and storefront failure states (catalog 500/404/timeout/invalid JSON, checkout 4xx/5xx/network/missing URL/duplicate submit, order-status pending/paid/failed/cancelled/expired).
3. Confirm Stripe test-mode E2E with authorization. Execute authorized read-only Staging SQL introspection.
4. Continue blog public/admin reliability and security/SEO/a11y hardening. Keep MAIN/FEATURE untouched; no commit/push/deploy/DB writes/live Stripe.

## Sprint 17 status (partial)
| Area | Status | Notes |
|---|---|---|
| Blog local autosave/recovery | IMPLEMENTED (local) / PARTIALLY BROWSER VERIFIED | localStorage autosave+recovery banner+history+save-failure preservation in admin/index.html; browser storage roundtrip test PASS; full admin DOM E2E BLOCKED by pre-existing admin mojibake parse error |
| Static server charset | IMPLEMENTED / TESTED | e2e/static-server.cjs serves utf-8 charset |
| Storefront smoke | BROWSER VERIFIED (mocked/local) | 5/5 pass |
| Responsive 360-1440 | NOT VERIFIED | not executed |
| Full failure matrix browser | NOT VERIFIED | not executed |
| Stripe test-mode E2E | NOT VERIFIED / BLOCKED | no authorized credentials |
| Staging read-only introspection | NOT VERIFIED / BLOCKED | no authorization |
| DB migrations/RLS/writes | BLOCKED | no authorization |

## Sprint 18 status (partial)
| Area | Status | Notes |
|---|---|---|
| Admin parse blocker | VERIFIED | Literal-newline JS string bug fixed; admin loads in real browser |
| Real admin DOM autosave E2E | PARTIALLY VERIFIED | 6/6 real DOM scenarios pass (mocked APIs): recovery/discard/keep-both/save-fail/save-success-clear/BG-EN isolation |
| Admin history / existing-id / two-tab conflict | NOT RUN | gaps remain |
| Responsive 360-1440 | NOT RUN | not executed |
| Storefront failure matrix | PARTIALLY VERIFIED | smoke only |
| Blog privacy/API security audit | NOT RUN | not executed |
| Stripe test-mode / Staging SQL introspection | BLOCKED | authorization required |
