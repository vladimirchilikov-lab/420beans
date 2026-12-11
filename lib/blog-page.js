'use strict';

// Server-side rendering for public articles at /blog/<slug>[?locale=en].
// Pure HTML builder + escaping; no secrets, no DB, no network.
// Content is rendered with the same escaping Markdown renderer as the
// client page (blog-render.js); nothing from the API is injected as raw HTML.

const BlogRender = require('../blog-render.js');

// No article-specific fallback image. Sharing images come only from
// `og_image_url`, then `cover_image_url`; otherwise they are omitted.

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeUrl(value) {
  const v = String(value == null ? '' : value).trim();
  if (!v) return '';
  if (/^https?:\/\//i.test(v)) return v;
  // Accepts absolute http(s), root-, path- and bare relative; rejects any
  // explicitly named scheme (mailto:, javascript:, data:, vbscript:, …) and //host.
  if (v.slice(0, 2) === '//') return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return '';
  return v;
}

function slugifyAnchor(s) {
  return String(s || '').toLowerCase()
    .replace(/[^\w\u0400-\u04FF\s-]/g, '')
    .trim().replace(/\s+/g, '-').slice(0, 60) || 'section';
}

function jsonLd(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

// /blog/<slug> for bg; /blog/<slug>?locale=en for en.
function postPathFor(locale, slug) {
  return '/blog/' + encodeURIComponent(slug || '') + (locale === 'en' ? '?locale=en' : '');
}

function renderProse(raw, articleTitle) {
  let html = BlogRender.render(String(raw == null ? '' : raw), { articleTitle: articleTitle || '' });
  const toc = [];
  const used = {};

  html = html.replace(/<h2>([\s\S]*?)<\/h2>/g, (_m, inner) => {
    const text = BlogRender.plainText(inner);
    let id = slugifyAnchor(text);
    const base = id;
    let n = 2;
    while (used[id]) { id = base + '-' + n; n++; }
    used[id] = 1;
    toc.push({ id, text });
    return '<h2 id="' + id + '">' + inner + '</h2>';
  });

  return { html, toc };
}

function renderToc(toc, locale) {
  if (!toc || toc.length < 3) return '';
  const title = locale === 'bg' ? 'Съдържание' : 'Contents';
  const items = toc.map((item) =>
    '<li><a href="#' + escapeHtml(item.id) + '">' + escapeHtml(item.text) + '</a></li>'
  ).join('');
  return '<nav class="article-toc" aria-label="' + title + '">' +
    '<span class="article-toc-title">' + title + '</span><ol>' + items + '</ol></nav>';
}

function renderIntro(excerpt, locale) {
  const text = String(excerpt == null ? '' : excerpt).trim();
  if (!text) return '';
  const label = locale === 'bg' ? 'Накратко' : 'In short';
  return '<div class="article-intro">' +
    '<span class="article-intro-label">' + label + '</span><p>' + escapeHtml(text) + '</p></div>';
}

function renderCover(post, title) {
  const img = safeUrl(post.cover_image_url || '');
  if (!img) {
    return '<div class="post-cover-fallback article-cover-fallback" aria-hidden="true">' +
      escapeHtml(post.category || '420 Beans') + '</div>';
  }
  const alt = escapeHtml(post.cover_alt || post.title || title || '');
  return '<img class="blog-cover" src="' + escapeHtml(img) + '" alt="' + alt + '" loading="lazy">';
}

function renderRelated(items, locale) {
  if (!items || !items.length) return '';
  const heading = locale === 'bg' ? 'Още статии' : 'More articles';
  const cards = items.map((p) => {
    const postUrl = postPathFor(p.locale || locale, p.slug);
    const title = escapeHtml(p.title || 'Untitled');
    const date = p.published_at
      ? new Date(p.published_at).toLocaleDateString(locale === 'bg' ? 'bg-BG' : 'en-GB')
      : '';
    const cat = p.category ? escapeHtml(p.category) : '';
    const img = safeUrl(p.cover_image_url || '');
    const cover = img
      ? '<img class="related-cover" src="' + escapeHtml(img) + '" alt="' + escapeHtml(p.cover_alt || p.title || '') + '" loading="lazy">'
      : '<div class="related-cover related-cover-fallback" aria-hidden="true">420 Beans</div>';
    const meta = [cat, escapeHtml(date)].filter(Boolean).join(' · ');
    return '<a class="related-card" href="' + escapeHtml(postUrl) + '">' + cover +
      '<h3 class="related-title">' + title + '</h3>' +
      '<span class="related-meta">' + meta + '</span></a>';
  }).join('');
  return '<section class="article-related"><h2>' + heading + '</h2>' +
    '<div class="related-grid">' + cards + '</div></section>';
}

function renderArticlePage(post, opts = {}) {
  const siteUrl = opts.siteUrl || '';           // caller passes getSiteUrl()
  const locale = post.locale === 'en' ? 'en' : 'bg';
  const canonicalPath = postPathFor(locale, post.slug);
  const canonical = siteUrl + canonicalPath;
  const pageTitle = post.seo_title || post.title || '';
  const docTitle = pageTitle + ' — 420 Beans';

  let description = String(post.seo_description || post.excerpt || '').trim();
  if (!description) {
    description = BlogRender.plainText(String(post.content || '').slice(0, 600)).slice(0, 160);
  }
  if (!description) {
    description = locale === 'bg'
      ? 'Статия от журнала на 420 Beans — кафе, произход, процес и приготвяне.'
      : 'Article from the 420 Beans journal — coffee, origin, process and brewing.';
  }

  // Images must be absolute for social sharing; relative ones are served from SITE_URL.
  function absolutizeImage(u) {
    const v = safeUrl(u);
    if (!v) return '';
    if (/^https?:\/\//i.test(v)) return v;
    return siteUrl + (v.charAt(0) === '/' ? v : '/' + v);
  }

  const shareImage = absolutizeImage(post.og_image_url || '') || absolutizeImage(post.cover_image_url || '');

  const datePublished = post.published_at || '';
  const dateModified = post.updated_at || post.published_at || '';
  const dateShown = datePublished
    ? new Date(datePublished).toLocaleDateString(locale === 'bg' ? 'bg-BG' : 'en-GB')
    : '';
  const authorName = String(post.author_name || '').trim();
  const authorJson = authorName
    ? { '@type': 'Person', name: authorName }
    : { '@type': 'Organization', name: '420 Beans' };

  const words = BlogRender.plainText(String(post.content || '')).split(/\s+/).filter(Boolean).length;
  const minutes = Math.max(1, Math.round(words / 200));
  const readLabel = locale === 'bg' ? (minutes + ' мин четене') : (minutes + ' min read');
  const shopLabel = locale === 'bg' ? 'Магазин' : 'Shop';
  const homeLabel = locale === 'bg' ? 'Начало' : 'Home';
  const blogLabel = locale === 'bg' ? 'Блог' : 'Blog';

  const prose = renderProse(post.content || post.excerpt || '', post.title || pageTitle || '');

  const blogPosting = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title || pageTitle,
    description,
    inLanguage: locale,
    mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
    url: canonical,
    datePublished: datePublished || undefined,
    dateModified: dateModified || undefined,
    author: authorJson,
    publisher: { '@type': 'Organization', name: '420 Beans' },
    image: shareImage ? [shareImage] : undefined,
  };
  // Strip undefined values (JSON.stringify would drop them anyway; explicit for clarity).
  for (const k of Object.keys(blogPosting)) if (blogPosting[k] === undefined) delete blogPosting[k];

  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: homeLabel, item: siteUrl + '/' },
      { '@type': 'ListItem', position: 2, name: blogLabel, item: siteUrl + '/blog.html' + (locale === 'en' ? '?locale=en' : '') },
      { '@type': 'ListItem', position: 3, name: post.title || pageTitle, item: canonical },
    ],
  };

  // Language switcher: link to the real translation when it exists.
  const translations = Array.isArray(opts.translations) ? opts.translations : [];
  const findLocale = (l) => translations.find((t) => t && t.locale === l && t.slug) || null;
  const bgAlt = findLocale('bg');
  const enAlt = findLocale('en');
  const self = { locale, slug: post.slug };
  const bgTarget = bgAlt || (locale === 'bg' ? self : null);
  const enTarget = enAlt || (locale === 'en' ? self : null);
  const langSwitcher =
    '<div class="lang-switcher">' +
      '<a class="lang-btn' + (locale === 'bg' ? ' active' : '') + '" href="' +
        escapeHtml(bgTarget ? postPathFor('bg', bgTarget.slug) : '/blog.html?locale=bg') + '">БГ</a>' +
      '<a class="lang-btn' + (locale === 'en' ? ' active' : '') + '" href="' +
        escapeHtml(enTarget ? postPathFor('en', enTarget.slug) : '/blog.html?locale=en') + '">EN</a>' +
    '</div>';

  // hreflang alternates — only when the article really exists in both languages.
  let alternatesHtml = '';
  if (bgTarget && enTarget) {
    const bgUrl = siteUrl + postPathFor('bg', bgTarget.slug);
    const enUrl = siteUrl + postPathFor('en', enTarget.slug);
    alternatesHtml =
      '<link rel="alternate" hreflang="bg" href="' + escapeHtml(bgUrl) + '">\n' +
      '<link rel="alternate" hreflang="en" href="' + escapeHtml(enUrl) + '">\n' +
      '<link rel="alternate" hreflang="x-default" href="' + escapeHtml(bgUrl) + '">';
  }

  const metaBits = [
    post.category ? escapeHtml(post.category) : '',
    dateShown ? escapeHtml(dateShown) : '',
    authorName ? escapeHtml(authorName) : '',
    readLabel,
  ].filter(Boolean).join(' · ');

  return `<!DOCTYPE html>
<html lang="${locale}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(docTitle)}</title>
<meta name="description" content="${escapeHtml(description)}">
<link rel="canonical" href="${escapeHtml(canonical)}">
${alternatesHtml}
<meta property="og:type" content="article">
<meta property="og:site_name" content="420 Beans">
<meta property="og:title" content="${escapeHtml(pageTitle)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${escapeHtml(canonical)}">
${shareImage ? `<meta property="og:image" content="${escapeHtml(shareImage)}">` : ''}
<meta name="twitter:card" content="${shareImage ? 'summary_large_image' : 'summary'}">
<meta name="twitter:title" content="${escapeHtml(pageTitle)}">
<meta name="twitter:description" content="${escapeHtml(description)}">
${shareImage ? `<meta name="twitter:image" content="${escapeHtml(shareImage)}">` : ''}
${datePublished ? `<meta property="article:published_time" content="${escapeHtml(new Date(datePublished).toISOString())}">` : ''}
${dateModified ? `<meta property="article:modified_time" content="${escapeHtml(new Date(dateModified).toISOString())}">` : ''}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;700&family=Source+Serif+4:wght@400;600;700&display=swap">
<link rel="stylesheet" href="/style.css">
<script type="application/ld+json">${jsonLd(blogPosting)}</script>
<script type="application/ld+json">${jsonLd(breadcrumb)}</script>
</head>
<body class="page-simple">
<nav id="mainNav">
  <a href="/" class="nav-logo">420 <span>Beans</span></a>
  <div class="nav-right">
    <a href="/" class="nav-shop" id="shop-link">${shopLabel}</a>
    ${langSwitcher}
  </div>
</nav>
<main class="blog-main">
  <article class="blog-article">
    <p class="status-eyebrow">${blogLabel}</p>
    <h1 id="title" class="blog-title">${escapeHtml(post.title || 'Untitled')}</h1>
    <div class="blog-meta"><span>${metaBits}</span></div>
    ${renderCover(post, pageTitle)}
    ${renderIntro(post.excerpt || '', locale)}
    ${renderToc(prose.toc, locale)}
    <div id="content" class="prose">
${prose.html}
    </div>
    <div class="article-extras">
      <div class="article-shop-cta"><a class="btn-primary" id="shop-cta" href="/">${shopLabel}</a></div>
      ${renderRelated(opts.related || [], locale)}
    </div>
  </article>
</main>
<footer class="page-footer"><p>© 2026 420 Beans. ${locale === 'bg' ? 'Всички права запазени.' : 'All rights reserved.'}</p></footer>
<script>
document.querySelectorAll('img.blog-cover, img.related-cover, img.post-cover').forEach(function (img) {
  img.addEventListener('error', function () {
    var replacement = document.createElement('div');
    replacement.className = img.className.replace(/\\b(blog-cover|related-cover|post-cover)\\b/, '$1-fallback');
    replacement.setAttribute('aria-hidden', 'true');
    replacement.textContent = img.alt || '420 Beans';
    (img.parentNode || img).replaceWith(replacement);
  }, { once: true });
});
</script>
</body>
</html>`;
}

// Rendered when no publicly visible article matches the slug + locale.
function renderNotFoundPage(locale, opts = {}) {
  const lang = locale === 'en' ? 'en' : 'bg';
  const t = lang === 'bg'
    ? { title: 'Статията не е намерена', body: 'Статията, която търсите, не съществува или не е публикувана.', shop: 'Към магазина', blog: 'Всички статии' }
    : { title: 'Article not found', body: 'The article you are looking for does not exist or is not published.', shop: 'Shop', blog: 'All articles' };
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(t.title)} — 420 Beans</title>
<meta name="robots" content="noindex, nofollow">
<meta name="description" content="${escapeHtml(t.body)}">
<link rel="stylesheet" href="/style.css">
</head>
<body class="page-simple">
<nav id="mainNav"><a href="/" class="nav-logo">420 <span>Beans</span></a><div class="nav-right"><a href="/" class="nav-shop">${t.shop}</a></div></nav>
<main class="blog-main">
  <article class="blog-article">
    <p class="status-eyebrow">420 Beans</p>
    <h1 class="blog-title">${escapeHtml(t.title)}</h1>
    <p class="muted">${escapeHtml(t.body)}</p>
    <div class="article-shop-cta" style="margin-top:32px">
      <a class="btn-primary" href="/blog.html${lang === 'en' ? '?locale=en' : ''}">${t.blog}</a>
      <a class="btn-ghost" href="/" style="margin-left:12px">${t.shop}</a>
    </div>
  </article>
</main>
</body>
</html>`;
}

module.exports = {
  renderArticlePage,
  renderNotFoundPage,
  renderProse,
  renderToc,
  escapeHtml,
  safeUrl,
  postPathFor,
  jsonLd,
};
