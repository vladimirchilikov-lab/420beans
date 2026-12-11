# Git deployment + премахване на Cloudflare остатъците — READ-ONLY одит + план

> **Статус:** нищо не е премахнато, push-нато, merge-нато или деплойнато;
> Vercel project settings, env vars, secrets и production authentication **не
> са променяни**. Локалните commit-и за Стъпки 3–7 са само на branch
> `improve/stage3-6`; нищо не е качено в GitHub. Не са изтрити файлове без
> доказателство, че не се ползват.

---

## 1. GitHub

| Въпрос | Намерено | Статус |
|---|---|---|
| Source of truth | GitHub `vladimirchilikov-lab/420beans`, remote `origin` | ✅ |
| Production branch (Vercel) | **`main`** | ✅ |
| Current branch | `improve/stage3-6` from `79bd8d4`; working tree before this doc was clean; latest commit printed in final `git log` | ✅ |
| Remote `main` | `049b6de…` | ⚠️ **GitHub `main` ≠ локален `main` `8443f1f`; remote `main` е по-нов; нужен fetch/rebase review преди merge** |
| Remote `impl/autonomous-completion` | `c4af9cd…`; local `79bd8d4` + SEO commits беха `ahead`, но **not pushed** | ⚠️ разминаване |
| `improve/stage3-6` remote | **не съществува** | — |
| Other worktree `C:\420beans-integration` `main` | локален `8443f1f`, **+ modified + untracked** | ⚠️ **не пипай; не губи потребителски промени** |
| `C:\420beans-blog-cms-worktree` | `feature/blog-cms-ai-workflow`, `ahead 8`, незаписани не са проверени в пълнота | ⚠️ отделен feature branch; **not merged** |
| `C:\420beans-wt-*` | временните ми worktrees са премахнати | ✅ |

### Кое е вече направено на този branch

- Стъпка 3 `dc6a6b7` — четимост + Markdown + карти + навигация + тестове.
- Стъпка 4 `ac210ac` — корица/категория/автор подготовка + docs.
- Стъпка 5 `c29d3c0` — `/blog/<slug>` SSR + meta + JSON-LD + 301 + тестове.
- Стъпка 6 `468508a` — Product JSON-LD + hreflang + sitemap + robots + тестове.
- Стъпка 5-RLS `64ec115` — docs + SQL чернова, без DB промяна.
- Стъпка 6-Auth `8f1c66b` — docs + план, без auth промяна.
- Стъпка 7 — този document.
- **No commit/push/merge/deploy в `C:\420beans-integration`, `C:\420beans-blog-cms-worktree`, `C:\420beans-impl` на `impl/autonomous-completion`, `main`, or `feature/*`.**

---

## 2. Vercel (read-only; vercel project inspect + MCP + deployments + env names)

**Project `420beans`.**

```text
ID:             prj_gNlOqJi5syBA9c32OTvkoJZVT0OX
Team:           team_rXTduUTTqy2TYuyCTenFFEBp
GitHub repo:    vladimirchilikov-lab/420beans
Production:     main
Root directory: . / repo root
Node.js:        24.x
Framework:      Other / null (not Next.js/Astro/etc.)
buildCommand:   null   (no npm run vercel-build / npm run build in package.json)
installCommand: null   (auto-select; npm install for this repo when remote builds)
outputDirectory:null   (static output `.` + `public` if exists; no build output configured)
devCommand:     null
Domains:        420beans.vercel.app, 420beans-…vercel.app
```

- **Vercel Git integration:** connected. Previews observed from GitHub
  branches/commits (`impl/autonomous-completion`, `c4af9cd`, `216d646`, etc.);
  production `main`. `improve/stage3-6` has **no remote push**, so no preview
  for this branch exists yet.
- **Production deployment history:** `420beans` production `READY`, latest
  production before this work `dpl_4PrzRCViXSmkT6jVCvsH2z8gN2bb`, created
  2026-12-08 17:37 EET, aliases `420beans.vercel.app` +
  `420beans-…vercel.app`. **12 Vercel Functions** (`api/*`, excluding
  `api/health.js`, `api/keepalive.js` via `.vercelignore`); static files served
  from repo root. 14 `api/` files total; `render=html`, `render=robots`,
  `sitemap` reuse `api/posts.js`. 
- **Recent production history:** production deploys have empty `meta` in API;
  CLI production deployments also occur in addition to Git `main`. We cannot
  prove which production deployment currently corresponds to remote `main` HEAD
  without inspecting Vercel dashboard or redeploying (which is not allowed).
- **Recent preview history:** previews include GitHub `meta.githubCommitSha`,
  `githubCommitRef`, `githubRepo`, `githubOrg`. `target=null` for previews;
  `target=production` for production. SSO `Vercel Authentication` enabled for
  `all_except_custom_domains`; production domain not blocked by SSO.
- **Local `.vercel/project.json`:** `projectId`, `orgId`, `projectName`; no
  secrets. We read it; we don't print `.env`, `.env.local`, `.vercel/.env`,
  credentials, keys, or secret values. 
- **Environment variables (names + targets only; no values):**
  `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_KEY`,
  `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `ADMIN_PASSWORD`,
  `ADMIN_SESSION_SECRET`, `GEMINI_API_KEY`, `gemini`, `GROQ_API_KEY`,
  `OPENROUTER_API_KEY`. `SITE_URL` **not currently set**; code falls back to
  `https://420beans.vercel.app`, but production needs explicit `SITE_URL` when
  a custom domain is used. **`STRIPE_SECRET_KEY` currently `preview` only** in
  this listing, production live payments blocked. `ADMIN_PASSWORD` +
  `ADMIN_SESSION_SECRET` legacy auth are still in env; production auth review
  (Стъпка 6) must remove only after migration.
- **Build + verification already run locally:** `npm test` **326 + 4**
  (plus any later additions this step), `npm run check:encoding`, Playwright
  checks 375/1280, `git diff`. **`npm run build` does not exist.** `vercel
  build` locally is blocked by `project_settings_required` until `vercel pull`
  retrieves project settings; we did **not** `vercel pull`, because that would
  write env/secrets, and we did not inspect or copy any. `vercel project
  inspect` + `vercel inspect` confirm remote project + deployment separately.

---

## 3. `vercel.json` + routing check

Current additions (no conflicts seen; `json` parses; existing rewrites +
headers retained):

```json
{
  "source": "/sitemap.xml",   "destination": "/api/posts?sitemap=1"
}
{
  "source": "/robots.txt",    "destination": "/api/posts?render=robots"
}
{
  "source": "/blog/:slug",    "destination": "/api/posts?render=html&slug=:slug"
}
{
  "source": "/admin",         "destination": "/admin/index.html"
}
{
  "source": "/admin/:path*",  "destination": "/admin/index.html"
}
```

- `robots.txt` **static file removed in favor of equivalent dynamic** render
  (same `User-agent`, `Allow`, `Disallow`, sitemap address; `Sitemap:
  ${SITE_URL}/sitemap.xml`); rewrites only fire because no static `robots.txt`
  remains; no extra function. 
- Static `sitemap.xml` removed in favor of dynamic `/api/posts?sitemap=1`;
  `/sitemap.xml`. No duplicate `/robots.txt`, `/sitemap.xml`, `/blog`, `/admin`
  match. `/post.html` `redirects` (301) `/post.html?slug=X[&locale=Y]` →
  `/blog/X[?locale=Y]`; `/blog.html`, `/post.html`, `/product.html` legacy
  URLs not swallowed. `/en/blog/:slug` (only my earlier uncommitted variant)
  was removed; not in production. 
- **Headers retained:** `X-Content-Type-Options`, `X-Frame-Options`,
  `Referrer-Policy`, `Permissions-Policy`. No CSP added here. 
- No rewrites/redirects for Cloudflare Worker. `admin/config.yml` legacy
  `base_url` points to `https://420beans-auth.vladimir-chilikov.workers.dev`,
  but **current `/admin` doesn't load Decap**. It's an unused-needs-verification
  item, not a proven safe deletion. 

---

## 4. Cloudflare inventory (what exists; what can/can't be removed)

| File / reference | Found | Currently used? | Recommendation |
|---|---|---|---|
| `wrangler.jsonc` | Root. `name=420beans-auth`, `main=src/index.js`, `compatibility_date`, `observability`, `upload_source_maps`, `nodejs_compat`; commented placeholders; `schema` points to `node_modules/wrangler/...` | Current app runs Vercel. No `npm` script invocation of wrangler except stale `dev/deploy/start`; no current admin Decap reference. But **not proven no one uses `npx wrangler deploy`** | **Don't delete yet.** First verify Cloudflare account `420beans-auth`, live worker `https://420beans-auth.vladimir-chilikov.workers.dev`, CI, external consumers, `admin/config.yml`, Git provider. |
| `src/index.js` | Cloudflare **OAuth worker** for `github`/`gitlab`; outputs `authorization:…` `postMessage`, `authentication`, CSRF cookie reset; `escapeRegExp`, `outputHTML`, provider query etc. This is **not** Cloudflare static placeholder; it may serve a legacy Decap CMS `base_url`. | `admin/config.yml` references its `base_url`, but current `/admin` doesn't. No imports in Vercel `api`. | **Do NOT remove as obvious Cloudflare leftover.** Confirm `src/index.js` isn't deployed/used by another app, or migrate legacy Decap to Supabase admin before removing. |
| `package.json` scripts `deploy`,`dev`,`start` | `wrangler deploy`, `wrangler dev`, `wrangler dev`. `dev` currently would run the OAuth worker, not Vercel site! | App uses Vercel; but consumers unknown | After verification, repoint/remove. Suggested **`dev: vercel dev`**, **`deploy` removed or `vercel` only with permission**, **`start` removed**; don't replace `deploy` with production `vercel --prod`. |
| `package.json` `test:workers` | `vitest run`, root `vitest.config.js` uses `@cloudflare/vitest-pool-workers` + `wrangler.jsonc`. `vitest` default. | `npm test` uses `vitest.node.config.mjs`; but CI/user may run `npm run test:workers`. | Keep until prove no Cloudflare tests; then remove script + `vitest.config.js` + `@cloudflare/vitest-pool-workers` + `wrangler`. |
| `package-lock.json` | `@cloudflare/*`, `wrangler`, `miniflare`, `workerd`, etc.; top-level `name=420beans-auth`. | Transitive + dev; not served publicly. | Regenerate lock after removing actual `package.json` devDeps/scripts; don't hand-edit. |
| `@cloudflare/vitest-pool-workers`, `wrangler` devDeps | `^0.12.4`, `^4.100.0`. | `test:workers` + `vitest.config.js` + wrangler scripts | Remove only in same verified cleanup `npm uninstall …`. |
| `admin/config.yml`, `admin/config.yml.txt` | Legacy Decap/Netlify CMS; backend `github` `main`, `base_url` Cloudflare `420beans-auth…`, `site_url` hardcoded vercel.app, `products.json`, `_data`, `images`. | Current admin doesn't load `/admin/config.yml`; but file is served. `admin/config.yml.txt` small leftover. | **Needs verification**; can't say safe. If legacy CMS retired, remove + delete leftover; also replace hardcoded `site_url` with real SITE_URL strategy; don't remove `_data`, `images`, `products.json` blindly. |
| `.gitignore` `.wrangler/`, `# wrangler project`, `.wrangler`, `.vscode` `wrangler.json`, `.gitignore` `wrangler` refs | Ignore/schema remnants | Harmless if Cloudflare retained; unnecessary if verified removed | Clean last, not blockers. |
| `PROJECT_COMPLETION_MASTER.md` | `wrangler.jsonc exists`, `UNKNOWN` | Report/project notes, not runtime | Update only if doing actual cleanup. |
| Cloudflare-specific entrypoints | `src/index.js`; **no** `_worker.js`, no `wrangler.toml`, no `workerd`, no `miniflare` separate | `_worker.js` not found. `miniflare` only transitive. | Conditional removal as above. |
| `.opencode/` | Prohibited. May mention Cloudflare; not scanned for modification. | Unknown | **Never touch.** |

**Not safe to remove merely because names say Cloudflare.** `src/index.js` +
`admin/config.yml` references + deployed worker make verification necessary.

---

## 5. Migration plan (requires explicit permission per phase)

### Phase 0 — inventory (read-only; can proceed with permission)
1. Confirm no CI workflow calls `npm run test:workers`, `npm run dev`,
   `npm run deploy`, `npm run start`, `npx wrangler`, `wrangler`. GitHub
   Actions/Vercel CI/other scripts; shell history not authoritative.
2. Confirm external consumers of `https://420beans-auth…workers.dev`
   (Decap `base_url`, GitHub OAuth app callbacks, GitLab OAuth app callbacks,
   other sites, Cloudflare worker `wrangler` deployment). Do not print secrets.
3. Confirm Cloudflare worker `420beans-auth` live status + last deploy + who
   owns it. Decide retire vs keep **separate** Cloudflare worker even if repo
   no longer carries it; don't remove source for an independently deployed
   worker.
4. Confirm `admin/config.yml` truly unused; check `/admin`, `/admin.html`,
   `/admin/config.yml`, legacy CMS URLs; check `site_url`, `base_url`, `repo`,
   `branch` are irrelevant. 
5. Snapshot `package.json`, `package-lock`, `vercel.json`, `.gitignore`,
   `.vscode`, `.gitignore`. Record current `git` branch + clean tree. Backup.

### Phase 1 — deployment process first (no file removal yet)
1. Merge flow: GitHub `main` source of truth; `improve/stage3-6` **PR into
   `main`**; preview branch + `Vercel Preview`; checks `npm ci`, `npm test`,
   `npm run check:encoding`, Playwright smoke, `vercel build` on remote.
2. Set per Preview/Production **`SITE_URL`**, confirm `SUPABASE_*`,
   `STRIPE_*`, `ADMIN_*`, `GEMINI`, `GROQ`, `OPENROUTER`, and any other
   already-used vars per target; no values in repo/chat. **Not done.**
3. Verify Vercel `productionBranch=main`, no CLI production shadow deploys;
   cancel/migrate manual `vercel --prod` convention. `git push`, `merge`,
   `vercel deploy`, `request_promote` only with separate explicit permission.
4. Confirm remote `main`, local `main`, `improve/stage3-6`, Vercel deployment
   SHA, GitHub latest commit all match; no uncommitted changes. Remote `main`
   was **ahead** at read-only time; reconcile, don't reset. Production `main`
   currently at remote `049b6de`, not this branch. 
5. Re-run checks on preview + production + article + products + checkout
   *test* (no real orders). Sitemap + canonical `SITE_URL`, robots, 301.
6. Confirm currently protected `admin`, auth, checkout, webhook, `.opencode`
   untouched; no secrets in logs or commits. 

### Phase 2 — remove Cloudflare repo remnants (separate commit/branch; verified)
Only after Phase 0 proves nothing needs them:

```bash
git rm wrangler.jsonc
git rm src/index.js            # only if no independently used OAuth worker
git rm vitest.config.js        # only if test:workers no longer exists
git rm admin/config.yml admin/config.yml.txt  # only if legacy CMS retired
```

`package.json` proposed replacements:

```json
{
  "scripts": {
    "test": "…keep…",
    "test:watch": "…keep…",
    "check:encoding": "…keep…",
    "check:publish": "…keep…",
    "test:e2e": "…keep…",
    "demo": "…keep…",
    "test:demo": "…keep…"
  }
}
```

Remove `deploy`, `dev`, `start`, `test:workers` (or repoint `dev` → `vercel
dev` after verification; don't repoint `deploy` to production deployment).
Remove `wrangler`, `@cloudflare/vitest-pool-workers`. Keep `vitest`, `stripe`,
`@supabase/supabase-js`. Run `npm install`, `npm test`, `npm run
check:encoding`, `npm run test:e2e`, `git grep`. `npm run test:workers`
must not remain in CI if removed. 

```bash
# then regenerate lock:
npm install
```

### Rollback
- `git revert` the cleanup commit; `git checkout <snapshot> -- wrangler.jsonc
  src/index.js …`; restore `package.json` + `package-lock.json`; `npm
  install`. 
- Re-add policy/env on Cloudflare/Decap **only if it existed**; nothing in
  this plan has been removed or restored. 
- Vercel rollback: `request_rollback` to previously verified production
  deployment **only with explicit permission**; revert Git commit + redeploy;
  verify domains + env + `main`. No production change has been made. 

---

## 6. Recommended GitHub/Vercel `CI` (not added)

```yaml
# .github/workflows/ci.yml — template only
name: CI
on:
  pull_request:
  push:
    branches: [main]
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 24, cache: npm }
      - run: npm ci
      - run: npm test
      - run: npm run check:encoding
      - run: npm run test:e2e   # after appropriate local/staging env
```

- No secrets in repo. `Vercel` env holds runtime secrets. `Vercel Git`
  previews + production are separate from GitHub checks. 

---

## 7. Requires my decision / still not done

1. **Permission to push `improve/stage3-6`, open PR / merge to `main`,
   production deploy** — not granted. No remote branch. 
2. **Reconcile `main`** `8443f1f` local / `049b6de` remote / `C:\420beans-
   integration` uncommitted; preserve all. 
3. **Which base contains the existing SEO `impl/autonomous-completion`
   commits** `79bd8d4`, `c4af9cd`, remote `c4af9cd`; rebase/merge order. 
4. **Cloudflare `420beans-auth` worker** live status + consumers; **Decap
   `admin/config.yml`** legacy status; **`src/index.js`** not assumed safe
   delete. 
5. **Package `dev/deploy/start`** consumers. 
6. **`SITE_URL`** explicit setting + real production domain; currently
   fallback `https://420beans.vercel.app`. 
7. **Vercel `build` local** needs `project_settings_required`; can't pull
   secrets. Remote `vercel build` on preview needs permission. 
8. **Production Stripe key** currently absent in production listing; live
   payments blocked; don't change. 
9. **Verify CLI `blog-admin.mjs`, admin auth, RLS** per Стъпки 5/6 before
   production. 
