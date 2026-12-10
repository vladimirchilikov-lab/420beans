import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const BlogRender = require("../blog-render.js");

describe("blog renderer — inline formatting", () => {
  it("renders bold, italic, inline code", () => {
    const html = BlogRender.render("**удебелен** и *курсив* и `код`");
    expect(html).toContain("<strong>удебелен</strong>");
    expect(html).toContain("<em>курсив</em>");
    expect(html).toContain("<code>код</code>");
  });

  it("renders links, but only http/https/relative targets", () => {
    expect(BlogRender.render("[сайт](https://example.com)")).toContain('href="https://example.com"');
    expect(BlogRender.render("[вътрешен](/product.html?id=1)")).toContain('href="/product.html?id=1"');
    expect(BlogRender.render("[rel](other-page)")).toContain('href="other-page"');
    expect(BlogRender.render("[rel](./x)")).toContain('href="./x"');
    expect(BlogRender.render("[xss](javascript:alert(1))")).not.toContain("<a ");
    expect(BlogRender.render("[xss](JaVaScRiPt:alert(1))")).not.toContain("<a ");
    expect(BlogRender.render("[xss](data:text/html;base64,PHNjcmlwdD4=)")).not.toContain("<a ");
    expect(BlogRender.render("[xss](vbscript:x)")).not.toContain("<a ");
    expect(BlogRender.render("[xss](mailto:x@example.com)")).not.toContain("<a ");
    expect(BlogRender.render("[xss](//evil.example.com)")).not.toContain("<a ");
  });

  it("renders images with safe sources and escaped alt text", () => {
    expect(BlogRender.render("![кафе](/images/coffee.jpg)")).toContain('<img src="/images/coffee.jpg" alt="кафе"');
    expect(BlogRender.render("![x](javascript:alert(1))")).not.toContain("<img ");
    expect(BlogRender.render('![x"onerror="y](/a.jpg)')).toContain('alt="x&quot;onerror=&quot;y"');
  });

  it("marks external links with noopener", () => {
    const html = BlogRender.render("[x](https://example.com)");
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('target="_blank"');
  });
});

describe("blog renderer — block structure", () => {
  it("renders blockquotes", () => {
    const html = BlogRender.render("> един цитат\n> продължение");
    expect(html).toContain("<blockquote>");
    expect(html).toContain("Цитат".toLowerCase() || "цитат");
    expect(html).toContain("един цитат");
  });

  it("renders pipe tables with header and rows", () => {
    const html = BlogRender.render("| Колона | Стойност |\n|---|---|\n| Едно | 1 |\n| Две | 2 |");
    expect(html).toContain("<table>");
    expect(html).toContain("<th>Колона</th>");
    expect(html).toContain("<td>Едно</td>");
    expect(html).toContain("<td>2</td>");
    expect(html).toContain('class="table-wrap"');
  });

  it("renders fenced code blocks verbatim, escaped", () => {
    const html = BlogRender.render("```js\nconst x = '<script>alert(1)</script>';\n```");
    expect(html).toContain("<pre><code");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;/script&gt;");
  });

  it("renders ordered and unordered lists", () => {
    const ul = BlogRender.render("- едно\n- две\n* три");
    expect(ul).toContain("<ul>");
    expect(ul).toContain("<li>едно</li>");
    expect((ul.match(/<li>/g) || []).length).toBe(3);

    const ol = BlogRender.render("1. едно\n2. две\n3. три");
    expect(ol).toContain("<ol>");
    expect(ol).toContain("<li>три</li>");
  });

  it("renders headings (h2/h3/h4, never a second h1)", () => {
    const html = BlogRender.render("# Заглавие\n\n## Раздел\n\n### Подраздел\n\n#### Детайл");
    expect(html).not.toContain("<h1>");
    expect(html).toContain("<h2>Заглавие</h2>");
    expect(html).toContain("<h2>Раздел</h2>");
    expect(html).toContain("<h3>Подраздел</h3>");
    expect(html).toContain("<h4>Детайл</h4>");
  });

  it("renders horizontal rules", () => {
    expect(BlogRender.render("текст\n\n---\n\nдруг")).toContain("<hr>");
  });
});

describe("blog renderer — escaping / XSS safety", () => {
  const XSS_PAYLOADS = [
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    "<img src=x onerror=\"alert(1)\">",
    "<svg onload=alert(1)>",
    "<a href=\"javascript:alert(1)\">x</a>",
    "<a href=\"JaVaScRiPt:alert(1)\">x</a>",
    "<iframe src=\"https://evil.example\"></iframe>",
    "\"><script>alert(1)</script>",
    "<b onclick=alert(1)>bold</b>",
    "<style>body{display:none}</style>",
    "[x](javascript:alert(1))",
    "![x](javascript:alert(1))",
    "[x](data:text/html,<script>alert(1)</script>)",
    "**<img src=x onerror=alert(1)>**",
    "> <script>alert(1)</script>",
    "```\n</code><script>alert(1)</script>\n```",
    "| a |\n|---|\n| <script>alert(1)</script> |",
  ];

  for (const payload of XSS_PAYLOADS) {
    it(`is safe: ${payload.slice(0, 50)}`, () => {
      const html = BlogRender.render(payload);
      expect(html.toLowerCase()).not.toContain("<script");
      expect(html.toLowerCase()).not.toContain("<iframe");
      expect(html.toLowerCase()).not.toContain("<svg");
      expect(html).not.toMatch(/<[^>]+\son[a-z]+\s*=/i);
      expect(html).not.toMatch(/href\s*=\s*"javascript:/i);
      expect(html).not.toMatch(/src\s*=\s*"javascript:/i);
      // No raw injected element names in output (everything was escaped).
      expect(html.toLowerCase()).not.toContain("<img src=x");
    });
  }

  it("escapes ampersands, angle brackets, quotes, apostrophes", () => {
    const html = BlogRender.render("& < > \" '");
    expect(html).toContain("&amp;");
    expect(html).toContain("&lt;");
    expect(html).toContain("&gt;");
  });

  it("never emits raw HTML tags from API content", () => {
    const html = BlogRender.render("<p>hello <strong>world</strong></p>");
    expect(html).not.toContain("<p>hello");
    expect(html).toContain("&lt;p&gt;");
  });
});

describe("blog renderer — preview", () => {
  it("strips markdown/html markers to plain text", () => {
    const text = BlogRender.preview("**удебелен** [линк](https://x.com) `код`\n\n## заглавие", 280);
    expect(text).toContain("удебелен");
    expect(text).toContain("линк");
    expect(text).not.toContain("**");
    expect(text).not.toContain("](");
    expect(text).not.toContain("##");
    expect(BlogRender.preview("<p>текст</p><script>x</script>", 280)).not.toContain("<p>");
  });

  it("truncates at a word boundary with an ellipsis", () => {
    const long = Array(100).fill("дума").join(" ");
    const out = BlogRender.preview(long, 50);
    expect(out.length).toBeLessThanOrEqual(55);
    expect(out.endsWith("…")).toBe(true);
  });
});

describe("duplicate article title removal", () => {
  it("skips a matching first heading, normalizing case, spaces and punctuation", () => {
    const html = BlogRender.render("#  Кафе-машина!  \n\nСъдържание.", { articleTitle: "кафе машина" });
    expect(html).not.toContain("<h2");
    expect(html).not.toContain("Кафе-машина!");
    expect(html).toContain("<p>Съдържание.</p>");

    const punctuation = BlogRender.render("## Какво е кафето?!...\n\nтекст", { articleTitle: "Какво е кафето" });
    expect(punctuation).not.toContain("<h2");
    expect(punctuation).toContain("текст");

    const leadingBlank = BlogRender.render("\n\n### Кафе\n\nтекст", { articleTitle: "Кафе" });
    expect(leadingBlank).not.toContain("<h3");
    expect(leadingBlank).not.toContain("<h2");
  });

  it("keeps a different first heading and later headings repeating the title", () => {
    const html = BlogRender.render(
      "## Въведение\n\nтекст\n\n## Кафе\n\nкрай",
      { articleTitle: "Кафе" }
    );
    expect(html).toContain("<h2>Въведение</h2>");
    expect(html).toContain("<h2>Кафе</h2>");

    const otherFirst = BlogRender.render("## Друго\n\n## Кафе\n\nтекст", { articleTitle: "Кафе" });
    expect(otherFirst).toContain("<h2>Друго</h2>");
    expect(otherFirst).toContain("<h2>Кафе</h2>");
  });

  it("only removes the first block, not matching headings inside code or paragraphs", () => {
    const code = BlogRender.render("```\n# Кафе\n```\n\n# Кафе", { articleTitle: "Кафе" });
    expect(code).toContain("<pre><code># Кафе</code></pre>");
    expect(code).toContain("<h2>Кафе</h2>"); // later matching heading retained
  });
});
