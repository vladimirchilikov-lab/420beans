import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const SITE = "https://420beans.vercel.app";

// Pages that are plain files: each must canonicalize to itself.
const STATIC_PAGES = {
  "index.html": "/",
  "blog.html": "/blog.html",
  "product.html": "/product.html",
  "contact.html": "/contact.html",
  "success.html": "/success.html",
  "cancel.html": "/cancel.html",
  "privacy.html": "/privacy.html",
  "terms.html": "/terms.html",
  "returns.html": "/returns.html",
  "shipping.html": "/shipping.html",
};

// Article page: meta is filled after the article loads, so it is checked apart.
const ARTICLE_PAGE = "post.html";
const ALL_PAGES = [...Object.keys(STATIC_PAGES), ARTICLE_PAGE];

function read(file) {
  return fs.readFileSync(path.join(ROOT, file), "utf8");
}

function head(html) {
  const start = html.indexOf("<head>");
  const end = html.indexOf("</head>");
  return start === -1 || end === -1 ? "" : html.slice(start, end);
}

function metas(source, attr, key) {
  const re = new RegExp(`<meta\\s+${attr}="${key}"[^>]*>`, "gi");
  return source.match(re) || [];
}

function contentOf(tag) {
  const m = /content="([^"]*)"/i.exec(tag);
  return m ? m[1] : null;
}

describe("static pages: canonical", () => {
  for (const [file, expectedPath] of Object.entries(STATIC_PAGES)) {
    it(`${file} has exactly one self-referencing canonical`, () => {
      const h = head(read(file));
      const links = h.match(/<link\s+rel="canonical"[^>]*>/gi) || [];
      expect(links, "exactly one <link rel=canonical>").toHaveLength(1);
      const href = /href="([^"]*)"/i.exec(links[0])[1];
      expect(href).toBe(SITE + expectedPath);
      expect(href.startsWith("https://")).toBe(true);
    });

    it(`${file} declares its own path for the runtime canonical`, () => {
      const html = read(file);
      const tag = /<html[^>]*>/i.exec(html);
      expect(tag, "<html> tag").toBeTruthy();
      expect(tag[0]).toContain(`data-seo-path="${expectedPath}"`);
      expect(html).toContain('src="./seo.js"');
    });
  }

  it("has no canonical pointing at the placeholder domain", () => {
    for (const file of ALL_PAGES) {
      const links = head(read(file)).match(/<link\s+rel="canonical"[^>]*>/gi) || [];
      for (const link of links) expect(link).not.toContain("420beans.com");
    }
  });
});

describe("static pages: social + search metadata", () => {
  const sharedKeys = ["og:title", "og:description", "og:type", "og:site_name"];
  for (const file of ALL_PAGES) {
    it(`${file} has title, description, og:* and twitter:card`, () => {
      const h = head(read(file));
      const title = /<title>([^<]+)<\/title>/i.exec(h);
      expect(title, "<title>").toBeTruthy();
      expect(title[1].trim().length).toBeGreaterThan(0);

      const desc = metas(h, "name", "description");
      expect(desc, "meta description").toHaveLength(1);
      expect(contentOf(desc[0]).trim().length).toBeGreaterThan(20);

      for (const key of sharedKeys) {
        const found = metas(h, "property", key);
        expect(found, `meta property=${key}`).toHaveLength(1);
        expect(contentOf(found[0]).trim().length).toBeGreaterThan(0);
      }

      const card = metas(h, "name", "twitter:card");
      expect(card, "twitter:card").toHaveLength(1);

      if (file === ARTICLE_PAGE) {
        // Dynamic article meta; no image means no output + summary card.
        expect(metas(h, "property", "og:image")).toHaveLength(0);
        expect(metas(h, "name", "twitter:image")).toHaveLength(0);
        expect(contentOf(card[0])).toBe("summary");
      } else {
        const imageKeys = [...sharedKeys, "og:image"];
        for (const key of imageKeys.slice(sharedKeys.length)) {
          const found = metas(h, "property", key);
          expect(found, `meta property=${key}`).toHaveLength(1);
          expect(contentOf(found[0]).trim().length).toBeGreaterThan(0);
        }
        expect(metas(h, "property", "og:image")).toHaveLength(1);
        expect(contentOf(metas(h, "property", "og:image")[0]).trim().length).toBeGreaterThan(0);
        expect(contentOf(card[0])).toBe("summary_large_image");
      }
    });

    if (file !== ARTICLE_PAGE) {
      it(`${file} og:image is absolute and the file exists`, () => {
        const h = head(read(file));
        const image = contentOf(metas(h, "property", "og:image")[0]);
        expect(image).toMatch(/^https:\/\/[^/]+\/images\/.+\.(jpg|jpeg|png|webp|svg)$/i);
        const rel = image.replace(/^https:\/\/[^/]+/, "");
        expect(fs.existsSync(path.join(ROOT, decodeURIComponent(rel))), `${rel} exists`).toBe(true);
      });
    }
  }

  it("static pages keep og:url identical to their canonical", () => {
    for (const file of Object.keys(STATIC_PAGES)) {
      const h = head(read(file));
      const canonicalHref = /href="([^"]*)"/i.exec((h.match(/<link\s+rel="canonical"[^>]*>/i) || [""])[0])[1];
      expect(contentOf(metas(h, "property", "og:url")[0])).toBe(canonicalHref);
    }
  });

  it("no page still hardcodes the old 420beans.com origin", () => {
    for (const file of [...ALL_PAGES, "seo.js", "lib/site-url.js", "lib/sitemap.js"]) {
      expect(read(file)).not.toContain("https://420beans.com");
    }
  });

  it("checkout and cancellation pages are not indexed", () => {
    for (const file of ["success.html", "cancel.html"]) {
      expect(head(read(file))).toContain('content="noindex');
    }
  });

  it("blog and article pages default to Bulgarian", () => {
    expect(/<html[^>]*lang="bg"/i.test(read("blog.html"))).toBe(true);
    expect(/<html[^>]*lang="bg"/i.test(read(ARTICLE_PAGE))).toBe(true);
    expect(head(read("blog.html"))).toMatch(/<title>[^<]*Блог/);
  });
});

describe("clean article URLs (/blog/<slug>)", () => {
  it("vercel.json rewrites /blog/<slug> to server-rendered output", () => {
    const config = JSON.parse(read("vercel.json"));
    const article = (config.rewrites || []).find((r) => r.source === "/blog/:slug");
    expect(article, "article rewrite").toBeTruthy();
    expect(article.destination).toBe("/api/posts?render=html&slug=:slug");
    // The article rewrite must never swallow /blog.html itself.
    expect(article.source).not.toBe("/blog.html");
    // Locale query params (?locale=en) are passed through to the renderer.
    expect(article.destination).not.toContain("locale=bg");
    // The preview-only /en/blog scheme is gone; language is ?locale=.
    expect((config.rewrites || []).some((r) => r.source === "/en/blog/:slug")).toBe(false);
    // Existing rewrites are preserved.
    expect((config.rewrites || []).some((r) => r.source === "/sitemap.xml")).toBe(true);
    expect((config.rewrites || []).some((r) => r.source === "/admin/:path*")).toBe(true);
    expect((config.rewrites || []).some((r) => r.source === "/admin")).toBe(true);
  });

  it("legacy /post.html?slug=X[&locale=Y] permanently redirects to /blog/X[?locale=Y]", () => {
    const config = JSON.parse(read("vercel.json"));
    const redirects = config.redirects || [];
    const withLocale = redirects.find((r) =>
      r.source === "/post.html" &&
      (r.has || []).some((h) => h.type === "query" && h.key === "slug") &&
      (r.has || []).some((h) => h.type === "query" && h.key === "locale")
    );
    const slugOnly = redirects.find((r) =>
      r.source === "/post.html" &&
      (r.has || []).some((h) => h.type === "query" && h.key === "slug") &&
      !(r.has || []).some((h) => h.type === "query" && h.key === "locale")
    );
    expect(withLocale, "redirect with locale").toBeTruthy();
    expect(withLocale.destination).toBe("/blog/:slug?locale=:locale");
    expect(withLocale.permanent, "HTTP 301").toBe(true);
    expect(slugOnly, "redirect slug only").toBeTruthy();
    expect(slugOnly.destination).toBe("/blog/:slug");
    expect(slugOnly.permanent).toBe(true);
    // matching query params are captured as named params
    const slugMatcher = (withLocale.has || []).find((h) => h.key === "slug");
    expect(slugMatcher.value).toContain("(?<slug>");
  });

  it("the blog list links to clean URLs, not the query form", () => {
    const html = read("blog.html");
    expect(html).toContain("'/blog/'");
    expect(html).toContain("'?locale=en'");
    expect(html).not.toContain("post.html?slug=");
  });

  it("the article page has no static canonical that would collapse all articles", () => {
    const h = head(read(ARTICLE_PAGE));
    expect(h.match(/<link\s+rel="canonical"/gi) || []).toHaveLength(0);
    expect(metas(h, "property", "og:url")).toHaveLength(0);
  });

  it("the article page uses root-relative assets so /blog/<slug> is not broken", () => {
    const html = read(ARTICLE_PAGE);
    // Relative "./x" would resolve to /blog/x once the URL is /blog/<slug>.
    expect(html).not.toMatch(/(?:href|src)="\.\//);
    expect(html).toContain('src="/seo.js"');
    expect(html).toContain('href="/style.css"');
    expect(html).toContain('href="/" class="nav-logo"');
    expect(html).toContain('href="/" class="nav-shop" id="shop-link"');
  });

  it("the article page derives canonical, og:url and JSON-LD from the clean path", () => {
    const html = read(ARTICLE_PAGE);
    expect(html).toContain("function postPathFor(");
    expect(html).toContain("'?locale=en'");
    expect(html).toContain("const canonPath=postPathFor(");
    expect(html).toContain("setArticleJsonLd(p, canonPath, img || shareImage, locale)");
    // Legacy /post.html?slug=... still resolves, but canonicalises to the clean URL.
    expect(html).toContain("params.get('slug')");
    expect(html).not.toContain("420beans.com");
  });

  it("seo.js never writes a generic canonical on an article route", () => {
    const js = read("seo.js");
    expect(js).toContain("isArticleRoute");
    expect(js).toMatch(/autoPath\s*&&\s*!isArticleRoute\(\)/);
  });

  it("the sitemap emits clean URLs for both locales", () => {
    const { postPath } = require("../lib/sitemap.js");
    expect(postPath({ slug: "kafe", locale: "bg" })).toBe("/blog/kafe");
    expect(postPath({ slug: "kafe", locale: "en" })).toBe("/blog/kafe?locale=en");
    expect(postPath({ slug: "kafe" })).toBe("/blog/kafe");
  });
});

describe("client-side metadata for dynamic pages", () => {
  it("post.html fills title/description/canonical/og from the loaded article", () => {
    const html = read(ARTICLE_PAGE);
    expect(html).toContain("window.SEO.setArticle(");
    expect(html).toContain("setMeta('og:url'");
    expect(html).toContain("postPathFor(p.locale||locale, p.slug||slug)");
    expect(html).toContain("const m=location.pathname.match(/^\\/(en\\/)?blog\\/([^/]+)\\/?$/)");
  });

  it("the translation link points at the clean URL of the other locale", () => {
    const html = read(ARTICLE_PAGE);
    expect(html).toContain("location.href = postPathFor(tr.locale, tr.slug);");
    expect(html).not.toContain("post.html?slug=");
  });

  it("product.html canonicalizes to the product id it is showing", () => {
    const html = read("product.html");
    expect(html).toContain("window.SEO.setPage(");
    expect(html).toContain("'?id='");
  });

  it("seo.js derives the origin at runtime and waits for the document", () => {
    const js = read("seo.js");
    expect(js).toContain("window.location.origin");
    expect(js).toContain("DOMContentLoaded");
    expect(js).toContain("data-seo-path");
    expect(js).toContain("setOgImage(DEFAULT_OG_IMAGE);"); // non-article pages only
    expect(read(ARTICLE_PAGE)).not.toContain("Panoramica-de-la-finca");
    expect(read("lib/blog-page.js")).not.toContain("Panoramica-de-la-finca");
  });
});

describe("article structured data", () => {
  it("post.html emits BlogPosting JSON-LD built from the loaded article", () => {
    const html = read(ARTICLE_PAGE);
    expect(html).toContain("'@type':'BlogPosting'");
    expect(html).toContain("headline:p.title");
    expect(html).toContain("datePublished");
    expect(html).toContain("dateModified");
    expect(html).toContain("mainEntityOfPage");
    expect(html).toContain("article:published_time");
    expect(html).toContain("article:modified_time");
  });

  it("home page keeps valid Organization JSON-LD", () => {
    const html = read("index.html");
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)];
    expect(blocks.length).toBeGreaterThan(0);
    for (const [, body] of blocks) {
      const data = JSON.parse(body);
      expect(data["@context"]).toBe("https://schema.org");
      expect(typeof data["@type"]).toBe("string");
    }
  });
});

describe("page scripts still parse", () => {
  const PAGES_WITH_SCRIPTS = [...ALL_PAGES, "admin/index.html"];

  for (const file of PAGES_WITH_SCRIPTS) {
    it(`${file} has syntactically valid inline JS and JSON-LD`, () => {
      const html = read(file);
      const inline = /\<script(?![^>]*\bsrc=)(?![^>]*type="application\/ld\+json")[^>]*\>([\s\S]*?)<\/script>/gi;
      let match;
      while ((match = inline.exec(html))) {
        if (!match[1].trim()) continue;
        expect(() => new Function(match[1]), `syntax error in ${file}`).not.toThrow();
      }
      const ld = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi;
      while ((match = ld.exec(html))) {
        expect(() => JSON.parse(match[1]), `invalid JSON-LD in ${file}`).not.toThrow();
      }
    });
  }
});

describe("sitemap serving", () => {
  it("is generated on the server instead of being a stale static file", () => {
    expect(fs.existsSync(path.join(ROOT, "sitemap.xml"))).toBe(false);
  });

  it("is wired through the existing posts function (no extra Vercel function)", () => {
    const config = JSON.parse(read("vercel.json"));
    const rewrite = (config.rewrites || []).find((r) => r.source === "/sitemap.xml");
    expect(rewrite, "/sitemap.xml rewrite").toBeTruthy();
    expect(rewrite.destination).toBe("/api/posts?sitemap=1");
    expect(config.rewrites.some((r) => r.source === "/admin/:path*")).toBe(true);

    const handler = read("api/posts.js");
    expect(handler).toContain("handleSitemap");
    expect(handler).toContain("sitemap=1");
  });

  it("robots.txt advertises the sitemap on the SITE_URL origin", () => {
    const { renderRobotsTxt } = require("../lib/sitemap.js");
    const txt = renderRobotsTxt("https://420beans.vercel.app");
    expect(txt).toContain("Sitemap: https://420beans.vercel.app/sitemap.xml");
    expect(txt).toContain("Disallow: /admin");
    expect(txt).toContain("Disallow: /api/");
    // routed dynamically so SITE_URL is honoured; no hardcoded domain in a static file
    const config = JSON.parse(read("vercel.json"));
    const rewrite = (config.rewrites || []).find((r) => r.source === "/robots.txt");
    expect(rewrite, "/robots.txt rewrite").toBeTruthy();
    expect(rewrite.destination).toBe("/api/posts?render=robots");
    expect(fs.existsSync(path.join(ROOT, "robots.txt"))).toBe(false); // no static file shadowing it
  });
});
