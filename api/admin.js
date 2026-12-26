const { createClient } = require('@supabase/supabase-js');
const { isConfigured, verifyToken, bearer, parseBody } = require('../lib/admin-auth');
const { requireRole, normalizeRole } = require('../lib/blog-workflow');
const { rateLimit } = require('../lib/rate-limit');
const { normalizeProductImageUrlForStorage } = require('../lib/product-image-url');

const BUCKET = 'products';
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const ORDER_STATUSES = ['paid', 'shipped', 'completed', 'cancelled', 'refunded'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* ───────── помощни функции за проверка на входа ───────── */

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function str(v, max) {
  if (v === undefined || v === null) return '';
  return String(v).trim().slice(0, max);
}

function optStr(v, max) {
  const s = str(v, max);
  return s === '' ? null : s;
}

function cents(v, { required = false, label = 'Цена' } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw new HttpError(400, `${label}: въведи стойност`);
    return null;
  }
  const n = Math.round(Number(v));
  if (!isFinite(n) || n < 0 || n > 10000000) throw new HttpError(400, `${label}: невалидна стойност`);
  return n;
}

function intInRange(v, min, max, fallback) {
  if (v === undefined || v === null || v === '') return fallback;
  const n = Math.round(Number(v));
  if (!isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

async function verifyAdmin(req, supabase) {
  const token = bearer(req);
  if (!token) return { ok: false, reason: 'missing' };

  // HMAC compat (existing admin password session)
  try {
    if (isConfigured() && verifyToken(token)) return { ok: true, mode: 'hmac-compat' };
  } catch (_) {}

  // Supabase Auth + active admin_users role
  try {
    if (supabase && supabase.auth && typeof supabase.auth.getUser === 'function') {
      const { data, error } = await supabase.auth.getUser(token);
      const user = data && data.user;
      if (!error && user && user.id) {
        const { data: admin } = await supabase
          .from('admin_users')
          .select('user_id, role, active')
          .eq('user_id', user.id)
          .eq('active', true)
          .maybeSingle();
        if (admin && admin.active && normalizeRole(admin.role)) return { ok: true, mode: 'supabase-auth', role: admin.role, userId: user.id };
      }
    }
  } catch (_) {}

  return { ok: false, reason: 'invalid' };
}

// Stage A1 — server-verified actor only. HMAC compatibility has no verified
// role/identity; never trust client-provided roles.
function buildActor(auth) {
  if (auth && auth.mode === 'supabase-auth') {
    return { actor_id: auth.userId || null, actor_role: auth.role || null, mode: 'supabase-auth' };
  }
  return { actor_id: null, actor_role: null, mode: 'hmac-compat' };
}

// Write/business actions require a verified Supabase Auth actor whose role is
// allowed by ROLE_ALLOWED (owner/editor). Read actions (init, products.list,
// content.get) remain available to every active admin and HMAC compatibility.
const RESTRICTED_ADMIN_ACTIONS = new Set([
  'products.save', 'products.delete', 'content.save', 'image.upload',
  'orders.setStatus', 'orders.list',
]);

function authorizeAction(actor, action) {
  if (!RESTRICTED_ADMIN_ACTIONS.has(action)) return { ok: true };
  return requireRole(actor, action);
}

/* ───────── продукти ───────── */

const EXTENDED_COLUMNS = [
  'name_bg', 'description_bg', 'region', 'region_bg',
  'process', 'process_bg', 'badge', 'roast', 'sort_order', 'active',
];

// A1.7/A1.8: explicit allowlists for admin reads (no select('*'), no sensitive fields).
const PRODUCT_READ_COLUMNS = [
  'id', 'created_at', 'name', 'description', 'price', 'price_500', 'price_1000',
  'image_url', 'category',
  ...EXTENDED_COLUMNS,
];
const ORDER_READ_COLUMNS = [
  'id', 'created_at', 'status', 'total', 'customer_email', 'items', 'stripe_session_id',
];
const SENSITIVE_KEYS = new Set(['password_hash', 'password', 'secret', 'service_role_key', 'supabase_service_key', 'token', 'access_token', 'refresh_token']);

function redactSensitive(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return row;
  const out = { ...row };
  for (const k of Object.keys(out)) {
    if (SENSITIVE_KEYS.has(String(k).toLowerCase())) delete out[k];
  }
  return out;
}

async function schemaStatus(supabase) {
  const ext = await supabase.from('products').select(EXTENDED_COLUMNS.join(',')).limit(1);
  const content = await supabase.from('site_content').select('key').limit(1);
  return { productsExtended: !ext.error, siteContent: !content.error };
}

// M4-S1/S1R: product image URL must be empty or a policy-valid
// https Supabase public storage URL. Fail closed on invalid input.
function normalizeImageUrlOrThrow(raw) {
  const value = str(raw, 1000);
  if (value === '') return '';
  const policy = normalizeProductImageUrlForStorage(value, /* uses default env policy */ undefined);
  if (!policy.ok) {
    throw new HttpError(400, 'Invalid image URL. Use an https Supabase product image URL.');
  }
  return policy.value;
}

function buildProductPayload(input, extended) {
  const name = str(input.name, 120);
  if (!name) throw new HttpError(400, 'Въведи име на продукта');

  const payload = {
    name,
    description: str(input.description, 1000),
    price: cents(input.price, { required: true, label: 'Цена 250г' }),
    price_500: cents(input.price_500, { label: 'Цена 500г' }),
    price_1000: cents(input.price_1000, { label: 'Цена 1кг' }),
    image_url: normalizeImageUrlOrThrow(input.image_url),
    category: str(input.category, 80),
  };

  if (extended) {
    const badge = str(input.badge, 20);
    payload.name_bg = optStr(input.name_bg, 120);
    payload.description_bg = optStr(input.description_bg, 1000);
    payload.region = optStr(input.region, 160);
    payload.region_bg = optStr(input.region_bg, 160);
    payload.process = optStr(input.process, 160);
    payload.process_bg = optStr(input.process_bg, 160);
    payload.badge = ['bestseller', 'new'].includes(badge) ? badge : null;
    payload.roast = input.roast === '' || input.roast === null || input.roast === undefined
      ? null
      : intInRange(input.roast, 0, 100, null);
    payload.sort_order = intInRange(input.sort_order, -9999, 9999, 0);
    payload.active = input.active === false ? false : true;
  }

  return payload;
}

async function listProducts(supabase) {
  const { data, error } = await supabase
    .from('products')
    .select(PRODUCT_READ_COLUMNS.join(','))
    .order('created_at', { ascending: true });
  if (error) throw error;
  const rows = (data || []).slice().sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  return rows.map(redactSensitive);
}

/* ───────── съдържание (текстове и настройки) ───────── */

// A1.27/H1: explicit content policy for site-content translation overrides.
// Only these keys are allowed to contain limited safe inline HTML formatting.
const HTML_TEXT_KEYS = new Set(['hero.title', 'about.heading', 'process.title', 'sub.title']);
const ALLOWED_HTML_TAG = /^<(br\s*\/?|em|strong|span class="text-warm"|em class="text-warm"|strong class="text-warm"|\/em|\/strong|\/span)>$/i;
const ALLOWED_TEXT_WARM_CLASS = /^text-warm$/;

function validatePlainTextValue(value, key) {
  if (/[<>]/.test(value)) {
    throw new HttpError(400, `Plain-text translation key "${key}" must not contain HTML`);
  }
  return value;
}

function validateHtmlTextValue(value, key) {
  // Fail-closed: validate the entire string as plain text plus explicitly
  // allowed complete tag tokens. Any stray/incomplete angle bracket is rejected.
  const stack = [];
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === '>') {
      throw new HttpError(400, `HTML translation key "${key}" contains disallowed markup`);
    }
    if (ch === '<') {
      const end = value.indexOf('>', i + 1);
      if (end === -1) {
        throw new HttpError(400, `HTML translation key "${key}" contains incomplete markup`);
      }
      const tag = value.slice(i, end + 1);
      if (tag.includes('<', 1)) {
        throw new HttpError(400, `HTML translation key "${key}" contains malformed markup`);
      }
      if (!ALLOWED_HTML_TAG.test(tag)) {
        throw new HttpError(400, `HTML translation key "${key}" contains disallowed markup`);
      }
      const lower = tag.toLowerCase();
      if (/^<br\s*\/?>$/.test(lower)) {
        i = end;
        continue;
      }
      if (/^<(span|em|strong)\s+class="text-warm">$/i.test(tag)) {
        if (!ALLOWED_TEXT_WARM_CLASS.test('text-warm')) throw new HttpError(400, `HTML translation key "${key}" contains disallowed markup`);
        const name = lower.match(/^<(span|em|strong)\s/)[1];
        stack.push(name);
        i = end;
        continue;
      }
      if (/^<(em|strong)>$/i.test(tag)) {
        stack.push(lower.replace(/[<>]/g, ''));
        i = end;
        continue;
      }
      const close = lower.match(/^<\/(em|strong|span)>$/);
      if (close) {
        const expected = stack.pop();
        if (expected !== close[1]) {
          throw new HttpError(400, `HTML translation key "${key}" contains invalid markup nesting`);
        }
        i = end;
        continue;
      }
      throw new HttpError(400, `HTML translation key "${key}" contains disallowed markup`);
    }
    // Plain text character outside tags is allowed.
  }
  if (stack.length > 0) {
    throw new HttpError(400, `HTML translation key "${key}" contains unclosed markup`);
  }
  // Reject dangerous URI/control patterns even outside tags (defense in depth).
  if (/javascript\s*:|data\s*:|vbscript\s*:|on[a-z]+\s*=/i.test(value)) {
    throw new HttpError(400, `HTML translation key "${key}" contains unsafe content`);
  }
  return value;
}

function sanitizeTextOverrideValue(key, raw) {
  const value = String(raw).replace(/\u0000/g, '').slice(0, 2000);
  if (HTML_TEXT_KEYS.has(key)) return validateHtmlTextValue(value, key);
  return validatePlainTextValue(value, key);
}

function cleanTexts(value) {
  const out = { en: {}, bg: {} };
  ['en', 'bg'].forEach(lang => {
    const map = value && typeof value[lang] === 'object' && value[lang] ? value[lang] : {};
    Object.keys(map).forEach(k => {
      if (!/^[A-Za-z0-9_.]{1,60}$/.test(k)) return;
      if (typeof map[k] !== 'string') return;
      out[lang][k] = sanitizeTextOverrideValue(k, map[k]);
    });
  });
  return out;
}

function cleanUrl(v) {
  const s = str(v, 300);
  if (s === '') return '';
  if (!/^https?:\/\//i.test(s)) throw new HttpError(400, `Невалиден линк: ${s}`);
  return s;
}

function cleanSettings(value) {
  const v = value && typeof value === 'object' ? value : {};
  const out = {};

  const email = str(v.contactEmail, 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Невалиден имейл за контакт');
  out.contactEmail = email;

  out.instagramUrl = cleanUrl(v.instagramUrl);
  out.facebookUrl = cleanUrl(v.facebookUrl);
  out.tiktokUrl = cleanUrl(v.tiktokUrl);

  const threshold = Number(v.freeShippingThreshold);
  if (!isFinite(threshold) || threshold < 0 || threshold > 10000) {
    throw new HttpError(400, 'Невалиден праг за безплатна доставка');
  }
  out.freeShippingThreshold = threshold;

  const marquee = Array.isArray(v.marquee) ? v.marquee : [];
  out.marquee = marquee.map(x => str(x, 60)).filter(Boolean).slice(0, 30);

  return out;
}

/* ───────── главен обработчик ───────── */

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const rl = rateLimit(req, { limit: 30, windowMs: 60 * 1000 });
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec || 60));
    return res.status(429).json({ error: 'Too many requests' });
  }

  // Supabase Auth admins must not depend on ADMIN_PASSWORD being set.
  // If neither auth backend is configured, verifyAdmin below returns 401 safely.
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
    return res.status(500).json({ error: 'Missing SUPABASE env variables' });
  }

  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
  const auth = await verifyAdmin(req, supabase);
  if (!auth.ok) {
    return res.status(401).json({ error: 'unauthorized', message: 'Сесията е изтекла. Влез отново.' });
  }

  // Stage A1: per-action role authorization from server-verified identity.
  const actor = buildActor(auth);
  const body = parseBody(req);
  const action = body && typeof body.action === 'string' ? body.action : '';

  const authz = authorizeAction(actor, action);
  if (!authz.ok) {
    return res.status(authz.status || 403).json({ error: authz.error || 'Forbidden' });
  }

  try {
    switch (action) {

      case 'init': {
        const schema = await schemaStatus(supabase);
        return res.status(200).json({ schema });
      }

      case 'products.list': {
        const schema = await schemaStatus(supabase);
        const products = await listProducts(supabase);
        return res.status(200).json({ products, schema });
      }

      case 'products.save': {
        const schema = await schemaStatus(supabase);
        const payload = buildProductPayload(body.product || {}, schema.productsExtended);
        const id = body.product && body.product.id;

        if (id && !UUID_RE.test(String(id))) throw new HttpError(400, 'Невалиден id');

        let result;
        if (id) {
          result = await supabase.from('products').update(payload).eq('id', id).select(PRODUCT_READ_COLUMNS.join(',')).single();
        } else {
          result = await supabase.from('products').insert([payload]).select(PRODUCT_READ_COLUMNS.join(',')).single();
        }
        if (result.error) throw result.error;

        return res.status(200).json({
          product: redactSensitive(result.data),
          extendedSkipped: !schema.productsExtended,
        });
      }

      case 'products.delete': {
        if (!body.id) throw new HttpError(400, 'Липсва id');
        if (!UUID_RE.test(String(body.id))) throw new HttpError(400, 'Невалиден id');
        // No hard-delete for important business records. Soft-deactivate when possible.
        const schema = await schemaStatus(supabase);
        if (schema.productsExtended) {
          const { error } = await supabase.from('products').update({ active: false }).eq('id', body.id);
          if (error) throw error;
          return res.status(200).json({ ok: true, softDeleted: true });
        }
        throw new HttpError(409, 'Hard delete disabled; schema does not support active flag');
      }

      case 'content.get': {
        const { data, error } = await supabase
          .from('site_content')
          .select('key, value')
          .in('key', ['texts', 'settings']);
        if (error) {
          return res.status(200).json({ texts: {}, settings: {}, available: false });
        }
        const out = { texts: {}, settings: {}, available: true };
        (data || []).forEach(row => { out[row.key] = row.value || {}; });
        return res.status(200).json(out);
      }

      case 'content.save': {
        const key = body.key;
        if (key !== 'texts' && key !== 'settings') throw new HttpError(400, 'Невалиден ключ');
        const value = key === 'texts' ? cleanTexts(body.value) : cleanSettings(body.value);
        const { error } = await supabase
          .from('site_content')
          .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
        if (error) throw error;
        return res.status(200).json({ ok: true, value });
      }

      case 'orders.list': {
        let result = await supabase
          .from('orders')
          .select(ORDER_READ_COLUMNS.join(','))
          .order('created_at', { ascending: false })
          .limit(200);
        if (result.error) {
          result = await supabase.from('orders').select(ORDER_READ_COLUMNS.join(',')).limit(200);
        }
        if (result.error) throw result.error;
        const orders = (result.data || []).map(redactSensitive);
        return res.status(200).json({ orders, statuses: ORDER_STATUSES });
      }

      case 'orders.setStatus': {
        if (!body.id) throw new HttpError(400, 'Липсва id');
        if (!UUID_RE.test(String(body.id))) throw new HttpError(400, 'Невалиден id');
        if (!ORDER_STATUSES.includes(body.status)) throw new HttpError(400, 'Невалиден статус');
        const { error } = await supabase.from('orders').update({ status: body.status }).eq('id', body.id);
        if (error) throw error;
        return res.status(200).json({ ok: true });
      }

      case 'image.upload': {
        const contentType = str(body.contentType, 40);
        const ext = IMAGE_TYPES[contentType];
        if (!ext) throw new HttpError(400, 'Позволени са само JPG, PNG и WEBP');
        if (typeof body.data !== 'string') throw new HttpError(400, 'Липсват данни за снимката');

        const buffer = Buffer.from(body.data, 'base64');
        if (!buffer.length) throw new HttpError(400, 'Празна снимка');
        if (buffer.length > MAX_IMAGE_BYTES) throw new HttpError(400, 'Снимката е над 3MB');

        // Verify magic bytes match the declared type (contentType alone is client-controlled).
        const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
        const isPng = buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
        const isWebp = buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
        const magicOk = (ext === 'jpg' && isJpeg) || (ext === 'png' && isPng) || (ext === 'webp' && isWebp);
        if (!magicOk) throw new HttpError(400, 'Съдържанието не отговаря на типа на снимката');

        const filename = `product-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const { error } = await supabase.storage
          .from(BUCKET)
          .upload(filename, buffer, { contentType, cacheControl: '31536000', upsert: false });
        if (error) throw error;

        const { data } = supabase.storage.from(BUCKET).getPublicUrl(filename);
        const publicUrl = data && data.publicUrl;
        const normalized = normalizeProductImageUrlForStorage(publicUrl);
        if (!normalized.ok) {
          return res.status(500).json({ error: 'Upload produced invalid image URL' });
        }
        return res.status(200).json({ url: normalized.value });
      }

      default:
        throw new HttpError(400, 'Непознато действие');
    }
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    console.error('Admin error:', action, err.message || err);
    return res.status(status).json({ error: err.message || 'Server error' });
  }
};