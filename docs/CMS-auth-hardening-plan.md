# Authentication + CMS protection — READ-ONLY одит + технически план

> **Статус:** задача за отделен review. **Нищо не е променено.** Не са
> пипани `admin/index.html`, `api/blog-auth-config.js`, `api/blog-auth-me.js`,
> `scripts/blog-admin.mjs`, `.opencode/`, production authentication, roles,
> RLS, secrets или environment variables. Няма достъп до production Supabase
> проекта (`qgqgxlzrvltzmtpnldfx`); `supabase-staging` MCP сочи staging.
> Production **не може да се отбележи като потвърдено** — само кодът в repo
> + `docs/schema-proposal-blog-cms.sql` + git history са проверени.
> Защитените `admin/index.html`, `api/blog-auth-*` са *четени*, не редактирани.

---

## 1. Какво вече е вътрешно верно

- Скритата `/admin` страница **не е защита**. Всички `/api/admin*`,
  `/api/posts`, `/api/sources`, `/api/admin-login` проверяват auth сървърно
  (виж §4); URL знание не е достатъчно. Потребител без валиден bearer
  получава 401/403.
- **Не се разчита само на client-side проверки.** `togglePostStatus` в admin
  проверява `sessionStorage`, но сървърът отново проверява; коментарът в кода
  го казва. Сървърните `requireRole` + `verifyAdminAuth` са истинската защита.
- **Content safety**: `blog-render.js` escape-ва всичко; raw HTML от API не
  се рендира; URL scheme allowlist; `api/posts.js` `sanitizeText` /
  `sanitizeRichContent`, `isSafeUrl`, `hasDangerousContent`, `validateBlogFields`;
  404 noindex; SSR canonical; XSS тестове.
- **Rendering** `renderArticlePage` + `renderContent` не inject-ват HTML.

---

## 2. Checklist по 10-те изисквания

| # | Изискване | Намерено (от кода) | Оценка |
|---|---|---|---|
| 1 | **Supabase Auth** | Admin `#blog-auth` използва `window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, …)`. `cfg` идва от `GET /api/blog-auth-config` (защитен; връща само `SUPABASE_URL` + `SUPABASE_ANON_KEY`, не service key; „празно ако не е зададено“ `503`). `supabaseAnonKey` в frontend е нормално, ако RLS е правилно. `email + password` → `supabase.auth.signInWithPassword`. Сървърът верифицира access token с `supabaseSrv.auth.getUser(token)`, не клиентски. `supabase-staging` MCP таблицата `admin_users` не е production. | ✅ реално | **production активно? не е потвърдено** |
| 2 | **`persistSession`** | `auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'beans_blog_supabase_auth' }`. `sessionStorage` копия `supabase_access_token` + legacy `admin_token`. | ✅ `persistSession=true` | **риск:** дублиран токен в sessionStorage; `localStorage` vs sessionStorage; `storageKey`. `sessionStorage` остарява; `getBlogAccessToken` чете първо `sb.auth.getSession()`, после `sessionStorage`. |
| 3 | **Refresh token поведение** | `autoRefreshToken=true`. `getBlogAccessToken()` взима `session.access_token` от `getSession()`, което ще е refresh-нато; **но** `sessionStorage.getItem('supabase_access_token')` е fallback, ако session е `null` / `tok` е празно, и може да върне остарял access token; сървърът ще го отхвърли, но client check `togglePostStatus` гледа само presence. Logout `sb.auth.signOut()` + `sessionStorage` чистене. `onAuthStateChange` не е потвърдено. | 🟡 частично | **да се потвърди `SIGNED_OUT`, `TOKEN_REFRESHED`, `SIGNED_IN`; премахни sessionStorage mirror; login refresh-token rotation.** |
| 4 | **`blog-admin.mjs`** | `scripts/blog-admin.mjs` (защитен; само четен). `BLOG_ADMIN_TOKEN` *или* `BLOG_ADMIN_PASSWORD`; password → `POST /api/admin-login` → HMAC token; `Authorization: Bearer`. `create` → POST draft; `update`; `publish/unpublish/archive/restore`. Doc snippet в `docs/BLOG_MANAGEMENT.md`. **Както е кодирано днес, `blog-admin.mjs` + `/api/admin-login` HMAC достига само `hmac-compat`, а `publish`/`unpublish`/`archive`/`restore` за `api/posts.js` изискват `mode='supabase-auth'` + allowed role; `docs/BLOG_MANAGEMENT.md` е неточна.** **Не е изпълнен.** | ❌ несъвместим | **ъпдейт (защитено, отделна задача):** `BLOG_ADMIN_TOKEN` = *Supabase access token* на verified admin (не HMAC); махни `/api/admin-login` HMAC пътя; `docs/BLOG_MANAGEMENT.md` correction. |
| 5 | **Admin session** | Legacy `sessionStorage.admin_token` + `token`; `api/admin-login` `createToken()` (HMAC, `ADMIN_PASSWORD`, secret `ADMIN_SESSION_SECRET || ADMIN_PASSWORD`, 12 часа); `lib/admin-auth.js`. Supabase session separate `beans_blog_supabase_auth`. `adminApi`, `postsApi`, `sourcesApi`, `admin` general API използват `Authorization`. `logout`. | 🟡 двоен | **риск:** `hmac-compat`. Премахни legacy session изцяло след миграция. |
| 6 | **RLS за blog таблиците** | `docs/schema-proposal-blog-cms.sql` + `supabase/admin-migration.sql`. `docs/schema...` предлага `posts`, `post_sources`, `post_revisions`, `post_audit_log`, `admin_users`, `is_admin()`, `admin_has_role()`, roles `owner/editor/author/reviewer/viewer`. Policies: public read published (+ scheduled check в SQL за `scheduled_at`, **не** `status='scheduled'`!); admin reads; author draft insert; owner/editor publish/update/delete; sources; revisions; audit; admin_users self/owner. **App uses `supabaseSrv` service key** which typically bypasses RLS for public rendering + admin; direct `anon` reads rely on RLS. `supabaseAnon` list uses app `.or(status.published,scheduled-due)` + app `isPubliclyVisible`. | 🟡 schema готов | **production прилагане + policy inventory не е потвърдено.** |
| 7 | **Protected API endpoints** | `api/posts.js` GET `status=...` + `isAdmin` check; POST verify + create draft; PUT verify + `requireRole(actor, sensitive)`; DELETE `soft_delete`; revision restore `revision_restore`; preview_token `preview` + `createPreviewToken` (id-scoped, expiring); `api/sources.js` verify + requireRole; `api/admin.js` verifyAdmin + role; `api/admin-login` password + sleep + rate?; `api/blog-auth-me` (защитен; verified `admin_users`, returns only mode+role, no secrets); rateLimit on POST/PUT/DELETE `api/posts`; `render=html`, `sitemap`, `robots`, `renderRobots` are **public**; `render=html` only returns `isPubliclyVisible`. | 🟡 почти | **да се потвърди:** `api/admin.js` `requireRole`-style role checks (`verifyAdmin` returns role but callers may only check `ok`, not per-action!); HMAC removal; `api/admin-login` rate limit; `CSRF` не е засегнато (Bearer token, не cookie); `CORS` `Access-Control-Allow-Origin:*` за public, но auth се проверява. |
| 8 | **Сървърна проверка на админ права** | `resolveActor` само `supabase-auth` + `actor_role`; `requireRole(actor, action)` `ROLE_ALLOWED`; `admin_users.active`, roles; `supabaseActorFromToken` заявка `admin_users.user_id`, `role`, `active`; `render=html` public only. `isAdmin=authResult.valid` **включва `hmac-compat`** за reads; `isAdmin` не е `can(actor,...)`. | 🟡 частично | **премахни HMAC; изисквай `can()` per-action за всеки admin endpoint, не само `valid`.** |
| 9 | **Публикуване през CMS** | `admin/index.html` (защитен): create/edit/save draft, schedule, publish/unpublish `togglePostStatus`, `p-status`, preview, translation, sources, revisions, audit, AI-assisted flag shown, `ai_draft_approval` reserved server-side. `togglePostStatus` e `confirm`. **Кои ще могат**: server `publish` → `owner`/`editor` (по `ROLE_ALLOWED`); `schedule` → `owner`/`editor`; `author` can create/update but **not publish**; `reviewer` no writes; `viewer` read. `author` content on published? По текущия `api/posts.js`, HMAC може да редактира published без status change; Supabase author `ROLE_ALLOWED.update` + DB policy `Owner editor publish` update for `owner/editor`, `Authors+ write posts` insert only. **Да се потвърди RLS + server `update` requireRole за `update`, което днес се изисква само за sensitive.** | 🟡 частично | **да се стегне server check `update` per role; verify real CMS login + publish on staging.** |
| 10 | **AI workflow** | В `api/posts.js`: `ai_assisted=false`, `ai_metadata={}` със коментар „AI workflow is separate; never auto-publish“. `ai_draft_approval`, `ai_assisted` roles reserved. `docs/BLOG_MANAGEMENT.md` документира OpenCode + `scripts/blog-admin.mjs`, не auto-publish. Separate `feature/blog-cms-ai-workflow` worktree не е merge-нат; `scripts/blog-admin.mjs` не е в него. **Не е наличен в текущия `/admin`.** | 🔴 неактивен | **Ако се активира:** AI създава само draft; `ai_draft_approval` + `publish` от owner/editor; `ai_metadata` sanitized; prompt injection защита; audit; no secrets in logs.** |

---

## 3. Установени уязвимости / проблеми (приоритет)

1. **`hmac-compat` е жив в `api/posts.js` и `api/admin.js`.** Един
   `ADMIN_PASSWORD` (или валиден HMAC token) е достатъчен за admin login;
   `hmac-compat` actor няма `actor_id`/`actor_role`. В `api/admin.js`
   `verifyAdmin()==ok` отваря admin действия; това **не е** проверка на
   администраторски права, а проверка на споделена парола. `api/posts.js`
   sensitive transitions са защитени, но **`hmac-compat` може да създава и
   редактира чернови**, а в `api/admin.js` има пълен admin. Това противоречи
   на изискването за надеждна автентикация и защита без заместник HMAC.
2. **`verifyAdminAuth` в `api/posts.js`: `isAdmin=authResult.valid`, а не
   `can(actor, action)`.** Дори `supabase-auth` viewer/reviewer може да чете
   admin lists / drafts; частните действия после проверяват role, но GET admin
   reads не го правят еднакво. Потвърди минималните роли за четене.
3. **`api/admin.js` може би изисква само `ok`, не `role`.** `verifyAdmin`
   връща `role` за Supabase, но callers проверяват `auth.ok`. Трябва
   `requireRole` per `orders.list`, `orders.setStatus`, `products.*`,
   `image.*`, `content.*`, etc. **Не може да се предполага.**
4. **`update` на `api/posts.js` е sensitive само при `actionName` или
   status change.** `hmac-compat` може да редактира съдържанието на
   published article. За verified Supabase auth, трябва `requireRole(actor,
   'update')`. DB policy `Owner editor publish` блокира `author`, ако RLS е
   включено, но **app layer** трябва да го прави и без RLS.
5. **`sessionStorage` копия на token-и.** `admin_token`, `supabase_access_token`,
   `beans_blog_supabase_auth`; `getBlogAccessToken` sessionStorage fallback;
   `adminApi` ползва legacy `token`. Не са `httpOnly` (JS admin трябва token),
   но `sessionStorage` + XSS в admin = кражба; пълният CSP + renderer escape
   помагат. Намали броя и времето.
6. **`docs/BLOG_MANAGEMENT.md` е неточно** за `/api/admin-login` HMAC
   publishing; CLI usage **не може** да publish без Supabase JWT.
7. **Липсват `cover_alt`, `category`, `author_name`, `og_image_url`** в
   защитения admin editor, макар API да ги приема (виж
   `docs/article-metadata-TODO.md`). Не е auth проблем, но Стъпка 2/4
   не може да се приключи от CMS.
8. **RLS production не е потвърдено.** `docs/schema-proposal-blog-cms.sql`
   не е достатъчно; трябва `pg_policies`, `relrowsecurity`, grants, applied
   migrations, `admin_users` ролите. Не се допуска „RLS включено“.
9. **Sitemap/render reads** `SUPABASE_SERVICE_KEY || SUPABASE_ANON_KEY` за
   sitemap `fetchPublicPosts`, но render `supabaseAnon`. Провери RLS за
   public reads; service key обикновено bypass-ва.
10. **No CSP** в `vercel.json` текущите хедъри; това не е auth hole само по
    себе си, но XSS намалява защитата на sessionStorage. Отделна препоръка.

---

## 4. Конкретни нужни промени (не са приложени)

### A. Махни HMAC compatibility

- `api/posts.js`: премахни `verifyToken`, `hmac`; `verifyAdminAuth` връща
  само `mode='supabase-auth'`; `authResult.valid = Boolean(sa)`.
- `api/admin.js`: махни `isConfigured/verifyToken`; `verifyAdmin` изисква
  Supabase Auth + active `admin_users`.
- `api/admin-login.js`: премахни; **но** този файл е отделна задача; провери
  никой не се нуждае от `/api/admin-login`. (Hobby function slot освободи.)
- `lib/admin-auth.js`: премахни `createToken`, `verifyToken`, HMAC session;
  запази само rate-limit utils ако се ползват. 
- `admin/index.html` (защитен): махни `admin_token`, `admin-login`, legacy
  `token`, `adminToken`, HMAC; `getBlogAccessToken` + `postsApi`/`sourcesApi`/
  `adminApi` използват `sb.auth.getSession().session.access_token`; `logout`
  `sb.auth.signOut()`. Не се слага токен в localStorage ръчно.
- `scripts/blog-admin.mjs` (защитен): `BLOG_ADMIN_TOKEN` = Supabase access
  token; махни `BLOG_ADMIN_PASSWORD` + `/api/admin-login`; изисквай env;
  не печатай токени. `docs/BLOG_MANAGEMENT.md` update.
- `renderRoles`: запази `owner/editor/author/reviewer/viewer`, `ROLE_ALLOWED`
  в `lib/blog-workflow.js`, но прилагай `can(actor, action)` server-side за
  **всеки** endpoint, не само sensitive PUT.

### B. Session & token handling

- `persistSession: true`, `autoRefreshToken: true`, `detectSessionInUrl:false`
  (или `true` ако се ползва magic link; не е потвърдено); `storageKey`
  уникален; **remove `sessionStorage` mirrors.**
- `getBlogAccessToken`: `const { data } = await sb.auth.getSession(); return
  data.session?.access_token || '';`; **не** fallback към sessionStorage.
- `onAuthStateChange((event, session)=>…)`. Logout `scope:'local'` (или
  `global`, по политика); `sessionStorage.clear` legacy keys.
- Admin UI convenience checks не са защита; server винаги верифицира.

### C. Per-action server checks

```js
// Sketch only. Nothing applied.
const authResult = await verifyAdminAuth();   // mode must be 'supabase-auth'
const actor = await resolveActor(authResult);

function require(action) {                    // use existing requireRole()
  const authz = requireRole(actor, action);
  if (!authz.ok) return authz;                // 403
  return null;
}
```

Mapping: POST `create_draft`, PUT `update`, `publish`, `schedule`, `archive`,
`unpublish`, `restore`, `soft_delete`, `revision_restore`,
`ai_draft_approval`, `preview`, `read_revisions`, `read_audit`, `manage_users`;
`/api/admin.js` `orders.list`, `orders.setStatus`, `products.*`, `image.*`,
`content.*` — map to `owner`/`editor` (и `service_role` гдето е server-only).
**Не се измислят нови roles**; използват се `ROLE_ALLOWED`.

### D. RLS blog tables (отделна разрешена миграция; Стъпка 5 стил)

- Пусни `docs/schema-proposal-blog-cms.sql` на staging; inventory `pg_policies`;
  коригирай `public read published` за `status='scheduled'` + `scheduled_at
  <= now()` + `deleted_at is null`, ако `isPubliclyVisible` трябва да съвпада.
- `posts` `INSERT` author draft; `UPDATE` owner/editor + app checks; `UPDATE`
  author own draft (само ако е желано; verify `created_by=auth.uid()`);
  `SELECT` admin by role + public published; `DELETE` owner/editor (или
  soft-delete); `post_sources`, `post_revisions`, `post_audit_log`, `admin_users`
  policy checks; `REVOKE` direct `anon/authenticated` writes, ако всичко минава
  през service-role API.
- **App currently uses service key for render + admin; RLS за `anon` затваря
  директен достъп, но трябва да потвърдиш app queries все още виждат нужното.**
- Никакви `USING (true)` / `WITH CHECK (true)` permissive policies за blog
  writes. `service_role` server key никога в frontend.

### E. Auditing + hardening

- `recordAudit`, `recordRevision`, `post_audit_log`, `post_revisions` already
  present; verify server `actor_id`, `actor_role`, `from_status`, `to_status`,
  `metadata`, `request_id`. Never log secrets/content PII.
- `rateLimit` verify keyed user/IP; `/api/admin-login` removed; admin APIs
  rate-limited; `render=html` public cache safe.
- `sanitizeRichContent`, `renderer` escape + URL checks stay; `CSP` separate
  step. `X-Frame-Options`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`
  in `vercel.json` already present; **CSP not added here.**
- **2FA / password policy / session invalidation / invite flow** are Supabase
  Auth settings, not repo changes; verify in dashboard; no production changes
  without approval.

---

## 5. AI workflow (ако се пусне)

1. AI agent създава **draft** only (`status=draft`, `ai_assisted=true`,
   `ai_metadata` sanitized), не `published`.
2. `ai_draft_approval` + `publish` изискват verified `owner`/`editor`;
   `publish` никога не е auto. 
3. Source `post_sources`, citations, `hasDangerousContent`, URL allowlist;
   no API keys/secrets in prompts/logs/audit; no invented facts (author,
   prices, addresses, dates, cover, brand, availability).
4. `docs/BLOG_MANAGEMENT.md` (`scripts/blog-admin.mjs`, `docs`) update;
   **prohibited** `scripts/blog-admin.mjs`, `admin`, auth files in THIS task.

---

## 6. Steps за verify на staging (след отделно подробно одобрение)

- Unauthenticated `GET /admin`, `GET /api/posts?status=draft`, `POST /api/posts`,
  `PUT /api/posts`, `DELETE`, `/api/admin`, `/api/sources`, `/api/posts?
  action=preview_token` → 401/403.
- No-role / `viewer` / `reviewer` / `author` / `editor` / `owner` matrix per
  `ROLE_ALLOWED`. Author cannot `publish`. Reviewer cannot write. Viewer read
  minimal.
- Session: sign-in `persistSession`, reload, auto-refresh, expiry, logout,
  revocation; no stale sessionStorage token. Refresh-token rotation.
- HMAC `/api/admin-login` no longer exists; `ADMIN_PASSWORD`,
  `ADMIN_SESSION_SECRET` removed from env after migration (owner only; not in
  repo); `BLOG_ADMIN_PASSWORD` no longer used.
- Publish flow per `docs/BLOG_MANAGEMENT.md` Safe publish flow; create →
  update `cover_image_url`, `cover_alt`, `category`, `author_name`,
  `og_image_url`, `seo_*`, `excerpt`, `translation_group_id`; `publish`;
  verify `GET /blog/<slug>`, `sitemap`, `render`, audit + revision. **No
  production test articles.**
- `npm test`, `npm run check:encoding`, e2e on staging; checkout unaffected.
- RLS per `docs/RLS-products-orders-plan.md` pattern applied to blog tables on
  staging first; rollback ready. 

**Stop:** user approval + production read-only inventory + auth config review +
secrets management + which consumers (admin `admin-login`, `blog-admin`,
feature branch `feature/blog-cms-ai-workflow`, other sites) still need legacy
HMAC before any removal. Nothing here has been executed.
