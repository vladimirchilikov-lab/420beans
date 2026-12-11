# 420 Beans — Blog Management (OpenCode)

## Purpose
Reusable local workflow for managing 420 Beans blog posts through OpenCode using the existing admin/API system.

## Commands / assets
- OpenCode command: `.opencode/commands/blog.md` (`/blog`)
- Skill: `.opencode/skills/blog/SKILL.md`
- CLI: `scripts/blog-admin.mjs`

## Supported operations (existing API)
- List/search posts: `list`, `find`
- Duplicate check: `duplicates`
- Get full post: `get --id` / `--slug --locale`
- Create: `create --file post.json`
- Edit: `update --id --file patch.json`
- Publish/unpublish/archive/restore: status actions
- Translation: create/update linked post with same `translation_group_id` (never overwrite other locale)
- Audit: use `list/find/duplicates` + API verification; report missing translations/metadata manually from results

## Auth (no secrets in chat)
Set env vars in terminal session only:
```powershell
$env:BLOG_BASE_URL="https://420beans.vercel.app"
$env:BLOG_ADMIN_PASSWORD="..."   # or BLOG_ADMIN_TOKEN
```
Never commit secrets. Never paste passwords/tokens into chat logs.

## Safe publish flow
1. `duplicates --title "..." --locale bg`
2. If exists: `get --id ...` and `update` (no duplicate)
3. If new: `create` with `status:"draft"` or explicit publish payload
4. Publish: `publish --id ...` (sets published_at unless `--keep-date`)
5. Verify: `get --id ...` and `GET /api/posts?slug=...&locale=bg`

## ChatGPT integration boundary
- ChatGPT can prepare article text/metadata and instruct OpenCode to run `/blog` or the CLI.
- Direct execution requires a working OpenCode surface (local OpenCode app/CLI/session) with env auth available. This repo provides the command/skill/script; it does not expose secrets.
- Browser-based admin automation is possible only when a real authenticated Edge session is available to the browser tool.

## Current blocker (2026-12-04/05 session)
- Production publish was explicitly authorized by user, but no authenticated admin browser session/token was available to OpenCode in this session (admin page shows login). Live config is production (`qgqgxlzrvltzmtpnldfx`, production:true). Public API shows no published BG post for the supplied title/slug.