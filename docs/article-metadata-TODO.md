# Article metadata TODO — корица, категория, автор (подготовка)

Този документ НЕ публикува нищо. Той изброява полетата, нужните стойности и
процеса. Където няма потвърден факт, стойността е **ПОПЪЛНИ**.

## Полета

| Поле (API) | Какво е | Каква стойност трябва | Показва ли се |
|---|---|---|---|
| `cover_image_url` | URL на корицата (http(s):// или относително `/images/…`, 1–1000 знака) | **ПОПЪЛНИ** — URL към съществуващо изображение (напр. файл, вече качен в Supabase Storage, или съществуващо в `/images/`); НЕ измисляй изображение | Ако е попълнено: hero на статията (`.blog-cover`), корица на картата, `og:image`/`twitter:image` и JSON-LD `image`, освен ако `og_image_url` не е зададено |
| `cover_alt` | Алт текст на корицата, 1–200 знака | **ПОПЪЛНИ** — описание на това, което наистина е на снимката (не рекламен текст); празно → заглавието се ползва като alt | `alt` на `#cover` и на корицата на картата |
| `category` | Категория, 1–80 знака | **ПОПЪЛНИ** — избери съществуваща стойност, не създавай факт (провери какви категории има: `GET /api/posts?…`, поле `category`, и `list="category-list"` в админа) | `.post-cat` на картата, `.blog-meta` на статията, `.related-meta` |
| `author_name` | Име на автора, 1–120 знака | **ПОПЪЛНИ** — реално име на човек или организация, което е одобрило текста; НЕ измисляй авторство | `.blog-meta`, `.post-meta`, JSON-LD `author` (`Person`, ако е попълнено; иначе `Organization` „420 Beans“) |
| `og_image_url` | Отделно изображение за споделяне, 1–1000 знака (празно/NULL → се използва `cover_image_url`; невалидно → `og_image_url` се празни) | **ПОПЪЛНИ** (по желание) — URL към съществуващо изображение, подходящо за социални мрежи; иначе се ползва корицата, после стандартното изображение на сайта | `og:image` + `twitter:image` (с приоритет пред `cover_image_url`); ако няма нито едно от двете — стандартното `DEFAULT_OG_IMAGE` на сайта |

Други вече поддържани SEO полета (не са предмет на тази стъпка, но са в същата
схема): `seo_title`, `seo_description`, `tags`, `translation_group_id`, `slug`,
`excerpt`, `published_at`, `scheduled_at`, `status`, `locale`.

## Коя корица е fallback

Без `cover_image_url` картата в блога и статията показват **fallback блок**
(без счупена картинка): категорията или „420 Beans“. Сървърно-рендерираните
страници (Стъпка 5) трябва да запазят същото поведение.

## Как се публикува през съществуващия безопасен процес

Единственият одобрен канал е съществуващият CMS (`/admin`, защитен, **не се
пипа**) или CLI **`scripts/blog-admin.mjs`** (**не се изпълнява от тази задача**;
процесът е описан в `docs/BLOG_MANAGEMENT.md`, „Safe publish flow“).

### Скелет за JSON payload (стойностите са ПОПЪЛНИ, файлът НЕ е публикуван)

```json
{
  "title": "ПОПЪЛНИ",
  "slug": "ПОПЪЛНИ",
  "locale": "bg",
  "excerpt": "ПОПЪЛНИ",
  "content": "ПОПЪЛНИ",
  "cover_image_url": "ПОПЪЛНИ",
  "cover_alt": "ПОПЪЛНИ",
  "category": "ПОПЪЛНИ",
  "author_name": "ПОПЪЛНИ",
  "og_image_url": "ПОПЪЛНИ",
  "tags": [],
  "seo_title": "ПОПЪЛНИ",
  "seo_description": "ПОПЪЛНИ",
  "status": "draft"
}
```

### Порядък

1. Провери дубликати: `node scripts/blog-admin.mjs duplicates --title "…" --locale bg`
2. Създай **draft**: `node scripts/blog-admin.mjs create --file article.json`
   (POST създава само чернови; полетата по-горе се приемат; неизпълнено ПОПЪЛНИ
   не е факт).
3. Допълни метаданни: `node scripts/blog-admin.mjs update --id <uuid> --file patch.json`
   с `{ "cover_image_url": "…", "cover_alt": "…", "category": "…", "author_name": "…", "og_image_url": "…" }`.
4. Публикувай: `node scripts/blog-admin.mjs publish --id <uuid>`
   **само след одобрение** и само ако автентикацията е налична.
5. Провери: `node scripts/blog-admin.mjs get --id <uuid>` и
   `GET /api/posts?slug=…&locale=bg`.

### Автентикация (както е реално в кода, 2026-12-10)

- CLI използва `BLOG_ADMIN_TOKEN` (bearer) или `BLOG_ADMIN_PASSWORD`, които се
  задават **само в средата на терминала**, никога в чат или commit. Не се
  печатат тайни. `BLOG_BASE_URL` по подразбиране е production — за подготовка
  посочи локален/staging адрес.
- Описаният в `docs/BLOG_MANAGEMENT.md` `/api/admin-login` + HMAC поток е
  **съвместим** за чернови (`create`, `update` без промяна на статуса).
- **Чувствителните действия** (`publish`, `schedule`, `archive`, `unpublish`,
  `restore`, `soft_delete`, `revision_restore`, `ai_draft_approval`) изискват
  `mode: 'supabase-auth'` + активен админ от `admin_users` с роля `owner` /
  `editor` (и за `publish` съответно `publish` право). HMAC сесията
  (`hmac-compat`) НЕ има проверен actor/role и тези действия ще върнат 403.
  За човек — чрез защитения админ панел с Supabase Auth; за CLI — с
  `BLOG_ADMIN_TOKEN`, съдържащ валиден Supabase JWT на оторизиран админ.
- Тези условия за auth не могат да се заобиколят от тази подготовка; нужно е
  отделно решение и разрешение (Стъпка 6).

### Известни пропуски в документацията (не са променени)

- Списъкът „JSON file fields“ в `scripts/blog-admin.mjs` (`usage()`) не изброява
  `cover_alt`, `category`, `author_name`, `og_image_url`, макар API-то да ги
  приема. `scripts/blog-admin.mjs` е защитен и не е редактиран.
- `docs/BLOG_MANAGEMENT.md` описва HMAC `/api/admin-login` поток, който
  не стига за `publish` без Supabase Auth (виж по-горе).

## Какво остава на човека

- Избор на реална корица, нейният текст на `cover_alt`, категория, автор,
  отделно OG изображение — всичко със стойност **ПОПЪЛНИ** тук НЕ е взето като
  факт.
- Качване на изображението, ако няма готово URL.
- Одобрение за публикуване и автентикация.
