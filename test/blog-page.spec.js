import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  renderArticlePage,
  renderNotFoundPage,
  renderProse,
  escapeHtml,
  postPathFor,
  jsonLd,
} = require("../lib/blog-page.js");

const SITE = "https://420beans.vercel.app";

function basePost(overrides = {}) {
  return {
    id: "1",
    title: "Как се прави еспресо",
    slug: "kak-se-pravi-espresso",
    locale: "bg",
    excerpt: "Кратко въведение за еспресо.",
    content: "Текст.\n\n## Първи\n\nx\n\n## Втори\n\ny\n\n## Трети\n\nz",
    published_at: "2026-11-26T10:00:00Z",
    updated_at: "2026-11-27T09:30:00Z",
    status: "published",
    ...overrides,
  };
}

function extractJsonLd(html, type) {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map((m) => JSON.parse(m[1]));
  return blocks.find((b) => b["@type"] === type) || null;
}

describe("server-rendered article page", () => {
  it("renders complete unique title, description, canonical, OG, Twitter, lang, single h1", () => {
    const html = renderArticlePage(basePost({ cover_image_url: "/images/cover.jpg" }), { siteUrl: SITE });
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain('<html lang="bg">');
    expect(html.match(/<h1[\s>]/g) || []).toHaveLength(1);
    expect(html).toContain("<title>Как се прави еспресо — 420 Beans</title>");
    expect(html).toContain('<meta name="description" content="Кратко въведение за еспресо.">');
    const canonical = `${SITE}/blog/kak-se-pravi-espresso`;
    expect(html).toContain(`<link rel="canonical" href="${canonical}">`);
    expect(html).toContain(`<meta property="og:title" content="Как се прави еспресо">`);
    expect(html).toContain(`<meta property="og:description" content="Кратко въведение за еспресо.">`);
    expect(html).toContain(`<meta property="og:url" content="${canonical}">`);
    expect(html).toContain(`<meta property="og:type" content="article">`);
    expect(html).toContain('<meta property="og:image" content="https://420beans.vercel.app/images/');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
    expect(html).toContain('<meta name="twitter:title"');
    expect(html).toContain('<meta name="twitter:description"');
    expect(html).toContain('<meta name="twitter:image"');
    // full article body is server-rendered, not injected client-side
    expect(html).toContain('<div id="content" class="prose">');
    expect(html).toContain("<h2");
  });

  it("prefers seo_title / seo_description, and og_image_url > cover_image_url for sharing", () => {
    const html = renderArticlePage(basePost({
      seo_title: "SEO заглавие",
      seo_description: "SEO описание",
      cover_image_url: "/images/cover.jpg",
      og_image_url: "https://cdn.example.com/og.png",
    }), { siteUrl: SITE });
    expect(html).toContain("<title>SEO заглавие — 420 Beans</title>");
    expect(html).toContain('<meta name="description" content="SEO описание">');
    expect(html).toContain('<meta property="og:image" content="https://cdn.example.com/og.png">');
    expect(html).toContain('<meta name="twitter:image" content="https://cdn.example.com/og.png">');
    // relative cover still renders for hero + relative og falls back to SITE_URL when no og_image_url
  });

  it("absolutizes relative share images and hero rendering is conditional", () => {
    const html = renderArticlePage(basePost({ cover_image_url: "/images/cover.jpg" }), { siteUrl: SITE });
    expect(html).toContain(`<img class="blog-cover" src="/images/cover.jpg"`);
    expect(html).toContain(`<meta property="og:image" content="${SITE}/images/cover.jpg">`);
    // invalid non-empty og_image_url must not block a valid cover_image_url
    const invalidOg = renderArticlePage(basePost({ og_image_url: "javascript:alert(1)", cover_image_url: "/images/cover.jpg" }), { siteUrl: SITE });
    expect(invalidOg).toContain(`<meta property="og:image" content="${SITE}/images/cover.jpg">`);
    const noImg = renderArticlePage(basePost(), { siteUrl: SITE });
    expect(noImg).not.toContain('<img class="blog-cover"');
    expect(noImg).toContain("post-cover-fallback"); // hero fallback, no broken image
    expect(noImg).not.toContain('<meta property="og:image"');
    expect(noImg).not.toContain('<meta name="twitter:image"');
    expect(noImg).toContain('<meta name="twitter:card" content="summary">');
    expect(noImg).toContain('<meta property="og:title"');
    expect(noImg).toContain('<meta property="og:description"');
    expect(noImg).toContain('<meta name="twitter:title"');
    expect(noImg).toContain('<meta name="twitter:description"');
    expect(noImg).not.toContain("Panoramica-de-la-finca");
    expect(extractJsonLd(noImg, "BlogPosting").image).toBeUndefined();
  });

  it("uses SITE_URL for canonical + assets instead of any hardcoded domain", () => {
    const custom = renderArticlePage(basePost(), { siteUrl: "https://custom.example.com" });
    expect(custom).toContain("https://custom.example.com/blog/kak-se-pravi-espresso");
    expect(custom).not.toContain("420beans.vercel.app/blog");
  });

  it("locale en renders English lang + ?locale=en canonical", () => {
    const html = renderArticlePage(basePost({ locale: "en", slug: "espresso", title: "Espresso" }), { siteUrl: SITE });
    expect(html).toContain('<html lang="en">');
    expect(html).toContain(`<link rel="canonical" href="${SITE}/blog/espresso?locale=en">`);
  });

  it("emits hreflang bg/en + x-default only when a real translation exists", () => {
    const slug = "kafe";
    const slugEn = "coffee";
    const withBoth = renderArticlePage(basePost({ slug }), {
      siteUrl: SITE,
      translations: [{ locale: "bg", slug }, { locale: "en", slug: slugEn }],
    });
    expect(withBoth).toContain(`<link rel="alternate" hreflang="bg" href="${SITE}/blog/${slug}">`);
    expect(withBoth).toContain(`<link rel="alternate" hreflang="en" href="${SITE}/blog/${slugEn}?locale=en">`);
    expect(withBoth).toContain(`<link rel="alternate" hreflang="x-default" href="${SITE}/blog/${slug}">`);
    // x-default points at the Bulgarian version (site default language)

    const onlySelf = renderArticlePage(basePost({ slug }), { siteUrl: SITE, translations: [{ locale: "bg", slug }] });
    expect(onlySelf).not.toContain('hreflang="x-default"');
    expect(onlySelf).not.toContain('hreflang="en"');

    const none = renderArticlePage(basePost({ slug }), { siteUrl: SITE });
    expect(none).not.toContain("hreflang=");
  });

  it("emits valid BlogPosting JSON-LD with required fields", () => {
    const html = renderArticlePage(basePost({
      category: "Техника",
      author_name: "Мария",
      cover_image_url: "/images/c.jpg",
      seo_description: "Описание",
    }), { siteUrl: SITE });
    const ld = extractJsonLd(html, "BlogPosting");
    expect(ld).toBeTruthy();
    expect(ld["@context"]).toBe("https://schema.org");
    expect(ld.headline).toBe("Как се прави еспресо");
    expect(ld.description).toBe("Описание");
    expect(ld.datePublished).toBe("2026-11-26T10:00:00Z");
    expect(ld.dateModified).toBe("2026-11-27T09:30:00Z");
    expect(ld.author).toEqual({ "@type": "Person", name: "Мария" });
    expect(ld.publisher).toEqual({ "@type": "Organization", name: "420 Beans" });
    expect(ld.image).toEqual([SITE + "/images/c.jpg"]);
    expect(ld.mainEntityOfPage["@id"]).toBe(`${SITE}/blog/kak-se-pravi-espresso`);
    expect(ld.inLanguage).toBe("bg");
  });

  it("author falls back to Organization, dateModified falls back to datePublished", () => {
    const html = renderArticlePage(basePost({ updated_at: null }), { siteUrl: SITE });
    const ld = extractJsonLd(html, "BlogPosting");
    expect(ld.author["@type"]).toBe("Organization");
    expect(ld.dateModified).toBe(ld.datePublished);
  });

  it("emits valid BreadcrumbList", () => {
    const html = renderArticlePage(basePost(), { siteUrl: SITE });
    const ld = extractJsonLd(html, "BreadcrumbList");
    expect(ld).toBeTruthy();
    expect(ld.itemListElement.length).toBe(3);
    expect(ld.itemListElement.map((x) => x.position)).toEqual([1, 2, 3]);
    expect(ld.itemListElement[0].item).toBe(SITE + "/");
    expect(ld.itemListElement[1].item).toBe(SITE + "/blog.html");
    expect(ld.itemListElement[2].item).toBe(`${SITE}/blog/kak-se-pravi-espresso`);
    expect(ld.itemListElement[2].name).toBe("Как се прави еспресо");
  });

  it("skips only a matching first body heading, including it in no TOC", () => {
    const duplicate = renderArticlePage(basePost({
      title: "Кафе-машина",
      content: `#  кафе машина!  \n\n## Първи\n\nx\n\n## Втори\n\ny\n\n## Трети\n\nz`,
    }), { siteUrl: SITE });
    // matching first heading removed; three real h2s remain + TOC, no extra title h2
    expect(duplicate).not.toContain("<h2 id=\"kafe-mashina\">Кафе-машина</h2>");
    expect(duplicate).toContain("<h2 id=\"първи\">Първи</h2>");
    expect(duplicate).toContain("<h2 id=\"втори\">Втори</h2>");
    expect(duplicate).toContain("<h2 id=\"трети\">Трети</h2>");
    expect(duplicate.match(/<h2[^>]*>[^<]*кафе[^<]*машина[^<]*<\/h2>/i)).toBeNull();

    const differentFirst = renderArticlePage(basePost({
      title: "Кафе",
      content: "## Въведение\n\nx\n\n## Кафе\n\ny",
    }), { siteUrl: SITE });
    expect(differentFirst).toContain("<h2 id=\"въведение\">Въведение</h2>");
    expect(differentFirst).toContain("<h2 id=\"кафе\">Кафе</h2>"); // later matching retained
  });

  it("renders table of contents only when there are at least 3 h2s; h2s get ids", () => {
    const many = renderArticlePage(basePost(), { siteUrl: SITE });
    expect(many).toContain('class="article-toc"');
    expect(many).toContain('href="#');
    expect(many).toContain('<h2 id="');
    const few = renderArticlePage(basePost({ content: "## Едно\n\nx" }), { siteUrl: SITE });
    expect(few).not.toContain('class="article-toc"');
  });

  it("renders 'Накратко' intro when excerpt exists", () => {
    const html = renderArticlePage(basePost(), { siteUrl: SITE });
    expect(html).toContain('class="article-intro"');
    expect(html).toContain("Накратко");
    const none = renderArticlePage(basePost({ excerpt: "" }), { siteUrl: SITE });
    expect(none).not.toContain('class="article-intro"');
  });

  it("renders 'Още статии' with up to 3 related + shop button", () => {
    const related = [1, 2, 3, 4].map((n) => basePost({ slug: "related-" + n, title: "Related " + n }));
    const html = renderArticlePage(basePost(), { siteUrl: SITE, related: related.slice(0, 3) });
    expect(html).toContain("Още статии");
    expect((html.match(/class="related-card"/g) || []).length).toBe(3);
    expect(html).toContain('id="shop-cta" href="/"');
  });
});

describe("escaping / XSS safety", () => {
  const XSS = '<script>alert(1)</script>"><img src=x onerror=alert(1)>';

  it("escapes title, description, excerpt, meta attributes, author, category", () => {
    const html = renderArticlePage(basePost({
      title: XSS,
      excerpt: XSS,
      category: XSS,
      author_name: XSS,
      cover_alt: XSS,
      cover_image_url: "/images/x.jpg",
      seo_title: XSS,
      seo_description: XSS,
    }), { siteUrl: SITE });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toMatch(/<img src=x onerror=/i);
    expect(html).not.toContain("onerror=alert(1)>"); // only escaped occurrences
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&quot;");
    // JSON-LD is safe to embed
    const ld = extractJsonLd(html, "BlogPosting");
    expect(ld.headline).toContain("<script>alert(1)</script>"); // raw in JSON value, safely encoded inside script
    // and it was \u003c-escaped in the HTML source
    expect(html).toContain("\\u003cscript\\u003ealert(1)\\u003c/script\\u003e");
  });

  it("escapes XSS inside markdown content; no raw HTML passthrough", () => {
    const html = renderArticlePage(basePost({
      content: XSS + "\n\n[x](javascript:alert(1))\n\n![x](javascript:alert(1))\n\n```\n</code><script>x</script>\n```",
    }), { siteUrl: SITE });
    expect(html.toLowerCase()).not.toContain("<script>alert(1)</script>");
    expect(html).not.toMatch(/<img src=x onerror=/i);
    expect(html).not.toMatch(/href="javascript:/i);
    expect(html).not.toMatch(/src="javascript:/i);
    expect(html).toContain("&lt;script&gt;");
  });

  it("jsonLd escapes angle brackets and ampersands", () => {
    const s = jsonLd({ x: "</script><script>alert(1)</script>&" });
    expect(s).not.toContain("</script>");
    expect(s).not.toContain("<script>");
    expect(s).toContain("\\u003c");
    expect(s).toContain("\\u0026");
    expect(JSON.parse(s).x).toBe("</script><script>alert(1)</script>&");
  });

  it("escapeHtml escapes & < > quotes apostrophes", () => {
    expect(escapeHtml("&<>\"'")).toBe("&amp;&lt;&gt;&quot;&#39;");
  });
});

describe("404 page", () => {
  it("renders noindex + message + links; never claims the article exists", () => {
    const html = renderNotFoundPage("bg");
    expect(html).toContain('name="robots" content="noindex, nofollow"');
    expect(html).toContain("Статията не е намерена");
    expect(html).toContain('<html lang="bg">');
    expect(html).not.toContain('class="prose"');
    const en = renderNotFoundPage("en");
    expect(en).toContain("Article not found");
    expect(en).toContain('<html lang="en">');
  });

  it("escapes any injected content safely", () => {
    // renderNotFoundPage takes only a locale; title is static.
    expect(renderNotFoundPage("<script>")).not.toContain("<script>");
  });
});

describe("paths", () => {
  it("postPathFor builds /blog/<slug>[?locale=en]", () => {
    expect(postPathFor("bg", "kafe")).toBe("/blog/kafe");
    expect(postPathFor("en", "kafe")).toBe("/blog/kafe?locale=en");
    expect(postPathFor("bg", "kaf & chai")).toBe("/blog/kaf%20%26%20chai");
  });
});
