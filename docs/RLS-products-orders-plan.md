# RLS для `products` и `orders` — READ-ONLY одит + план за миграция

> **Статус:** подготовка само. **Нищо не е изпълнено.** Не е включван RLS, не
> са променяни policies, roles, grants, auth или данни. Няма достъп до
> production Supabase (`qgqgxlzrvltzmtpnldfx`); `supabase-staging` MCP сочи
> отделен staging проект без `products` / `orders`. Всички неизвестни по-долу
> означават „не мога да проверя“, не „няма“.
>
> Одитиран код: `api/products.js`, `api/checkout.js`, `api/webhook.js`,
> `api/order-status.js`, `api/admin.js`, `api/posts.js`, `lib/blog-workflow.js`,
> `docs/BLOG_MANAGEMENT.md`, `docs/schema-proposal-blog-cms.sql`, frontend
> `script.js`, `product.html`, `admin/index.html`, `.env` *имена* (без стойности).

---

## 1. Текущо състояние

### Products — кое е доказано от кода

- `api/products.js` използва `SUPABASE_SERVICE_KEY`, чете `products` с
  `.select('*')`, но връща към клиента само избрани полета (`mapSupabaseRow`);
  ако Supabase липсва/греши има `products.json` fallback в `api/products.js`
  (за production се проверява отделно; **не се променя тук**).
- `api/checkout.js` чете продукти и **цени от Supabase**, не от клиента:
  ```sql
  select id, name, description, price, price_500, price_1000, image_url
  from public.products where id in (...)
  ```
  `price`, `price_500`, `price_1000` се очакват в **cents**. Единственият
  локален `products.json` път се взима само ако няма `SUPABASE_URL` +
  `SUPABASE_SERVICE_KEY`. Изискването за production е това условие да е
  невярно и Supabase грешки да не падат тихо към локални продукти.
- Видимите публични полета в рендера на магазина: `id`, `category`, `badge`,
  `image` / `image_url`, `price`, `price_500`, `price_1000`, `roast`,
  `stripeLink`, `en`, `bg`. Точната DB schema **не е инспектирана**.
- Frontend `script.js` + `product.html` взимат продукти само през `/api/products`.
- `SUPABASE_SERVICE_KEY` се ползва **само server-side**; не е видян в
  frontend. `api/blog-auth-config.js` (защитен, непроменен) излага само
  Supabase `SUPABASE_ANON_KEY` за CMS login; `anon` key не дава права без
  правилни policies.

### Products — кое е неизвестно (нужен read-only SQL)

- Дали `RLS_ENABLED` (`pg_class.relrowsecurity`) за `public.products`.
- Съществуващи `pg_policies`: имена, roles, `cmd`, `qual`, `with_check`,
  `permissive`. **Ако има `USING (true)` / `WITH CHECK (true)` за
  `anon`/`authenticated`/`PUBLIC`, всяка добавка без премахване на тези
  policies е безсмислена** (Postgres OR-ва permissive policies).
- `GRANT` нива към `anon`, `authenticated`, `service_role`, table owner.
- Точни имена на колоните (в частност `image_url` vs `image`, `description`
  vs `name_bg`, наличност/active/published флаг, `created_at`/`updated_at`,
  `stripe_link` vs `stripeLink`, `price` мащаба).
- Дали други приложения четят `products` с `anon`.
- Дали `service_role` се ползва само в защитени сървърни контексти.

### Orders — кое е доказано от кода

- Единствените потоци в repo са **server-side service key**:
  - `api/webhook.js` (Stripe webhook): `INSERT` `stripe_session_id`,
    `customer_email`, `total`, `status='paid'`, `items`, плюс `SELECT id`
    за идемпотентност; `UNIQUE` нарушение `23505` се тълкува като дубликат.
  - `api/admin.js` `orders.list` (защитен admin verify): `SELECT *`, `ORDER
    BY created_at`, `LIMIT 200`; `orders.setStatus` (защитен): `UPDATE
    status`, `WHERE id`. `ORDER_STATUSES` проверка на стойността.
  - `api/order-status.js`: `SELECT status, stripe_session_id` `WHERE
    stripe_session_id = ?`, `maybeSingle`; връща `{status, confirmed}`;
    при грешка `{status:'pending', confirmed:false}`; rate-limited. **Не
    връща** customer_email / items / total. (Както е в `api/order-status.js`,
    непроменен.)
  - `api/checkout.js` **не** пише `orders`; създава Stripe Checkout Session;
    плащането/поръчката се записва от `api/webhook.js`.
- `webhook.js` проверява Stripe подписа; повторни event-и са идемпотентни;
  `orders` insert error `500` → Stripe retry; `23505` се приема.
- **Няма клиентска authentication** в checkout потока. Няма `user_id` /
  `customer_id`, няма свързване на поръчка към Supabase user. Не може
  да се направи смислено `authenticated user reads only own orders`
  без схемна и auth промяна (Стъпка 6 + отделно решение).
- `status` стойностите, използвани от app кода: `paid` при insert;
  `ORDER_STATUSES` за admin update; точни DB `CHECK`/defaults/triggers не
  са видени. `order-status` сравнява `status` с `'paid'`.

### Orders — кое е неизвестно

- RLS enabled? Съществуващи policies + `permissive` + roles + `qual`/
  `with_check`. `GRANT` нива към `anon`/`authenticated`/`service_role`.
- Пълна schema: точен `id` тип, `created_at`, `items` формат, `total`
  мащаба, `UNIQUE(stripe_session_id)`, `CHECK(status…)`, FK-ове.
- Дали `stripe_session_id` е уникален в production.
- Дали други consumers четят/пишат `orders` с `anon`.

---

## 2. Установени потенциални проблеми (не потвърдени срещу production)

1. Ако `products` RLS е OFF → `anon` може да чете **всички колони**, не само
   публичните за магазина, ако `GRANT SELECT` е наличен; дали е наличен не е
   проверено.
2. Ако `orders` RLS е OFF или има permissive `USING (true)` → `anon` може да
   чете **чужди поръчки + PII (`customer_email`, `items`, `total`)** и дори
   да пише/променя, ако и `GRANT` е широк.
3. Ако в `products` има permissive policy за `INSERT/UPDATE/DELETE` към
   непривилегировани roles → риск за подмяна на цени или каталог. App
   потоките не изискват такива policies.
4. `api/order-status.js` разкрива минимален статус на който/която знае
   `stripe_session_id`; това е текущото изискване на checkout страницата,
   но **не е доказано, че session id-то не е единствена защита**. Нужен е
   separate решение.
5. `service_role` key е широко ползван; едно изтичане байпасва RLS. RLS не
   заменя защитата на secrets и least-privilege сървърни процеси.

---

## 3. Предложени policies

### `public.products`

Минимум за текущия app код: **public read-only; само сървър/admin пишат.**

```sql
-- Публично четене (само SELECT). Първо се премахват/преправят потвърдени
-- permissive policies; иначе те го правят по-широко.
CREATE POLICY products_public_read
  ON public.products
  FOR SELECT
  TO anon, authenticated
  USING (true);
```

- Ако има `active`/`published`/`is_active` колона, замени `USING (true)` с
  `USING (<column> = true)` **след като е потвърдено името**. Не е гадаено.
- **Column-level минимизация (препоръчително):** RLS е row-level; за да се
  ограничат *колоните*, `REVOKE SELECT ON public.products FROM anon,
  authenticated; GRANT SELECT (<точно изброени публични колони>) ON
  public.products TO anon, authenticated;`. Списъкът изисква реална schema.
  (Дори при `USING (true)`, липсата на `SELECT` grant за колона я блокира.)
- **Без `INSERT`, `UPDATE`, `DELETE`, `ALL` policies** за `anon` /
  `authenticated`. Записва през `service_role` server-side admin API;
  `service_role` обикновено bypass-ва RLS, но пази secrets и least-privilege.
- Admin products CRUD чрез `/api/admin` `image.*`, `products.*` (защитен;
  HMAC/Supabase verify; `requireRole`-style роли не са приложени тук —
  виж Стъпка 6) изисква `service_role`, не клиентски ключове.

### `public.orders`

Минимум за текущия app код: **без нищо за `anon` / `authenticated`.**

```sql
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.orders FROM anon;
REVOKE ALL ON TABLE public.orders FROM authenticated;

-- НЕ се създава SELECT policy за anon/authenticated.
-- `order-status` и `admin.orders.*` работят със service_role server-side.
```

- **Няма per-client SELECT**: няма проверен `user_id`/`customer_id`;
  „клиент чете собствените си поръчки“ изисква отделна схема + auth
  (Стъпка 6), не се измисля `user_id`.
- `INSERT` на поръчки идва от Stripe webhook `service_role`; `UPDATE
  status`, `SELECT` за администратор — `service_role` + защитени admin API
  checks; `DELETE` не се налага.
- Ако `service_role` не bypass-ва или има `REVOKE`, нужни са изрични
  server-only grants; провери, не предполагай.

---

## 4. SQL migration — чернова (НЕ ИЗПЪЛНЯВАЙ)

Виж **`docs/RLS-products-orders-migration.draft.sql`**. Това **не е готова
миграция**. Тя има предположение само за `products_public_read`, не дропва
непознати policies и не прави гадания за схема.

**Първо** на production, read-only, снимка на текущото състояние + backup;
**само после**, със списък на потвърдените policies, подготви финална миграция
с `DROP POLICY "точно-име" ON ...` / преименуване / промяна на съществуващите
policies вместо сляпо добавяне. Пусни на staging, пусни storefront + checkout
+ admin smoke, и само тогава — отделно разрешение — production.

### Read-only preflight (само извличане; без `SELECT pg_get_policydef` в
чат, за да не изнесем нищо чувствително)

```sql
-- RLS status
SELECT n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname='public' AND c.relname IN ('products','orders');

-- Existing policies
SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname='public' AND tablename IN ('products','orders')
ORDER BY tablename, policyname;

-- Grants
SELECT table_name, grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema='public' AND table_name IN ('products','orders')
ORDER BY table_name, grantee, privilege_type;

SELECT table_name, grantee, column_name, privilege_type
FROM information_schema.role_column_grants
WHERE table_schema='public' AND table_name IN ('products','orders')
ORDER BY table_name, grantee, column_name;

-- Schema
SELECT table_name, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema='public' AND table_name IN ('products','orders')
ORDER BY table_name, ordinal_position;

-- Constraints / triggers
SELECT conrelid::regclass AS table_name, conname, contype, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid::regclass::text IN ('public.products','public.orders');
SELECT event_object_table, trigger_name, event_manipulation, action_statement
FROM information_schema.triggers
WHERE trigger_schema='public' AND event_object_table IN ('products','orders');
```

---

## 5. Plan за rollback

1. Преди миграция: `pg_dump` backup + снимка от preflight (policies, grants,
   `relrowsecurity`, `relforcerowsecurity`), взета на production read-only;
   **не** се записва в repo и не се извежда пълното съдържание на `orders`.
2. Миграцията е обратима:
   - `DROP POLICY products_public_read ON public.products;`
   - `ALTER TABLE public.orders DISABLE ROW LEVEL SECURITY;` и
     `GRANT`-овете, премахнати от тази миграция, се възстановяват от
     snapshot; `REVOKE`-овете трябва да се revert-нат с `GRANT`, не
     оставяни при DISABLE.
   - За `products`, `DROP POLICY` + `ALTER TABLE public.products DISABLE
     ROW LEVEL SECURITY;` само ако се възстанови и предишното състояние.
3. **Никога не се премахват потвърдени по-рано policies без техния
   текст в backup.** Неизвестни policies не се трогат.
4. Emergency rollback `DISABLE ROW LEVEL SECURITY` = връщане към *по-широк*
   достъп; само при инцидент + разрешение, последвано от реконструкция.

---

## 6. Последствия за магазина и checkout

### Products RLS
- Публичен каталог `/api/products` е server-side `service_role`; ако
  `service_role` има нужните grants, `products_public_read` не е задължителна
  за този поток, но затваря пряк `anon` достъп. Дори RLS enabled + permissive
  policy да съществува, `REVOKE` + точни `GRANT` определят реалния достъп.
- Необходимите колони за render + checkout: `id`, `name`, `description`,
  `price`, `price_500`, `price_1000`, `image_url` (+ `image`, `name_en`,
  `name_bg`, `description_en`, `description_bg`, `region*`, `process*`,
  `category`, `badge`, `roast`, `stripe_link`, `translation` само ако
  app/sitemap ги ползва; потвърди). `sitemap` търси `id`, `updated_at`,
  `published_at`, ако присъстват. Липса на `SELECT` grant → checkout
  `error`, не тихо fallback; потвърди преди rollout.
- Admin CMS писане зависи изцяло от `service_role`, не от клиентски
  policies.

### Checkout / Stripe
- `api/checkout.js` (непроменен): reads price server-side; `service_role`;
  `unit_amount`; `currency:'eur'`; `price_500`/`price_1000` fallback
  (`price*2` / `price*4`) в `getUnitAmount`, ако DB стойност липсва —
  това *вече е в кода*; за по-строго „без измислени цени“ трябва отделно
  решение + проверка на реалните DB стойности. `unitAmount` = 0 → error.
- **Orders** RLS не влияе на checkout insertion освен ако `service_role`
  изисква grants. `stripe_session_id` `UNIQUE` в DB е критичен за
  идемпотентност; потвърди.
- `order-status` остава минимален; не връща PII. `session_id` формат +
  rate limit вече проверени в кода; RLS за `anon` не се използва.
- Webhook (`api/webhook.js`, непроменен): Stripe signature; `orders`
  insert/read; `UNIQUE` `23505`; retries; RLS policy *не* трябва да се
  добавя за `anon`.

### Tests, които да минат след разрешено production/staging прилагане
`npm test` + `npm run check:encoding`; staging smoke: каталог (en/bg,
цени), 250/500/1000g checkout с **test Stripe**, webhook test event +
дубликат, `order-status`, admin `orders.list`, `orders.setStatus`, products
CRUD + image upload; `anon` (с test key, не service) `select` на `products`
разрешено само за публичните колони; `anon` `orders` **отказано**;
checkout при липса на продукт/цена → error; никакъв локален fallback в
production. **Не изпълнявай реални поръчки.**
