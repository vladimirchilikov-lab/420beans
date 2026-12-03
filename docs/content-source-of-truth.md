# 420 Beans — Content Source of Truth (Cycle 3 proposal)

## Status
- **Date:** 2026-12-03
- **Branch:** `feature/blog-cms-ai-workflow`
- **This document is a decision record/proposal for implementation.** It does not change production behavior by itself.

## Current observed state (PROVEN)

| Domain | Current write path | Current read/runtime path | Risk |
|---|---|---|---|
| Storefront texts/settings | Custom admin `/api/admin` `content.save` → Supabase `site_content` | `i18n.js` defaults → `_data/texts.json` → `/api/content` (Supabase) | Two sources: GitHub file and Supabase override can diverge |
| Products | Custom admin `/api/admin` → Supabase `products` | `/api/products` / storefront JS | OK |
| Orders | Stripe/webhook/admin flows → Supabase `orders` | Admin `/api/admin orders.list` | OK |
| Blog | No canonical public workflow in prod; untracked local `api/posts.js` + migration draft exist in dirty workspace | None public | Not production-ready |
| Decap CMS | `admin/config.yml` GitHub backend via external worker | Intended GitHub file edits | Overlaps/conflicts with Supabase custom admin for texts/settings |

## Decision (proposed)

1. **Storefront texts/settings:** Canonical = **Supabase `site_content`** via custom admin API.
   - Keep backward compatibility: `i18n.js` defaults and `_data/texts.json` remain fallback/default sources.
   - `/api/content` remains public read-only source for runtime overrides.
   - Decap CMS must not be presented as canonical for these same fields once blog CMS workflow is active; document/operator UI should clarify.

2. **Blog content:** Canonical = **Supabase blog tables + custom admin blog workflow**.
   - No GitHub-file-based blog publishing.
   - Draft/preview/publish/unpublish/schedule/archive/revision/audit are API + DB backed.
   - Public blog reads only published, non-future, non-archived posts through server API/render path.

3. **AI-assisted drafts:** AI creates/updates **draft only** records with `ai_assisted` metadata. Human review + explicit publish action required.

4. **Auth/RBAC:** Canonical authorization is server-side role check. Single shared password is insufficient as final model; migration path required (see schema proposal).

## Operational rules
- No auto-publish by AI.
- No direct client writes to Supabase service-role paths.
- No secrets in browser code.
- All publish/unpublish/archive/restore/delete actions logged in audit log.
- Preview links must be tokenized, expiring, and non-indexed.

## Open decisions requiring approval
- Identity model for RBAC (Supabase Auth vs minimal admin_users table vs phased bootstrap).
- Supabase schema migration execution (separate explicit approval required).
- Whether to deprecate/hide Decap CMS for overlapping content domains.
