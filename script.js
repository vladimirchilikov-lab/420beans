/* ═══════════════════════════════════════════════════════
   420 BEANS — script.js
   Products loaded dynamically from /api/products (Supabase)
   Texts: defaults in i18n.js, then _data/texts.json, then admin
   overrides from /api/content. Settings: _data/settings.json + admin.
═══════════════════════════════════════════════════════ */

/* ─────────────────────────────────────────────────────
   RUNTIME STATE
───────────────────────────────────────────────────────*/
let CATALOG  = {};
let CONFIG   = {
  STRIPE_PUBLISHABLE_KEY: 'pk_test_REPLACE',
  SITE_URL: window.location.origin,
};

// Праг за безплатна доставка в евро (може да се променя от админ панела)
let FREE_SHIPPING_THRESHOLD = 35; // €35

/* ─────────────────────────────────────────────────────
   LOAD DATA
───────────────────────────────────────────────────────*/
let loadDataInFlight = false;

function fetchWithTimeout(url, opts = {}, ms = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(url, { ...opts, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function renderProductsError(message) {
  const grid = document.getElementById('productGrid');
  if (!grid) return;
  const msg = message || 'Unable to load products.';
  grid.innerHTML = `<div class="cart-empty" style="grid-column:1/-1"><p>${escapeHtml(msg)}</p><button type="button" class="btn-checkout" style="margin-top:12px;max-width:220px" onclick="window.retryLoadProducts && window.retryLoadProducts()">Retry</button></div>`;
}

async function retryLoadProducts() {
  if (loadDataInFlight) return;
  const grid = document.getElementById('productGrid');
  if (grid) grid.innerHTML = '<p class="cart-empty" style="grid-column:1/-1">Loading products…</p>';
  await loadData();
}

/* Deterministic presentation + original-photo mapping for three products whose
   DB image_url points to a missing object. Real photos were uploaded to the
   production `products` bucket under short names. No DB changes required. */
const REAL_PHOTOS = {
  chort:  'https://qgqgxlzrvltzmtpnldfx.supabase.co/storage/v1/object/public/products/420_Zarna_CHORT_AMAC.webp',
  meissa: 'https://qgqgxlzrvltzmtpnldfx.supabase.co/storage/v1/object/public/products/420_Zarna_MEISSA_AUR.webp',
  albireo:'https://qgqgxlzrvltzmtpnldfx.supabase.co/storage/v1/object/public/products/420_Zarna_ALBIREO_AFR.webp'
};
function realImageFor(name, fallback) {
  const n = String(name || '').toLowerCase();
  if (n.startsWith('chort amac'))   return REAL_PHOTOS.chort;
  if (n.startsWith('meissa aur'))  return REAL_PHOTOS.meissa;
  if (n.startsWith('albireo afr')) return REAL_PHOTOS.albireo;
  return fallback || '';
}
function realPresentationFor(name, fallback) {
  const n = String(name || '').toLowerCase();
  let pres = fallback || '';
  if (!pres) {
    if (n.startsWith('chort amac'))   pres = 'https://qgqgxlzrvltzmtpnldfx.supabase.co/storage/v1/object/public/products/420_Zarna_CHORT_AMAC.webp';
    else if (n.startsWith('meissa aur'))  pres = 'https://qgqgxlzrvltzmtpnldfx.supabase.co/storage/v1/object/public/products/420_Zarna_MEISSA_AUR.webp';
    else if (n.startsWith('albireo afr')) pres = 'https://qgqgxlzrvltzmtpnldfx.supabase.co/storage/v1/object/public/products/420_Zarna_ALBIREO_AFR.webp';
  }
  return pres;
}

async function loadData() {
  if (loadDataInFlight) return;
  loadDataInFlight = true;
  try {
    const [productsRes, settingsRes, textsRes, contentRes] = await Promise.all([
      fetchWithTimeout('/api/products', {}, 8000).catch(() => ({ ok: false })),
      fetchWithTimeout('./_data/settings.json', {}, 5000).catch(() => ({ ok: false })),
      fetchWithTimeout('./_data/texts.json', {}, 5000).catch(() => ({ ok: false })),
      fetchWithTimeout('/api/content', {}, 5000).catch(() => ({ ok: false })),
    ]);

    // Texts: _data/texts.json first, then admin overrides from the database
    if (textsRes.ok) applyTextsJson(await textsRes.json());
    let content = {};
    try { if (contentRes.ok) content = await contentRes.json(); } catch (_) { content = {}; }
    applyTextOverrides(content.texts);

    // Products: API is the primary source (Supabase when configured, else
    // products.json on the server). Never override a successful API response
    // (including an empty one) with the local catalog.
    let products = null;
    let productSource = 'none';
    let apiResponded = false;
    if (productsRes.ok) {
      try {
        const raw = await productsRes.json();
        apiResponded = true;
        if (Array.isArray(raw)) {
          products = raw;
          productSource = 'api';
        } else if (raw && Array.isArray(raw.products)) {
          products = raw.products;
          productSource = raw.source || 'api';
        }
        console.info('Products loaded from API:', { source: productSource, count: (products || []).length });
      } catch (e) {
        console.warn('Products API parse error:', e && e.message);
      }
    }

    if (!apiResponded) {
      // API unavailable: try the static products.json, then the built-in catalog.
      // products.json is authored in euros; the rest of the frontend works in
      // cents, exactly like /api/products does when it serves the same file.
      try {
        const staticRes = await fetchWithTimeout('./products.json', {}, 5000);
        if (staticRes.ok) {
          const staticData = await staticRes.json();
          const staticList = Array.isArray(staticData) ? staticData : (staticData.products || []);
          products = staticList.map(p => ({
            ...p,
            price: Math.round(Number(p.price || 0) * 100),
            price_500: p.price_500 != null ? Math.round(Number(p.price_500) * 100) : undefined,
            price_1000: p.price_1000 != null ? Math.round(Number(p.price_1000) * 100) : undefined,
          }));
          productSource = 'static';
        }
      } catch (_) { products = null; }
    }

    if (Array.isArray(products)) {
      CATALOG = {};
      products.forEach(p => {
        const enName = p.en?.name || p.name || '';
        const bgName = p.bg?.name || p.name || '';
        CATALOG[p.id] = {
          en:         enName,
          bg:         bgName,
          price:      p.price,
          price_500:  p.price_500,
          price_1000: p.price_1000,
          roast:      p.roast  || 0,
          stripeLink: p.stripeLink || '',
          color:      'linear-gradient(160deg,#1A1512,#2C1810)',
          image:      realImageFor(enName, p.image  || p.image_url || ''),
          presentation_image: realPresentationFor(enName, p.presentation || p.presentation_image || p.presentationImage || ''),
           category:   p.category || 'filter',
          badge:      p.badge  || '',
          _en: p.en || { name: enName, region: p.category || '', notes: p.description || '', process: '' },
          _bg: p.bg || { name: bgName, region: p.category || '', notes: p.description || '', process: '' },
        };
      });
      renderProducts(products);

      // Populate marquee from real products (used if settings.marquee not set)
      window._productsForMarquee = products;
      window._productSource = productSource;
      notifyProductsLoaded();
    } else if (products !== null && products !== undefined) {
      // Products array exists but is not a valid array (e.g., API returned {products: [...]} format
      // or other edge case). Try to extract products from wrapper format.
      let extractedProducts = [];
      if (Array.isArray(products)) {
        extractedProducts = products;
      } else if (typeof products === 'object' && products !== null) {
        // Handle { products: [...] } wrapper format from API
        if (Array.isArray(products.products)) {
          extractedProducts = products.products;
        } else if (Array.isArray(products.data)) {
          extractedProducts = products.data;
        }
      }
      if (extractedProducts.length > 0) {
        products = extractedProducts;
        CATALOG = {};
        products.forEach(p => {
          const enName = p.en?.name || p.name || '';
          const bgName = p.bg?.name || p.name || '';
          CATALOG[p.id] = {
            en:         enName,
            bg:         bgName,
            price:      p.price,
            price_500:  p.price_500,
            price_1000: p.price_1000,
            roast:      p.roast  || 0,
            stripeLink: p.stripeLink || '',
            color:      'linear-gradient(160deg,#1A1512,#2C1810)',
             image:      realImageFor(enName, p.image  || p.image_url || ''),
             presentation_image: realPresentationFor(enName, p.presentation || p.presentation_image || p.presentationImage || ''),
             category:   p.category || 'filter',
            badge:      p.badge  || '',
            _en: p.en || { name: enName, region: p.category || '', notes: p.description || '', process: '' },
            _bg: p.bg || { name: bgName, region: p.category || '', notes: p.description || '', process: '' },
          };
        });
        renderProducts(products);
        window._productSource = productSource || 'api';
        notifyProductsLoaded();
      } else {
        // No extractable products - do not show stale/fake sample catalog
        renderCatalogUnavailable();
      }
    } else {
      renderCatalogUnavailable();
    }

    // Settings: _data/settings.json first, admin settings from the database on top
    let settings = {};
    if (settingsRes.ok) {
      try { settings = await settingsRes.json(); } catch (_) { settings = {}; }
    }
    settings = { ...settings, ...(content.settings || {}) };
    if (settings.stripePublishableKey && !settings.stripePublishableKey.includes('REPLACE')) {
      CONFIG.STRIPE_PUBLISHABLE_KEY = settings.stripePublishableKey;
    }
    applySiteSettings(settings);

  } catch (err) {
    console.warn('Data load error:', err.message);
    try { renderCatalogUnavailable(); } catch (_) { renderProductsError('Unable to load products. Please retry.'); }
  } finally {
    loadDataInFlight = false;
  }
}

/* ─────────────────────────────────────────────────────
   SITE SETTINGS (contact, socials, free-shipping threshold, marquee)
───────────────────────────────────────────────────────*/
function applySiteSettings(s) {
  if (!s) return;

  const threshold = Number(s.freeShippingThreshold);
  if (isFinite(threshold) && threshold > 0) FREE_SHIPPING_THRESHOLD = threshold;

  if (typeof s.contactEmail === 'string' && s.contactEmail.includes('@')) {
    $$('a[href^="mailto:"]').forEach(a => { a.href = 'mailto:' + s.contactEmail; });
  }

  const socials = { Instagram: s.instagramUrl, Facebook: s.facebookUrl, TikTok: s.tiktokUrl };
  Object.keys(socials).forEach(name => {
    const url = socials[name];
    const link = $(`.footer-social a[aria-label="${name}"]`);
    if (!link) return;
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener';
    }
  });

  // Marquee: use settings.marquee if defined, otherwise fall back to product regions
  const track = $('.marquee-track');
  if (track) {
    let items = [];
    if (Array.isArray(s.marquee) && s.marquee.length) {
      items = s.marquee.map(x => String(x).trim()).filter(Boolean);
    } else if (Array.isArray(window._productsForMarquee) && window._productsForMarquee.length) {
      const lang = document.documentElement.lang || 'en';
      items = window._productsForMarquee
        .map(p => {
          const region = (lang === 'bg' && p._bg?.region) ? p._bg.region : (p._en?.region || p.region || '');
          // fallback to product name if region is missing
          return region.trim() || (lang === 'bg' ? (p._bg?.name || p.bg?.name || p._en?.name || '') : (p._en?.name || p.en?.name || ''));
        })
        .map(r => String(r).trim()).filter(Boolean);
    }
    if (items.length) {
      const once = items
        .map(x => `<span class="marquee-item">${escapeHtml(x)}</span><span class="marquee-dot">·</span>`)
        .join('');
      track.innerHTML = once + once;
      // Start animation only after content is populated
      track.classList.add('is-ready');
    }
  }
}

/* ─────────────────────────────────────────────────────
   RENDER PRODUCTS
───────────────────────────────────────────────────────*/
function renderProducts(products) {
  const grid = document.getElementById('productGrid');
  if (!grid) return;
  try {
  if (!products || !products.length) {
    grid.innerHTML = '<p class="cart-empty" style="grid-column:1/-1">No products available.</p>';
    return;
  }

  const bagStyles = ['bag-1', 'bag-2', 'bag-3'];
  let bagIdx = 0;
  const delays = ['', 'reveal-delay-1', 'reveal-delay-2'];

  grid.innerHTML = products.map((p, i) => {
    const pid = safeId(p.id);
    if (!pid) return '';
    const isMerch = p.category === 'merch';
    const delay   = delays[i % 3];
    const badge   = p.badge === 'bestseller'
      ? `<div class="product-badge" data-i18n="shop.bestseller">Best Seller</div>`
      : p.badge === 'new'
        ? `<div class="product-badge badge-dark" data-i18n="shop.new">New</div>`
        : '';

    let visual = '';
    const enName = p.en?.name || p.name || '';
    const productImage = safeImageUrl(realImageFor(enName, p.image || p.image_url || ''));
    if (productImage) {
      visual = `<div class="product-visual"><img src="${escapeAttr(productImage)}" alt="${escapeAttr(enName)}" class="product-img" loading="lazy" onerror="this.onerror=null;this.style.display='none'"></div>`;
    } else if (isMerch) {
      visual = `<div class="product-visual merch-visual merch-${escapeAttr(p.id)}"><div class="merch-shape"><span class="merch-brand-tag">420 Beans</span><span class="merch-sub-tag">${escapeHtml(enName)}</span></div></div>`;
    } else {
      const bagClass = bagStyles[bagIdx % bagStyles.length];
      bagIdx++;
      visual = `<div class="product-visual ${bagClass}"><div class="bag-shape"><div class="bag-stripe"></div><div class="bag-circle"><div class="bag-circle-inner"></div></div><div class="bag-label">420B</div></div></div>`;
    }

    const roast = Number(p.roast) || 0;
    const roastBar = (!isMerch && roast > 0) ? `
      <div class="product-roast-bar">
        <span class="roast-label" data-i18n="shop.roastLevel">Roast</span>
        <div class="roast-track"><div class="roast-fill" data-roast="${roast}"></div></div>
      </div>` : '';

    const enProcess = p.en?.process || '';
    const processTag = (!isMerch && enProcess) ? `<p class="product-process" data-product-id="${escapeAttr(p.id)}" data-field="process">${escapeHtml(enProcess)}</p>` : '';
    const enRegion = p.en?.region || p.category || '';
    const enNotes  = p.en?.notes  || p.description || '';

    // Weight selector — само за кафе, не мърч
    const priceCents = Number(p.price) || 0;
    const price500Cents = Number(p.price_500) || priceCents * 2;
    const price1000Cents = Number(p.price_1000) || priceCents * 4;
    const price250 = priceCents / 100;
    const price500 = price500Cents / 100;
    const price1000 = price1000Cents / 100;

    const weightSelector = !isMerch ? `
      <div class="weight-selector" onclick="event.stopPropagation()">
        <button class="weight-btn active" data-weight="250" data-price="${priceCents}" onclick="selectWeight(this, '${pid}')">250г</button>
        <button class="weight-btn" data-weight="500" data-price="${price500Cents}" onclick="selectWeight(this, '${pid}')">500г</button>
        <button class="weight-btn" data-weight="1000" data-price="${price1000Cents}" onclick="selectWeight(this, '${pid}')">1кг</button>
      </div>` : '';

    return `
    <article class="product-card ${isMerch ? 'product-card-merch' : ''} reveal ${delay}"
             data-category="${escapeAttr(p.category || 'filter')}"
             data-product-id="${pid}"
             onclick="window.location.href='product.html?id=${encodeURIComponent(pid)}'">
      ${visual}
      ${badge}
      <div class="product-info">
        <p class="product-region" data-product-id="${pid}" data-field="region">${escapeHtml(enRegion)}</p>
        <h3 class="product-name" data-product-id="${pid}" data-field="name">${escapeHtml(enName)}</h3>
        ${processTag}
        <p class="product-notes" data-product-id="${pid}" data-field="notes">${escapeHtml(enNotes)}</p>
        ${roastBar}
        ${weightSelector}
        <div class="product-footer">
          <span class="product-price" id="price-${pid}">€${price250.toFixed(2)}</span>
          <button class="product-add"
                  onclick="event.stopPropagation(); addToCart('${pid}')"
                  aria-label="${escapeAttr(t('shop.addToCart'))}"
                  data-i18n-aria-label="shop.addToCart">+</button>
        </div>
      </div>
    </article>`;
  }).join('');

  applyTranslations();
  initReveal();
  initFilters();
  initRoastBars();
  initCursor();
  applyProductLanguage();
  // Schema.org Product JSON-LD for the listed products (real API data only).
  injectProductsJsonLd(products);
  } catch (err) {
    console.error('renderProducts failed:', err);
    renderProductsError('Unable to load products. Please retry.');
  }
}

/* ─────────────────────────────────────────────────────
   PRODUCT JSON-LD (schema.org) — real API data only
───────────────────────────────────────────────────────*/
function injectProductsJsonLd(products) {
  if (!window.ProductLD) return;
  window.ProductLD.inject('products-jsonld', products || [], { origin: location.origin, locale: lang === 'en' ? 'en' : 'bg' });
}
function reinjectProductsJsonLdFromCatalog() {
  const list = Object.keys(CATALOG).map(id => Object.assign({ id }, CATALOG[id]));
  injectProductsJsonLd(list);
}
try { window.addEventListener('lang:changed', reinjectProductsJsonLdFromCatalog); } catch (_) {}

/* ─────────────────────────────────────────────────────
   WEIGHT SELECTOR
───────────────────────────────────────────────────────*/
// Пази избраното тегло и цена за всеки продукт
const selectedWeight = (window.selectedWeight = window.selectedWeight || {}); // { productId: { weight: 250, price: 1200 } }

function selectWeight(btn, productId) {
  // Деактивирай останалите бутони в същия selector
  const selector = btn.closest('.weight-selector');
  selector.querySelectorAll('.weight-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');

  const weight = parseInt(btn.getAttribute('data-weight'));
  const price  = parseInt(btn.getAttribute('data-price'));

  selectedWeight[productId] = { weight, price };

  // Обнови показаната цена
  const priceEl = document.getElementById(`price-${productId}`);
  if (priceEl) priceEl.textContent = `€${(price / 100).toFixed(2)}`;
}

function getSelectedWeight(productId) {
  return selectedWeight[productId] || { weight: 250, price: CATALOG[productId]?.price || 0 };
}

/* ─────────────────────────────────────────────────────
   APPLY LANGUAGE TO DYNAMIC PRODUCT TEXT
───────────────────────────────────────────────────────*/
function applyProductLanguage() {
  $$('[data-product-id][data-field]').forEach(el => {
    const id    = el.getAttribute('data-product-id');
    const field = el.getAttribute('data-field');
    const prod  = CATALOG[id];
    if (!prod) return;
    const translations = lang === 'bg' ? prod._bg : prod._en;
    if (translations && translations[field] !== undefined) {
      el.textContent = translations[field];
    }
  });
}

/* ─────────────────────────────────────────────────────
   CATALOG UNAVAILABLE (no stale/fake products)
───────────────────────────────────────────────────────*/
function clearCatalogForSafety() {
  CATALOG = {};
  window._productSource = 'unavailable';
  window.CATALOG = CATALOG;
}

function notifyProductsLoaded() {
  window.CATALOG = CATALOG;
  try { window.dispatchEvent(new CustomEvent('products:loaded', { detail: { source: window._productSource || 'unknown' } })); } catch (_) {}
}

function renderCatalogUnavailable() {
  clearCatalogForSafety();
  renderProductsError(lang === 'bg'
    ? 'Продуктите не могат да бъдат заредени в момента. Моля, опитайте отново.'
    : 'Products cannot be loaded right now. Please try again.');
  notifyProductsLoaded();
}


/* ─────────────────────────────────────────────────────
   STATE
───────────────────────────────────────────────────────*/
let lang = (function () {
  try { return localStorage.getItem('lang') || 'bg'; } catch (_) { return 'bg'; }
})();
let cart = [];
let checkoutInFlight = false;
const CART_KEY = '420beans_cart';

function saveCart() {
  try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch (_) {}
}

function normalizeCart(raw) {
  if (typeof window !== 'undefined' && window.CartUtils && typeof window.CartUtils.normalizeCartItems === 'function') {
    return window.CartUtils.normalizeCartItems(raw, typeof CATALOG !== 'undefined' ? CATALOG : null);
  }
  if (!Array.isArray(raw)) return [];
  const allowedWeights = new Set([250, 500, 1000]);
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = safeId(item.id);
    if (!id) continue;
    const weight = Number(item.weight);
    if (!allowedWeights.has(weight)) continue;
    const qty = Math.min(20, Math.max(1, Math.round(Number(item.qty))));
    if (!Number.isFinite(qty)) continue;
    let price = Math.round(Number(item.price));
    if (!Number.isFinite(price) || price < 0 || price > 10000000) price = 0;
    const p = typeof CATALOG !== 'undefined' ? CATALOG[id] : null;
    if (p) {
      const catalogPrice = weight === 1000 ? p.price1000 : weight === 500 ? p.price500 : p.price;
      if (Number.isFinite(catalogPrice) && catalogPrice >= 0) price = catalogPrice;
    }
    const existing = out.find(i => i.id === id && i.weight === weight);
    if (existing) existing.qty = Math.min(20, existing.qty + qty);
    else out.push({ id, qty, weight, price });
  }
  return out.slice(0, 50);
}

function loadCart() {
  try {
    const raw = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
    cart = normalizeCart(raw);
  } catch (_) {
    cart = [];
  }
}

/* ─────────────────────────────────────────────────────
   HELPERS
───────────────────────────────────────────────────────*/
function t(key) { return I18N[lang]?.[key] ?? I18N.en[key] ?? key; }
function $(sel, ctx) { return (ctx || document).querySelector(sel); }
function $$(sel, ctx) { return Array.from((ctx || document).querySelectorAll(sel)); }

/* ─────────────────────────────────────────────────────
   i18n
───────────────────────────────────────────────────────*/
// A1.27/H1: only these keys may render limited inline HTML formatting.
// Unknown keys must fall back to textContent even if marked data-i18n-html.
const HTML_I18N_KEYS = new Set(['hero.title', 'about.heading', 'process.title', 'sub.title']);

function sanitizeI18nHtml(value) {
  const input = String(value ?? '');
  if (!input) return '';
  // Fail-closed: any dangerous pattern rejects the whole value.
  if (/javascript\s*:|data\s*:|vbscript\s*:|on[a-z]+\s*=/i.test(input)) return null;

  const parser = typeof DOMParser !== 'undefined' ? new DOMParser() : null;
  if (!parser) return null;
  const doc = parser.parseFromString(`<div>${input}</div>`, 'text/html');
  const root = doc.body && doc.body.firstElementChild;
  if (!root) return null;

  function renderNode(node) {
    if (node.nodeType === 3) return document.createTextNode(node.nodeValue || '');
    if (node.nodeType !== 1) return document.createTextNode('');
    const tag = node.tagName.toLowerCase();
    if (tag === 'br') {
      if (node.attributes.length > 0 || node.childNodes.length > 0) return null;
      return document.createElement('br');
    }
    if (tag === 'em' || tag === 'strong' || tag === 'span') {
      if (node.attributes.length > 1) return null;
      if (node.attributes.length === 1) {
        const cls = node.getAttribute('class');
        if (cls !== 'text-warm') return null;
      }
      const el = document.createElement(tag);
      if (node.attributes.length === 1) el.setAttribute('class', 'text-warm');
      for (const child of Array.from(node.childNodes)) {
        const rendered = renderNode(child);
        if (!rendered) return null;
        el.appendChild(rendered);
      }
      return el;
    }
    return null;
  }

  const container = document.createElement('div');
  for (const child of Array.from(root.childNodes)) {
    const rendered = renderNode(child);
    if (!rendered) return null;
    container.appendChild(rendered);
  }
  return container.innerHTML;
}

function applyTranslations() {
  $$('[data-i18n]').forEach(el => { el.textContent = t(el.getAttribute('data-i18n')); });
  $$('[data-i18n-html]').forEach(el => {
    const key = el.getAttribute('data-i18n-html');
    const value = t(key);
    if (HTML_I18N_KEYS.has(key)) {
      const safe = sanitizeI18nHtml(value);
      if (safe !== null) {
        el.innerHTML = safe;
        return;
      }
    }
    // Defense in depth: unknown/disallowed HTML keys or invalid markup render as plain text.
    el.textContent = value;
  });
  $$('[data-i18n-placeholder]').forEach(el => { el.placeholder = t(el.getAttribute('data-i18n-placeholder')); });
  $$('[data-i18n-aria-label]').forEach(el => { el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria-label'))); });
}

function setLang(l) {
  lang = l;
  try { localStorage.setItem('lang', l); } catch (_) {}
  $('#btnBG').classList.toggle('active', l === 'bg');
  $('#btnEN').classList.toggle('active', l === 'en');
  document.documentElement.lang = l;
  applyTranslations();
  applyProductLanguage();
  updateCartUI();
  resetChat();
  try { window.dispatchEvent(new CustomEvent('lang:changed', { detail: { lang: l } })); } catch (_) {}
}

/* ─────────────────────────────────────────────────────
   SHIPPING BANNER
───────────────────────────────────────────────────────*/
function updateShippingBanner() {
  const banner = $('#shipping-banner');
  if (!banner) return;

  const total = cart.reduce((a, i) => {
    const w = getSelectedWeight(i.id);
    return a + (w.price / 100) * i.qty;
  }, 0);

  const remaining = FREE_SHIPPING_THRESHOLD - total;

  if (remaining <= 0) {
    banner.textContent = t('shipping.free');
    banner.style.background = '#2a4a1a';
    banner.style.color = '#c8f04a';
  } else {
    const msg = t('shipping.banner').replace('{amount}', remaining.toFixed(2));
    banner.textContent = msg;
    banner.style.background = '#1a1a1a';
    banner.style.color = '#f0f0f0';
  }
  banner.style.display = 'block';
}

/* ─────────────────────────────────────────────────────
   SCROLL EFFECTS
───────────────────────────────────────────────────────*/
function initScrollEffects() {
  const nav = $('nav#mainNav');
  if (!nav) return;
  window.addEventListener('scroll', () => {
    nav.classList.toggle('scrolled', window.scrollY > 60);
  }, { passive: true });
}

/* ─────────────────────────────────────────────────────
   CUSTOM CURSOR
───────────────────────────────────────────────────────*/
function initCursor() {
  const cursor = $('#cursor');
  const ring   = $('#cursorRing');
  if (!cursor || !ring) return;
  const finePointer = window.matchMedia('(pointer: fine)').matches || window.matchMedia('(any-pointer: fine)').matches;
  if (!finePointer) return;
  if (window.__cursorInitialized) {
    // Refresh hover targets for dynamically rendered elements without duplicating move listener.
    attachCursorHoverTargets(cursor, ring);
    return;
  }
  window.__cursorInitialized = true;
  document.body.classList.add('has-custom-cursor');
  document.addEventListener('mousemove', e => {
    cursor.style.left = e.clientX + 'px';
    cursor.style.top  = e.clientY + 'px';
    setTimeout(() => { ring.style.left = e.clientX + 'px'; ring.style.top = e.clientY + 'px'; }, 80);
  }, { passive: true });
  attachCursorHoverTargets(cursor, ring);
}

function attachCursorHoverTargets(cursor, ring) {
  $$('a, button, .product-card, .nav-cart').forEach(el => {
    if (el.dataset.cursorBound === '1') return;
    el.dataset.cursorBound = '1';
    el.addEventListener('mouseenter', () => { cursor.style.transform = 'translate(-50%,-50%) scale(2.2)'; cursor.style.background = 'var(--warm)'; ring.style.opacity = '0.8'; });
    el.addEventListener('mouseleave', () => { cursor.style.transform = 'translate(-50%,-50%) scale(1)'; cursor.style.background = 'var(--ink)'; ring.style.opacity = '0.4'; });
  });
}

/* ─────────────────────────────────────────────────────
   SCROLL REVEAL
───────────────────────────────────────────────────────*/
function initReveal() {
  if (!window.__revealObs) {
    window.__revealObs = new IntersectionObserver(entries => {
      entries.forEach(e => { if (e.isIntersecting) e.target.classList.add('visible'); });
    }, { threshold: 0.1 });
  }
  $$('.reveal').forEach(el => { if (!el.dataset.revealBound) { el.dataset.revealBound='1'; window.__revealObs.observe(el); } });
}

/* ─────────────────────────────────────────────────────
   FILTER BUTTONS
───────────────────────────────────────────────────────*/
function initFilters() {
  $$('.filter-btn').forEach(btn => {
    if (btn.dataset.filterBound === '1') return;
    btn.dataset.filterBound = '1';
    btn.addEventListener('click', function () {
      $$('.filter-btn').forEach(b => b.classList.remove('active'));
      this.classList.add('active');
      const filter = this.getAttribute('data-filter') || 'all';
      $$('.product-card').forEach(card => {
        if (filter === 'all') { card.classList.remove('hidden'); return; }
        const cats = (card.getAttribute('data-category') || '').split(' ');
        card.classList.toggle('hidden', !cats.includes(filter));
      });
    });
  });
}

/* ─────────────────────────────────────────────────────
   TOAST
───────────────────────────────────────────────────────*/
function showToast(msg) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2400);
}

/* ─────────────────────────────────────────────────────
   ERROR BANNER
───────────────────────────────────────────────────────*/
function showError(msg) {
  const banner = $('#errorBanner');
  if (!banner) return;
  $('#errorMsg').textContent = msg;
  banner.classList.add('show');
  setTimeout(hideError, 6000);
}
function hideError() { $('#errorBanner')?.classList.remove('show'); }

/* ─────────────────────────────────────────────────────
   CART
───────────────────────────────────────────────────────*/
function addToCart(id) {
  const pid = safeId(id);
  if (!pid) return;
  if (typeof CATALOG !== 'undefined' && Object.keys(CATALOG).length > 0 && !CATALOG[pid]) return;
  const sel = getSelectedWeight(pid);
  const weight = [250, 500, 1000].includes(Number(sel.weight)) ? Number(sel.weight) : 250;
  const price = Number.isFinite(Number(sel.price)) ? Math.round(Number(sel.price)) : 0;
  const item = cart.find(i => i.id === pid && i.weight === weight);
  if (item) item.qty = Math.min(20, item.qty + 1);
  else cart.push({ id: pid, qty: 1, weight, price });

  updateCartUI();
  showToast(t('cart.added'));

  const badge = $('#cartBadge');
  if (badge) {
    badge.style.transform = 'scale(1.6)';
    setTimeout(() => (badge.style.transform = ''), 200);
  }
  openCart();
}

function changeQty(id, weight, delta) {
  const pid = safeId(id);
  const w = Number(weight);
  const item = cart.find(i => i.id === pid && i.weight === w);
  if (!item) return;
  item.qty = Math.min(20, Math.max(0, (Number(item.qty) || 0) + Number(delta)));
  if (item.qty <= 0) cart = cart.filter(i => !(i.id === pid && i.weight === w));
  updateCartUI();
}

function removeFromCart(id, weight) {
  cart = cart.filter(i => !(i.id === id && i.weight === weight));
  updateCartUI();
}

function updateCartUI() {
  const count = cart.reduce((a, i) => a + i.qty, 0);
  $$('#cartCount').forEach(el => (el.textContent = count));
  const badge = $('#cartBadge');
  if (badge) { badge.textContent = count; badge.classList.toggle('visible', count > 0); }

  const body   = $('#cartBody');
  const footer = $('#cartFooter');
  if (!body) return;

  if (!cart.length) {
    const [l1, l2 = ''] = t('cart.empty').split('\n');
    body.innerHTML = `<div class="cart-empty">${l1}<br>${l2}</div>`;
    if (footer) footer.style.display = 'none';
    saveCart();
    updateShippingBanner();
    return;
  }

  if (footer) footer.style.display = 'block';

  if (typeof CATALOG !== 'undefined' && Object.keys(CATALOG).length > 0) {
    const before = cart.length;
    cart = cart.filter(i => CATALOG[safeId(i.id)]);
    if (cart.length !== before) saveCart();
    if (!cart.length) {
      const [l1, l2 = ''] = t('cart.empty').split('\n');
      body.innerHTML = `<div class="cart-empty">${l1}<br>${l2}</div>`;
      if (footer) footer.style.display = 'none';
      updateShippingBanner();
      return;
    }
  }

  body.innerHTML = cart.map(item => {
    const p    = CATALOG[item.id];
    if (!p) return '';
    const id   = safeId(item.id);
    if (!id) return '';
    const name = lang === 'bg' ? p.bg : p.en;
    const imgUrl = safeImageUrl(p.image);
    const color = /^[#a-zA-Z0-9(),.%\s-]{1,60}$/.test(String(p.color || '')) ? p.color : '#e8e0d8';
    const img  = imgUrl
      ? `<img src="${escapeAttr(imgUrl)}" alt="${escapeAttr(name)}" class="cart-item-visual" style="object-fit:cover">`
      : `<div class="cart-item-visual" style="background:${escapeAttr(color)}"></div>`;
    const weight = Number(item.weight) || 250;
    const qty = Math.min(20, Math.max(1, Number(item.qty) || 1));
    const catalogPrice = weight === 1000 ? p.price1000 : weight === 500 ? p.price500 : p.price;
    const displayPrice = Number.isFinite(catalogPrice) ? catalogPrice : item.price;
    item.price = displayPrice; // keep in sync with catalog for persistence
    const weightLabel = weight === 1000 ? '1кг' : `${weight}г`;
    return `
      <div class="cart-item">
        ${img}
        <div class="cart-item-info">
          <div class="cart-item-name">${escapeHtml(name)} <span style="opacity:0.5;font-size:11px">${weightLabel}</span></div>
          <div class="cart-item-price">€${(displayPrice / 100).toFixed(2)}</div>
          <div class="qty-controls">
            <button class="qty-btn" onclick="changeQty('${id}', ${weight}, -1)">−</button>
            <span class="qty-num">${qty}</span>
            <button class="qty-btn" onclick="changeQty('${id}', ${weight}, 1)">+</button>
          </div>
        </div>
        <button class="cart-item-remove" onclick="removeFromCart('${id}', ${weight})">×</button>
      </div>`;
  }).join('');

  const total = cart.reduce((a, i) => a + (i.price / 100) * i.qty, 0);
  const totalEl = $('#cartTotal');
  if (totalEl) totalEl.textContent = '€' + total.toFixed(2);

  saveCart();

  const titleEl = $('.cart-title');
  if (titleEl) titleEl.textContent = t('cart.title');
  const totalLabel = $('[data-i18n="cart.total"]');
  if (totalLabel) totalLabel.textContent = t('cart.total');
  const checkoutBtn = $('.btn-checkout');
  if (checkoutBtn) checkoutBtn.textContent = t('cart.checkout');

  updateShippingBanner();
}

function openCart()  { $('#cartDrawer')?.classList.add('open');    $('#overlay')?.classList.add('active'); }
function closeCart() { $('#cartDrawer')?.classList.remove('open'); $('#overlay')?.classList.remove('active'); }

/* ─────────────────────────────────────────────────────
   STRIPE CHECKOUT
───────────────────────────────────────────────────────*/
function getCheckoutAttemptId() {
  const key = '420beans_checkout_attempt';
  try {
    const existing = sessionStorage.getItem(key);
    if (existing && /^[A-Za-z0-9_-]{8,128}$/.test(existing)) return existing;
    const id = (crypto.randomUUID ? crypto.randomUUID() : ('chk_' + Date.now() + '_' + Math.random().toString(16).slice(2))).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
    sessionStorage.setItem(key, id);
    return id;
  } catch (_) {
    return ('chk_' + Date.now() + '_' + Math.random().toString(16).slice(2)).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
  }
}
function clearCheckoutAttemptId() {
  try { sessionStorage.removeItem('420beans_checkout_attempt'); } catch (_) {}
}

async function startCheckout() {
  if (checkoutInFlight) return;
  if (!cart.length) return;
  cart = normalizeCart(cart);
  saveCart();
  if (!cart.length) { updateCartUI(); return; }

  checkoutInFlight = true;
  const btn = $('#checkoutBtn');
  if (btn) btn.disabled = true;
  const loader    = $('#checkoutLoader');
  const loaderTxt = $('#loaderText');
  if (loaderTxt) loaderTxt.textContent = t('checkout.redirecting');
  loader?.classList.add('active');
  closeCart();

  const checkoutAttemptId = getCheckoutAttemptId();
  try {
    const items = cart.map(i => ({ id: i.id, quantity: Math.min(20, Math.max(1, Math.round(Number(i.qty) || 1))), weight: Number(i.weight) }));
    const res = await fetch('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items, checkoutAttemptId }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const e = new Error(err.error || 'Server error');
      e.status = res.status;
      throw e;
    }
    const { url } = await res.json();
    if (!url) throw new Error('No checkout URL');
    clearCheckoutAttemptId(); // session created; next purchase is a new intentional attempt
    window.location.href = url;
  } catch (err) {
    const status = err && err.status;
    // 4xx validation/client errors: clear attempt so user can fix and start fresh.
    if (status && status >= 400 && status < 500) clearCheckoutAttemptId();
    // network/5xx/timeout: keep attempt id for retry of same operation
    loader?.classList.remove('active');
    if (btn) btn.disabled = false;
    checkoutInFlight = false;
    showError(t('checkout.error'));
    console.error('Checkout error:', err && err.message ? err.message : 'checkout failed');
  }
}

/* ─────────────────────────────────────────────────────
   SUBSCRIBE
───────────────────────────────────────────────────────*/
function handleSubscribe() {
  const inp = $('#subEmail');
  if (!inp) return;
  if (inp.value && inp.value.includes('@')) {
    showToast(t('cart.subscribed'));
    inp.value = '';
  } else {
    inp.style.borderColor = 'var(--rust)';
    setTimeout(() => (inp.style.borderColor = ''), 1400);
  }
}

/* ─────────────────────────────────────────────────────
   ROAST BARS
───────────────────────────────────────────────────────*/
function initRoastBars() {
  $$('[data-roast]').forEach(el => {
    const pct = parseInt(el.getAttribute('data-roast'), 10);
    if (!isNaN(pct)) el.style.width = pct + '%';
  });
}

/* ─────────────────────────────────────────────────────
   COFFEE ADVISOR CHAT
───────────────────────────────────────────────────────*/
let chatHistory = [];        // {role, content} за API-то
let chatOpen = false;
let chatBusy = false;
let chatGreeted = false;

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// За стойности в HTML атрибути (кавичките също трябва да се екранират).
function escapeAttr(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// ID-та влизат и в inline onclick, затова се допускат само безопасни знаци.
function safeId(value) {
  const id = String(value === null || value === undefined ? '' : value);
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : '';
}

// STRICT product image URL policy (client mirror of lib/product-image-url.js)
// https only, Supabase public products path, raster extensions only,
// no credentials/query/fragment/control chars. Fail closed on anything else.
const SAFE_IMAGE_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.supabase\.co$/i;
const SAFE_IMAGE_PATH_PREFIX = '/storage/v1/object/public/products/';
const SAFE_IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|avif)$/i;

// ── Fallback handlers for broken images ────────────────────────────────

// Called when a product card image fails to load; replaces it with
// a static bag-placeholder so the UI is never left blank.
window.__productImageError = function (imgEl) {
  if (!imgEl || imgEl.dataset.fallbackApplied === '1') return;
  imgEl.dataset.fallbackApplied = '1';
  imgEl.onerror = null;
  const wrap = imgEl.closest('.product-visual');
  if (wrap) {
    wrap.innerHTML = ''
      + '<div class="bag-shape">'
      + '<div class="bag-stripe"></div>'
      + '<div class="bag-circle"><div class="bag-circle-inner"></div></div>'
      + '<div class="bag-label">420B</div>'
      + '</div>';
    wrap.classList.add('bag-1');
  } else {
    imgEl.style.display = 'none';
  }
};

// Called when a cart item image fails to load; restores the
// solid-color placeholder with the product's fallback color.
window.__cartImageError = function (imgEl) {
  if (!imgEl || imgEl.dataset.fallbackApplied === '1') return;
  imgEl.dataset.fallbackApplied = '1';
  imgEl.onerror = null;
  const color = imgEl.dataset.fallbackColor || '#e8e0d8';
  const div = document.createElement('div');
  div.className = imgEl.className;
  div.style.background = color;
  div.style.width = imgEl.style.width || 'auto';
  div.style.height = imgEl.style.height || 'auto';
  div.style.objectFit = imgEl.style.objectFit || 'cover';
  imgEl.replaceWith(div);
};

/* ═══════════════════════════════════════════════════════
   STRICT image URL validator
   Returns url string when valid, otherwise ''.
   Every check mirrors the server‑side policy in
   lib/product-image-url.js so the two sides stay in sync.
═══════════════════════════════════════════════════════ */

// Pozwala samo https и relative paths — blokirja javascript: i data: URL-ite.
function safeImageUrl(value) {
  const url = String(value === null || value === undefined ? '' : value).trim();
  if (!url) return '';

  // Kontrolni simvoli
  if (/[\u0000-\u001f\u007f]/.test(url)) return '';
  // whitespace na vid
  if (/\s/.test(url)) return '';

  // protocol-relative accepted? Original allowed // — reject to enforce https.
  if (/^\/\//.test(url)) return '';

  // samo https
  if (!/^https:\/\//i.test(url)) return '';

  let u;
  try { u = new URL(url); } catch (_) { return ''; }

  // credentials
  if (u.username || u.password) return '';

  // no query or fragment
  if (u.search || u.hash) return '';

  // host validation: only standard Supabase project host
  if (!SAFE_IMAGE_HOST_RE.test(u.hostname)) return '';

  // path prefix: /storage/v1/object/public/products/
  if (!u.pathname.startsWith(SAFE_IMAGE_PATH_PREFIX)) return '';

  // traversal / encoded dot / null byte
  if (u.pathname.includes('..') || /%2e|%2f|%5c/i.test(u.pathname) || /%00/i.test(url)) return '';

  // raster extensions only
  if (!SAFE_IMAGE_EXT_RE.test(u.pathname)) return '';

  return url;
}

function appendChatMessage(role, text) {
  const body = $('#chatBody');
  if (!body) return;
  const el = document.createElement('div');
  el.className = `chat-msg ${role}`;
  el.innerHTML = escapeHtml(text);
  body.appendChild(el);
  body.scrollTop = body.scrollHeight;
  return el;
}

function showChatTyping() {
  const body = $('#chatBody');
  if (!body) return;
  const el = document.createElement('div');
  el.className = 'chat-typing';
  el.id = 'chatTyping';
  el.innerHTML = '<span></span><span></span><span></span>';
  body.appendChild(el);
  body.scrollTop = body.scrollHeight;
}

function hideChatTyping() {
  $('#chatTyping')?.remove();
}

function resetChat() {
  chatHistory = [];
  chatGreeted = false;
  const body = $('#chatBody');
  if (body) body.innerHTML = '';
}

function toggleChat() { chatOpen ? closeChat() : openChat(); }

function openChat() {
  chatOpen = true;
  $('#chatDrawer')?.classList.add('open');
  $('#chatLauncher')?.classList.add('open');
  $('#chatLauncher')?.setAttribute('aria-expanded', 'true');
  const dot = $('#chatLauncherDot');
  if (dot) dot.style.display = 'none';
  if (!chatGreeted) {
    chatGreeted = true;
    appendChatMessage('bot', t('chat.greeting'));
  }
  setTimeout(() => $('#chatInput')?.focus(), 200);
}

function closeChat() {
  chatOpen = false;
  $('#chatDrawer')?.classList.remove('open');
  $('#chatLauncher')?.classList.remove('open');
  $('#chatLauncher')?.setAttribute('aria-expanded', 'false');
}

async function sendChatMessage() {
  const input = $('#chatInput');
  const btn = $('#chatSendBtn');
  if (!input || chatBusy) return;
  const text = input.value.trim();
  if (!text) return;

  appendChatMessage('user', text);
  chatHistory.push({ role: 'user', content: text });
  input.value = '';
  chatBusy = true;
  if (btn) btn.disabled = true;
  showChatTyping();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: chatHistory, lang }),
      signal: controller.signal,
    });
    const data = await res.json();
    hideChatTyping();

    if (!res.ok || !data.reply) {
      appendChatMessage('error', data && data.error ? data.error : t('chat.error'));
      return;
    }

    appendChatMessage('bot', data.reply);
    chatHistory.push({ role: 'assistant', content: data.reply });
  } catch (err) {
    hideChatTyping();
    const timedOut = err && err.name === 'AbortError';
    appendChatMessage('error', timedOut ? t('chat.timeout') : t('chat.error'));
    console.warn('Chat error:', err && err.message ? err.message : err);
  } finally {
    clearTimeout(timer);
    chatBusy = false;
    if (btn) btn.disabled = false;
    input.focus();
  }
}

function initChat() {
  $('#chatInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendChatMessage();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && chatOpen) closeChat();
  });
}

/* ── HERO VIDEO ── */
/* Decorative background video for the hero visual. Everything here is optional:
   missing files, slow connections, small screens and reduced-motion visitors keep
   the CSS coffee visual instead, so the hero can never end up blank. */
function initHeroVideo() {
  const hero  = $('.hero');
  const video = $('#heroVideo');
  const wrap  = $('.hero-img-wrap');
  if (!hero || !video || !wrap) return;

  const mobileMq  = window.matchMedia('(max-width: 900px)');
  const reducedMq = window.matchMedia('(prefers-reduced-motion: reduce)');
  let started = false;
  let failed  = false;

  // Static frame for phones and reduced motion. Replaces the CSS visual only after
  // the poster is confirmed to load, so a missing poster cannot blank the hero.
  function showPoster() {
    const src = video.getAttribute('poster');
    if (!src) return;
    const probe = new Image();
    probe.onload = () => {
      wrap.style.backgroundImage = 'url("' + src + '")';
      hero.classList.add('is-poster');
    };
    probe.src = src;
  }

  function stopVideo() {
    hero.classList.remove('is-video');
    wrap.style.backgroundImage = '';
    if (!video.paused) video.pause();
    started = false; // allow a later resize back to desktop to start it again
    showPoster();
  }

  function fail() {
    failed = true;
    hero.classList.remove('is-video');
  }

  function onPlaying() {
    wrap.style.backgroundImage = '';
    hero.classList.remove('is-poster');
    hero.classList.add('is-video');
  }

  function loadAndPlay() {
    if (started || failed || document.visibilityState === 'hidden') return;
    if (mobileMq.matches || reducedMq.matches) { showPoster(); return; }
    const conn = navigator.connection;
    if (conn && (conn.saveData || /(^|-)2g$/.test(conn.effectiveType || ''))) { showPoster(); return; }

    started = true;
    video.preload = 'auto';
    video.addEventListener('playing', onPlaying, { once: true });
    video.addEventListener('error', fail, { once: true });
    // Watchdog: if it never becomes playable (404, unsupported codec), keep the CSS visual.
    window.setTimeout(() => { if (!hero.classList.contains('is-video')) fail(); }, 10000);

    const attempt = video.play();
    if (attempt && typeof attempt.catch === 'function') attempt.catch(fail);
  }

  function scheduleLoad() {
    const kick = () => {
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(loadAndPlay, { timeout: 2500 });
      } else {
        window.setTimeout(loadAndPlay, 400);
      }
    };
    if (document.readyState === 'complete') kick();
    else window.addEventListener('load', kick, { once: true });
  }

  if (mobileMq.matches || reducedMq.matches) {
    showPoster();
  } else if ('IntersectionObserver' in window) {
    // Load only once the hero is actually near the viewport.
    const trigger = new IntersectionObserver(entries => {
      if (!entries[0].isIntersecting) return;
      trigger.disconnect();
      scheduleLoad();
    }, { rootMargin: '300px' });
    trigger.observe(hero);
  } else {
    scheduleLoad();
  }

  // Pause while the hero is off screen (battery / CPU), resume when it returns.
  if ('IntersectionObserver' in window) {
    const visibility = new IntersectionObserver(entries => {
      if (!hero.classList.contains('is-video')) return;
      if (entries[0].isIntersecting) video.play().catch(() => {});
      else if (!video.paused) video.pause();
    }, { threshold: 0.01 });
    visibility.observe(hero);
  }
  document.addEventListener('visibilitychange', () => {
    if (!hero.classList.contains('is-video')) return;
    if (document.visibilityState === 'hidden') video.pause();
    else video.play().catch(() => {});
  });

  // Crossing the mobile breakpoint drops back to the static frame.
  const onModeChange = () => {
    if (mobileMq.matches) stopVideo();
    else if (!started && !failed) scheduleLoad();
  };
  if (typeof mobileMq.addEventListener === 'function') mobileMq.addEventListener('change', onModeChange);
  else if (typeof mobileMq.addListener === 'function') mobileMq.addListener(onModeChange);
}

/* ─────────────────────────────────────────────────────
   INIT
───────────────────────────────────────────────────────*/
document.addEventListener('DOMContentLoaded', async () => {
  // Load cart before language/UI init to avoid overwriting persisted cart with empty state.
  try { loadCart(); } catch (e) { console.warn('Cart load failed:', e); cart = []; }
  try { setLang(lang); } catch (e) { console.warn('Language init failed:', e); }

  // Independent UI subsystems — failures must not block each other.
  try { initScrollEffects(); } catch (e) { console.warn('Scroll init failed:', e); }
  try { initCursor(); } catch (e) { console.warn('Cursor init failed:', e); }
  try { initReveal(); } catch (e) { console.warn('Reveal init failed:', e); }
  try { initHeroVideo(); } catch (e) { console.warn('Hero video init failed:', e); }
  try { initFilters(); } catch (e) { console.warn('Filters init failed:', e); }
  try { initRoastBars(); } catch (e) { console.warn('Roast bars init failed:', e); }
  try { initChat(); } catch (e) { console.warn('Chat init failed:', e); }

  // Product pipeline — isolated so it cannot prevent UI init above.
  try {
    await loadData();
  } catch (e) {
    console.warn('loadData failed:', e);
    try { renderCatalogUnavailable(); } catch (_) {}
  }

  // Re-apply dynamic product text/cart after data load.
  try { cart = normalizeCart(cart); } catch (e) { console.warn('Cart normalize failed:', e); }
  try { applyProductLanguage(); } catch (e) { console.warn('Product language apply failed:', e); }
  try { updateCartUI(); } catch (e) { console.warn('Cart UI update failed:', e); }
});

/* Expose globals */
window.setLang        = setLang;
window.addToCart      = addToCart;
window.changeQty      = changeQty;
window.removeFromCart = removeFromCart;
window.openCart       = openCart;
window.closeCart      = closeCart;
window.startCheckout  = startCheckout;
window.handleSubscribe = handleSubscribe;
window.retryLoadProducts = retryLoadProducts;
window.hideError      = hideError;
window.selectWeight   = selectWeight;
window.toggleChat     = toggleChat;
window.openChat       = openChat;
window.closeChat      = closeChat;
window.sendChatMessage = sendChatMessage;