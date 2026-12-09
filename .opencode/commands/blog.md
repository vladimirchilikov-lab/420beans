---
description: Manage 420 Beans blog posts (list/find/create/edit/publish/translate/media/audit) using existing API/workflow
---

You are operating the 420 Beans blog management workflow.

## Rules
- Use the existing blog system only (admin UI/API in this repo). No schema/RLS/auth/Stripe/product changes. No deploy/commit/push.
- Never expose secrets, passwords, tokens, service-role keys, cookies.
- Never delete posts. Never silently publish when user asked for draft.
- Before create/publish/edit: check duplicates by title/slug/locale.
- Before editing: fetch the full existing post.
- Preserve unrelated content and publication dates unless explicitly requested.
- For BG/EN: keep `translation_group_id` linked; never overwrite one locale with the other.

## How to operate
1. Inspect request intent: list/find/create/edit/publish/unpublish/archive/restore/translate/media/audit.
2. Use `scripts/blog-admin.mjs` with env auth (`BLOG_ADMIN_TOKEN` or `BLOG_ADMIN_PASSWORD`, `BLOG_BASE_URL` default https://420beans.vercel.app).
3. For create/update from prepared content, write a temp JSON file under `C:\Users\WLADOC~1\AppData\Local\Temp\opencode\` and pass `--file`.
4. Verify result via API (`get`/`list`) and public URL when published (`/blog.html`/post route + `/api/posts?slug=...&locale=...`).

## Common commands
- List: `node scripts/blog-admin.mjs list --status all --locale bg`
- Find: `node scripts/blog-admin.mjs find --query "кафемелачка" --status all`
- Duplicates: `node scripts/blog-admin.mjs duplicates --title "..." --locale bg`
- Create draft: `node scripts/blog-admin.mjs create --file <file.json>`
- Update: `node scripts/blog-admin.mjs update --id <id> --file <patch.json>`
- Publish: `node scripts/blog-admin.mjs publish --id <id>`
- Unpublish: `node scripts/blog-admin.mjs unpublish --id <id>`
- Archive/restore: `node scripts/blog-admin.mjs archive --id <id>` / `restore`

## Publish workflow (safe)
- Search duplicate by title/slug/locale.
- If exists: update existing record (do not create duplicate).
- For publish: set `status=published`, set `published_at` only when explicitly publishing a new draft or when requested.
- Verify public endpoint returns the post and public page loads.

## Output
Report: action, duplicate found, post id, slug, locale, status, public URL, verification PASS/FAIL, blockers.