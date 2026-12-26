import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const {
  STATIC_PAGES,
  postPath,
  toIsoDate,
  buildSitemapEntries,
  renderSitemap,
  xmlEscape,
  fetchPublicPosts,
  fetchPublicProducts,
  handleSitemap,
} = require("../lib/sitemap.js");
const { getSiteUrl, normalizeSiteUrl, absoluteUrl, DEFAULT_SITE_URL } = require("../lib/site-url.js");

const SITE = "https://beans.example";

function published(overrides) {
  return Object.assign(
    {
      slug: "kafe-ferma",
      locale: "bg",
      status: "published",
      published_at: "2026-11-01T10:00:00.000Z",
      updated_at: "2026-11-02T10:00:00.000Z",
      scheduled_at: null,
      deleted_at: null,
    },
    overrides
  );
}

function mockRes() {
  const res = {
    headers: {},
    statusCode: null,
    body: null,
    ended: false,
    setHeader(key, value) { res.headers[key] = value; return res; },
    status(code) { res.statusCode = code; return res; },
    send(payload) { res.body = payload; return res; },
    end(payload) { res.body = payload === undefined ? res.body : payload; res.ended = true; return res; },
  };
  return res;
}

// Minimal Supabase-shaped chain: .select().is().order().eq().limit()
function stubClient(result) {
  const chain = {
    select() { return chain; },
    is() { return chain; },
    order() { return chain; },
    eq() { return chain; },
    limit() { return Promise.resolve(result); },
  };
  return { from: () => chain };
}

const OLD_ENV = process.env;

describe("site-url: single source of truth for the public origin", () => {
  beforeEach(() => { process.env = { ...OLD_ENV }; });
  afterEach(() => { process.env = OLD_ENV; });

  it("prefers SITE_URL", () => {
    process.env.SITE_URL = "https://420beans.com";
    expect(getSiteUrl()).toBe("https://420beans.com");
  });

  it("falls back to the Vercel alias when SITE_URL is missing or blank", () => {
    delete process.env.SITE_URL;
    expect(getSiteUrl()).toBe(DEFAULT_SITE_URL);
    process.env.SITE_URL = "   ";
    expect(getSiteUrl()).toBe(DEFAULT_SITE_URL);
  });

  it("never returns a trailing slash", () => {
    process.env.SITE_URL = "https://420beans.com/";
    expect(getSiteUrl()).toBe("https://420beans.com");
  });

  it("ignores values that are not http(s) URLs", () => {
    expect(normalizeSiteUrl("javascript:alert(1)")).toBe("");
    expect(normalizeSiteUrl("not a url")).toBe("");
    expect(normalizeSiteUrl("ftp://x.example")).toBe("");
  });

  it("keeps a sub-path deployment and builds absolute URLs", () => {
    process.env.SITE_URL = "https://example.com/shop/";
    expect(getSiteUrl()).toBe("https://example.com/shop");
    expect(absoluteUrl("/blog.html")).toBe("https://example.com/shop/blog.html");
    expect(absoluteUrl("blog.html")).toBe("https://example.com/shop/blog.html");
  });

  it("treats a missing path as the root", () => {
    expect(absoluteUrl(undefined, { SITE_URL: "https://s.example" })).toBe("https://s.example/");
  });
});

describe("sitemap: public entries", () => {
  it("always lists the static pages, in order, under the configured origin", () => {
    const entries = buildSitemapEntries({ siteUrl: SITE, posts: [] });
    expect(entries.map((e) => e.loc)).toEqual(STATIC_PAGES.map((p) => SITE + p.path));
    expect(entries[0].loc).toBe(SITE + "/");
    expect(entries[0].priority).toBe("1.0");
  });

  it("adds a published article with an ISO lastmod from updated_at", () => {
    const entries = buildSitemapEntries({ siteUrl: SITE, posts: [published()] });
    const article = entries.find((e) => e.loc.includes("/blog/"));
    expect(article.loc).toBe(SITE + "/blog/kafe-ferma");
    expect(article.lastmod).toBe("2026-11-02T10:00:00.000Z");
    expect(article.priority).toBe("0.6");
  });

  it("falls back to published_at when updated_at is missing", () => {
    const entries = buildSitemapEntries({ siteUrl: SITE, posts: [published({ updated_at: null })] });
    expect(entries.find((e) => e.loc.includes("/blog/")).lastmod).toBe("2026-11-01T10:00:00.000Z");
  });

  it("omits drafts, archived, soft-deleted and future-scheduled posts", () => {
    const now = new Date("2026-12-09T00:00:00.000Z");
    const posts = [
      published({ slug: "draft", status: "draft" }),
      published({ slug: "archive", status: "archived" }),
      published({ slug: "deleted", deleted_at: "2026-11-03T00:00:00.000Z" }),
      published({ slug: "future", status: "scheduled", scheduled_at: "2027-01-01T00:00:00.000Z" }),
    ];
    const entries = buildSitemapEntries({ siteUrl: SITE, posts, now });
    expect(entries.some((e) => e.loc.includes("/blog/"))).toBe(false);
  });

  it("includes a scheduled post once it is due (same rule as the public API)", () => {
    const now = new Date("2026-12-09T00:00:00.000Z");
    const entries = buildSitemapEntries({
      siteUrl: SITE,
      now,
      posts: [published({ slug: "due", status: "scheduled", scheduled_at: "2026-12-01T00:00:00.000Z" })],
    });
    expect(entries.some((e) => e.loc === SITE + "/blog/due")).toBe(true);
  });

  it("encodes slugs and keeps the locale", () => {
    const entries = buildSitemapEntries({
      siteUrl: SITE,
      posts: [published({ slug: "kafe & chai/2", locale: "en" })],
    });
    const article = entries.find((e) => e.loc.includes("/blog/"));
    expect(article.loc).toBe(SITE + "/blog/kafe%20%26%20chai%2F2?locale=en");
    expect(article.loc).not.toContain(" ");
  });

  it("does not emit duplicates", () => {
    const entries = buildSitemapEntries({ siteUrl: SITE, posts: [published(), published(), published()] });
    expect(entries.filter((e) => e.loc.includes("/blog/"))).toHaveLength(1);
  });

  it("skips posts without a slug", () => {
    expect(postPath({ slug: "" })).toBeNull();
    expect(postPath(null)).toBeNull();
    const entries = buildSitemapEntries({ siteUrl: SITE, posts: [published({ slug: "" })] });
    expect(entries.some((e) => e.loc.includes("/blog/"))).toBe(false);
  });
});

describe("sitemap: serialization", () => {
  it("escapes XML metacharacters", () => {
    expect(xmlEscape('a & b <c> "d" \'e\'')).toBe("a &amp; b &lt;c&gt; &quot;d&quot; &apos;e&apos;");
  });

  it("ignores unparseable dates", () => {
    expect(toIsoDate("not a date")).toBe("");
    expect(toIsoDate(null)).toBe("");
    expect(toIsoDate("2026-11-01T00:00:00.000Z")).toBe("2026-11-01T00:00:00.000Z");
  });

  it("renders a well-formed document with one <url> per entry", () => {
    const entries = buildSitemapEntries({ siteUrl: SITE, posts: [published()] });
    const xml = renderSitemap(entries);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(xml.trim().endsWith("</urlset>")).toBe(true);
    expect((xml.match(/<url>/g) || []).length).toBe(entries.length);
    expect((xml.match(/<\/url>/g) || []).length).toBe(entries.length);
    expect(xml).toContain("<lastmod>2026-11-02T10:00:00.000Z</lastmod>");
    // No unescaped ampersands outside of &amp; / &lt; / &gt; / &quot; / &apos;
    expect(/&(?!(amp|lt|gt|quot|apos);)/.test(xml)).toBe(false);
  });

  it("renders an empty urlset without throwing", () => {
    const xml = renderSitemap([]);
    expect(xml).toContain("<urlset");
    expect(xml).not.toContain("<url>");
  });
});

describe("sitemap: Vercel handler", () => {
  const TEST_ANON_KEY = "test-anon-key";
  const TEST_SERVICE_KEY = "test-service-key";

  beforeEach(() => {
    process.env = {
      ...OLD_ENV,
      SITE_URL: SITE,
      SUPABASE_URL: "https://x.supabase.co",
      SUPABASE_ANON_KEY: TEST_ANON_KEY,
      SUPABASE_SERVICE_KEY: TEST_SERVICE_KEY,
    };
  });
  afterEach(() => { process.env = OLD_ENV; });

  it("returns XML content-type and cache headers", async () => {
    const res = mockRes();
    await handleSitemap({ method: "GET" }, res, { createClient: () => stubClient({ data: [], error: null }) });
    expect(res.headers["Content-Type"]).toContain("application/xml");
    expect(res.headers["Cache-Control"]).toContain("s-maxage=");
    expect(res.statusCode).toBe(200);
  });

  it("includes published articles from the API", async () => {
    const res = mockRes();
    await handleSitemap({ method: "GET" }, res, {
      createClient: () => stubClient({ data: [published()], error: null }),
    });
    expect(res.body).toContain(SITE + "/blog/kafe-ferma");
    expect(res.body).toContain("<lastmod>2026-11-02T10:00:00.000Z</lastmod>");
  });

  it("still answers 200 with the static pages when the database fails", async () => {
    const res = mockRes();
    await handleSitemap({ method: "GET" }, res, {
      createClient: () => stubClient({ data: null, error: { message: "boom" } }),
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("<loc>" + SITE + "/</loc>");
    expect(res.body).not.toContain("/blog/");
  });

  it("still answers 200 when no Supabase credentials are configured", async () => {
    delete process.env.SUPABASE_URL;
    const res = mockRes();
    await handleSitemap({ method: "GET" }, res, { createClient: () => { throw new Error("must not be called"); } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("<loc>" + SITE + "/blog.html</loc>");
  });

  it("selects only public-safe columns", async () => {
    const { POST_SELECT_FIELDS } = require("../lib/sitemap.js");
    expect(POST_SELECT_FIELDS).not.toMatch(/content|seo_|preview_token|ai_metadata/);
    const client = stubClient({ data: [], error: null });
    await fetchPublicPosts({ createClient: () => client });
    expect(POST_SELECT_FIELDS).toContain("slug");
    expect(POST_SELECT_FIELDS).toContain("updated_at");
  });
});

describe("A1.3.1 — sitemap service-role separation", () => {
  const TEST_ANON_KEY = "test-anon-key";
  const TEST_SERVICE_KEY = "test-service-key";

  beforeEach(() => {
    process.env = {
      ...OLD_ENV,
      SITE_URL: SITE,
      SUPABASE_URL: "https://x.supabase.co",
      SUPABASE_ANON_KEY: TEST_ANON_KEY,
      SUPABASE_SERVICE_KEY: TEST_SERVICE_KEY,
    };
  });
  afterEach(() => { process.env = OLD_ENV; });

  it("fetchPublicPosts uses only the anon key even when a service key exists", async () => {
    const keys = [];
    await fetchPublicPosts({
      createClient: (url, key) => {
        keys.push(key);
        return stubClient({ data: [], error: null });
      },
    });
    expect(keys).toEqual([TEST_ANON_KEY]);
    expect(keys).not.toContain(TEST_SERVICE_KEY);
  });

  it("fetchPublicProducts uses only the anon key even when a service key exists", async () => {
    const keys = [];
    await fetchPublicProducts({
      createClient: (url, key) => {
        keys.push(key);
        return stubClient({ data: [], error: null });
      },
    });
    expect(keys).toEqual([TEST_ANON_KEY]);
    expect(keys).not.toContain(TEST_SERVICE_KEY);
  });

  it("handleSitemap uses anon for both posts and products and ignores the service key", async () => {
    const keys = [];
    const res = mockRes();
    await handleSitemap({ method: "GET" }, res, {
      createClient: (url, key) => {
        keys.push(key);
        return stubClient({ data: [], error: null });
      },
    });
    expect(keys).toEqual([TEST_ANON_KEY, TEST_ANON_KEY]);
    expect(keys).not.toContain(TEST_SERVICE_KEY);
    expect(res.statusCode).toBe(200);
  });

  it("missing anon key does not create a service-role client and degrades safely", async () => {
    delete process.env.SUPABASE_ANON_KEY;
    const createSpy = vi.fn(() => {
      throw new Error("must not create a client");
    });
    expect(await fetchPublicPosts({ createClient: createSpy })).toEqual([]);
    expect(await fetchPublicProducts({ createClient: createSpy })).toEqual([]);
    const res = mockRes();
    await handleSitemap({ method: "GET" }, res, { createClient: createSpy });

    expect(createSpy).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("<loc>" + SITE + "/</loc>");
    expect(res.body).toContain("<loc>" + SITE + "/blog.html</loc>");
    expect(res.body).not.toContain("/blog/kafe-ferma");
  });
});

describe("sitemap — products", () => {
  it("includes real product pages at /product.html?id= with real lastmod", () => {
    const entries = buildSitemapEntries({
      siteUrl: SITE,
      products: [{ id: "p 1", updated_at: "2026-11-30T12:00:00Z" }],
    });
    const product = entries.find((e) => e.loc.includes("/product.html?id="));
    expect(product).toBeTruthy();
    expect(product.loc).toBe(SITE + "/product.html?id=p%201");
    expect(product.lastmod).toBe("2026-11-30T12:00:00.000Z");
  });

  it("lastmod falls back to published_at, otherwise it is omitted (no invented dates)", () => {
    const withPublished = buildSitemapEntries({ siteUrl: SITE, products: [{ id: "a", published_at: "2026-10-01T00:00:00Z" }] });
    expect(withPublished.find((e) => e.loc.includes("product.html?id=a")).lastmod).toBe("2026-10-01T00:00:00.000Z");
    const without = buildSitemapEntries({ siteUrl: SITE, products: [{ id: "b" }] });
    expect(without.find((e) => e.loc.includes("product.html?id=b")).lastmod).toBe("");
  });

  it("skips products without an id and avoids duplicates", () => {
    const entries = buildSitemapEntries({ siteUrl: SITE, products: [{ id: "x" }, { id: "x" }, { title: "no id" }] });
    expect(entries.filter((e) => e.loc.includes("product.html?id=x"))).toHaveLength(1);
  });
});

describe("A1-04 ? inactive products excluded from sitemap", () => {
  beforeEach(() => {
    process.env = { ...OLD_ENV, SITE_URL: SITE, SUPABASE_URL: "https://x.supabase.co", SUPABASE_ANON_KEY: "anon" };
  });
  afterEach(() => { process.env = OLD_ENV; });

  it("fetchPublicProducts queries only active products", async () => {
    const calls = [];
    const client = {
      from: () => {
        const chain = {
          select() { calls.push(["select", ...arguments]); return chain; },
          eq() { calls.push(["eq", ...arguments]); return chain; },
          limit() { calls.push(["limit", ...arguments]); return Promise.resolve({ data: [{ id: "p1", active: true }], error: null }); },
        };
        return chain;
      },
    };
    const rows = await fetchPublicProducts({ createClient: () => client });
    expect(rows).toEqual([{ id: "p1", active: true }]);
    expect(calls).toContainEqual(["eq", "active", true]);
  });

  it("sitemap omits inactive products when only active rows are returned", async () => {
    const res = mockRes();
    await handleSitemap({ method: "GET" }, res, {
      createClient: () => stubClient({ data: [{ id: "active-1", active: true, updated_at: "2026-11-01T00:00:00.000Z" }], error: null }),
    });
    expect(res.body).toContain("/product.html?id=active-1");
  });
});
