/* 420 BEANS — product-jsonld.js
   Builds schema.org Product structured data ONLY from real product fields.
   No invented prices, availability, brand, ratings or facts. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ProductLD = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CURRENCY = 'EUR'; // shop checkout uses eur; prices arrive in cents
  var PRICE_CURRENCY = CURRENCY;

  // Safe URL check for images + sharing. Accepts absolute http(s), root-,
  // path- and bare relative; rejects any explicitly named scheme (javascript:,
  // data:, vbscript:, …) and protocol-relative //host.
  function safeUrl(value) {
    var v = String(value == null ? '' : value).trim();
    if (!v) return '';
    if (/^(https?:\/\/|mailto:)/i.test(v)) return v;
    if (v.slice(0, 2) === '//') return '';
    if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return '';
    return v;
  }

  function absolutize(u, origin) {
    var v = safeUrl(u);
    if (!v) return '';
    if (/^https?:\/\//i.test(v)) return v;
    var base = String(origin || '').replace(/\/+$/, '');
    if (v.charAt(0) !== '/') v = '/' + v;
    return base + v;
  }

  function jsonSafe(value) {
    return JSON.stringify(value)
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026');
  }

  function pickName(p, locale, id) {
    var preferred = p['_' + locale] || p[locale] || {};
    if (preferred && preferred.name) return String(preferred.name);
    var bg = p._bg || p.bg || {};
    var en = p._en || p.en || {};
    if (bg && bg.name) return String(bg.name);
    if (en && en.name) return String(en.name);
    if (p.name) return String(p.name);
    return '';   // no invented name (no id-derived placeholder)
  }

  function pickDescription(p, locale) {
    var localized = p['_' + locale] || p[locale] || {};
    var fields = ['notes', 'description', 'process', 'region'];
    for (var i = 0; i < fields.length; i++) {
      if (localized && localized[fields[i]]) return String(localized[fields[i]]);
    }
    // Cross-locale fallbacks (real data only, no invention)
    var bg = p._bg || p.bg || {};
    var en = p._en || p.en || {};
    for (var j = 0; j < fields.length; j++) {
      if (bg[fields[j]]) return String(bg[fields[j]]);
      if (en[fields[j]]) return String(en[fields[j]]);
    }
    return p.description ? String(p.description) : '';
  }

  function build(p, opts) {
    var o = opts || {};
    if (!p) return null;
    var id = p.id || p.pid || o.id || '';
    var name = pickName(p, o.locale === 'en' ? 'en' : 'bg', id);
    if (!name) return null;

    var origin = String(o.origin || '').replace(/\/+$/, '');
    var url = o.url || (origin + '/product.html?id=' + encodeURIComponent(String(id)));
    var image = absolutize(p.image || p.image_url || '', origin);

    var priceCents = Number(p.price);
    var offers = null;
    if (Number.isFinite(priceCents) && priceCents > 0) {
      offers = {
        '@type': 'Offer',
        price: (priceCents / 100).toFixed(2),
        priceCurrency: PRICE_CURRENCY,
        url: url,
      };
      // Only output availability when the API actually provides it.
      if (p.availability) offers.availability = String(p.availability);
      if (p.priceValidUntil) offers.priceValidUntil = String(p.priceValidUntil);
    }

    var ld = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: name,
      url: url,
    };
    var description = pickDescription(p, o.locale === 'en' ? 'en' : 'bg');
    if (description) ld.description = description;
    if (image) ld.image = [image];
    if (offers) ld.offers = offers;
    // Optional, only when present in real data:
    if (p.brand) ld.brand = { '@type': 'Brand', name: String(p.brand) };
    if (p.sku) ld.sku = String(p.sku);
    return ld;
  }

  function render(list, opts) {
    var items = (list || []).map(function (p) { return build(p, opts); }).filter(Boolean);
    return items;
  }

  function inject(elementId, list, opts) {
    var el = document.getElementById(elementId);
    if (!el) return [];
    var items = render(list, opts);
    el.textContent = jsonSafe(items);
    return items;
  }

  return { build: build, render: render, inject: inject, jsonSafe: jsonSafe, CURRENCY: CURRENCY };
});
