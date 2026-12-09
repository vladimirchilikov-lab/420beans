---
name: blog
description: Manage 420 Beans blog content safely (create/edit/publish/translate/audit) using existing admin API and workflows.
---

# 420 Beans Blog Management

Use this skill when asked to create, edit, publish, unpublish, archive, restore, translate, audit, or find 420 Beans blog posts.

## Non-negotiables
- Use existing workflow/API (`/api/posts`, admin auth). No schema/RLS/auth/Stripe/product/order changes. No deploy/commit/push.
- Never expose passwords/tokens/secrets/service-role key.
- No duplicate posts/translations. Search before create.
- Fetch full post before edit. Preserve unrelated content.
- Never silently publish when draft requested.
- Never delete posts unless explicitly instructed.

## Auth
Supported by `scripts/blog-admin.mjs`:
- `BLOG_ADMIN_TOKEN` (Bearer token), or
- `BLOG_ADMIN_PASSWORD` (used once to call `/api/admin-login`, token not printed unless command output is redirected by user).
Optional: `BLOG_BASE_URL` (default `https://420beans.vercel.app`).

## Standard workflow
1. Identify intent + locale + target post.
2. Duplicate check (`find`/`duplicates`).
3. Read full post (`get`).
4. Prepare minimal JSON patch/file.
5. Apply via `create`/`update`/`publish`/`unpublish`/`archive`/`restore`.
6. Verify via API and public URL when published.

## Public verification
- API: `GET /api/posts?slug=<slug>&locale=<bg|en>`
- Page: `https://420beans.vercel.app/blog.html` / article URL used by frontend.

## Known limits
- Production publish requires valid admin auth/session.
- Media upload/storage depends on existing implemented endpoints/storage; do not invent URLs.
- No schema migrations. If field missing, report blocker.