/* Shared small SEO helper. No build step: canonical / og:url are derived from
   the origin the page is actually served from, so the same files work on
   preview URLs, vercel.app and a future custom domain.
   Static meta tags stay in the HTML for crawlers that do not run JS. */
(function () {
  'use strict';

  var DEFAULT_OG_IMAGE = '/images/Panoramica-de-la-finca-de-cafe-La-Esperanza-en-Huila-Colombia-600x800.jpg';

  var origin = '';
  try { origin = window.location.origin || ''; } catch (_) {}

  function absolute(path) {
    var p = path === undefined || path === null || path === '' ? '/' : String(path);
    if (/^https?:\/\//i.test(p)) return p;
    if (p.charAt(0) !== '/') p = '/' + p;
    return origin + p;
  }

  function ensureLink(rel) {
    var el = document.head.querySelector('link[rel="' + rel + '"]');
    if (!el) {
      el = document.createElement('link');
      el.setAttribute('rel', rel);
      document.head.appendChild(el);
    }
    return el;
  }

  function ensureMeta(key, useName) {
    var attr = useName ? 'name' : 'property';
    var el = document.head.querySelector('meta[' + attr + '="' + key + '"]');
    if (!el) {
      el = document.createElement('meta');
      el.setAttribute(attr, key);
      document.head.appendChild(el);
    }
    return el;
  }

  function setMeta(key, value, useName) {
    if (value === undefined || value === null) return;
    ensureMeta(key, !!useName).setAttribute('content', String(value));
  }

  function setCanonical(path) {
    ensureLink('canonical').setAttribute('href', absolute(path));
  }

  function currentPath() {
    try { return window.location.pathname + window.location.search; } catch (_) { return '/'; }
  }

  // title/description/canonical/og:* /twitter:* for a single page or article.
  function setPage(opts) {
    var o = opts || {};
    var title = o.title || '';
    var description = o.description || '';
    var image = absolute(o.image || DEFAULT_OG_IMAGE);
    var path = o.path || currentPath();
    var type = o.type || 'website';

    if (title) document.title = title;
    if (description) setMeta('description', description, true);
    setMeta('og:title', title || document.title);
    if (description) setMeta('og:description', description);
    setMeta('og:type', type);
    setMeta('og:url', absolute(path));
    setMeta('og:image', image);
    setCanonical(path);
    setMeta('twitter:card', 'summary_large_image', true);
    setMeta('twitter:title', title || document.title, true);
    if (description) setMeta('twitter:description', description, true);
    setMeta('twitter:image', image, true);
  }

  function setArticle(opts) {
    setPage(Object.assign({ type: 'article' }, opts || {}));
  }

  function setOgImage(src) {
    setMeta('og:image', absolute(src || DEFAULT_OG_IMAGE));
    setMeta('twitter:image', absolute(src || DEFAULT_OG_IMAGE), true);
  }

  window.SEO = {
    origin: origin,
    defaultOgImage: DEFAULT_OG_IMAGE,
    absolute: absolute,
    currentPath: currentPath,
    setMeta: setMeta,
    setCanonical: setCanonical,
    setPage: setPage,
    setArticle: setArticle,
    setOgImage: setOgImage
  };

  // /blog/<slug> and /en/blog/<slug> serve the article page; its canonical is
  // built from the loaded article, so no generic canonical may be written here.
  function isArticleRoute() {
    try { return /^\/(en\/)?blog\/[^/]+\/?$/.test(window.location.pathname); } catch (_) { return false; }
  }

  // Runs after parsing on purpose: while the parser is still inside <head>
  // the static tags further down do not exist yet, so writing now would leave
  // two <link rel="canonical"> / two og:image tags in the document.
  function initAuto() {
    // Pages opt in with <html data-seo-path="/blog.html">.
    var autoPath = null;
    try { autoPath = document.documentElement.getAttribute('data-seo-path'); } catch (_) {}
    if (autoPath && !isArticleRoute()) {
      setCanonical(autoPath);
      setMeta('og:url', absolute(autoPath));
    }

    // Fill an empty og:image so shares always have a preview.
    var ogImage = document.head.querySelector('meta[property="og:image"]');
    if (!ogImage || !ogImage.getAttribute('content')) setOgImage(DEFAULT_OG_IMAGE);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAuto);
  } else {
    initAuto();
  }
})();
