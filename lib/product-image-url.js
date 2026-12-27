/* ══════════════════════════════════════════════════════
   420 BEANS — lib/product-image-url.js
   Shared product image URL validator/normalizer + env/host policy.
   Fail-closed: any missing/malformed config rejects non-empty URLs.
════════════════════════════════════════════════════════ */

'use strict';

/* ─────────────────────────────────────────────────────
   Strict Supabase storage host validation
   Escaped dots; single DNS label (1–63 chars, alphanumeric with
   interior hyphens) under .supabase.co. Rejects lookalikes,
   nested subdomains, trailing dots, custom domains, bare apex.
───────────────────────────────────────────────────────*/
const SUPABASE_STORAGE_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.supabase\.co$/i;

function isSupabaseStorageHost(host) {
  return typeof host === 'string' && SUPABASE_STORAGE_HOST_RE.test(host.trim());
}

/* ─────────────────────────────────────────────────────
   Env-derived host extraction
───────────────────────────────────────────────────────*/
function getSupabaseHostname() {
  const raw = (typeof process !== 'undefined' && process.env && process.env.SUPABASE_URL) || '';
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const m = raw.trim().match(/^https?:\/\/([^/?#]+)/i);
  if (!m) return null;
  const host = m[1].toLowerCase();
  return isSupabaseStorageHost(host) ? host : null;
}

/* ─────────────────────────────────────────────────────
   Allowed hosts from env
   PRODUCT_IMAGE_ALLOWED_HOSTS (comma-separated) overrides the
   host derived from SUPABASE_URL. Every entry is validated;
   if none remains valid, the set is empty (fail closed).
───────────────────────────────────────────────────────*/
function getAllowedImageHostsFromEnv() {
  const raw = (typeof process !== 'undefined' && process.env && process.env.PRODUCT_IMAGE_ALLOWED_HOSTS) || '';
  if (typeof raw === 'string' && raw.trim()) {
    const out = new Set();
    for (const part of raw.split(',')) {
      const h = part.trim();
      if (h && isSupabaseStorageHost(h)) out.add(h.toLowerCase());
    }
    if (out.size > 0) return out;
    return new Set(); // configured but all invalid => fail closed
  }
  const derived = getSupabaseHostname();
  return derived ? new Set([derived]) : new Set();
}

/* ─────────────────────────────────────────────────────
   Default policy + trust check
───────────────────────────────────────────────────────*/
function getDefaultProductImagePolicy(env) {
  const source = (env === undefined || env === null)
    ? ((typeof process !== 'undefined' && process.env) || {})
    : env || {};
  const url = source && typeof source.SUPABASE_URL === 'string' ? source.SUPABASE_URL : '';
  const allowedRaw = source && typeof source.PRODUCT_IMAGE_ALLOWED_HOSTS === 'string' ? source.PRODUCT_IMAGE_ALLOWED_HOSTS : '';
  const out = new Set();
  if (allowedRaw.trim()) {
    for (const part of allowedRaw.split(',')) {
      const h = part.trim();
      if (h && isSupabaseStorageHost(h)) out.add(h.toLowerCase());
    }
    if (out.size > 0) return { allowedHosts: out };
    return { allowedHosts: new Set() }; // configured but invalid => fail closed
  }
  const m = url.trim().match(/^https?:\/\/([^/?#]+)/i);
  const host = m ? m[1].toLowerCase() : '';
  return { allowedHosts: host && isSupabaseStorageHost(host) ? new Set([host]) : new Set() };
}

function isProductImageConfigTrusted(policy) {
  return !!(policy && policy.allowedHosts && policy.allowedHosts.size > 0);
}

/* ─────────────────────────────────────────────────────
   Host set conversion (fail closed)
   undefined / null / empty / any invalid entry => empty set
───────────────────────────────────────────────────────*/
function toHostSet(allowedHosts) {
  if (allowedHosts === undefined || allowedHosts === null) return new Set();
  if (allowedHosts instanceof Set) return allowedHosts;
  if (typeof allowedHosts === 'string') {
    const h = allowedHosts.trim().toLowerCase();
    return h && isSupabaseStorageHost(h) ? new Set([h]) : new Set();
  }
  if (Array.isArray(allowedHosts)) {
    if (allowedHosts.length === 0) return new Set();
    const out = new Set();
    for (const h of allowedHosts) {
      if (!isSupabaseStorageHost(h)) return new Set();
      out.add(h.trim().toLowerCase());
    }
    return out;
  }
  return new Set();
}

/* ─────────────────────────────────────────────────────
   Core URL validation
   Returns { ok, value, reason }. Fail closed.
───────────────────────────────────────────────────────*/
const DEFAULT_PATH_PREFIXES = ['/storage/v1/object/public/products/'];
const DEFAULT_MAX_LENGTH = 1000;
const ALLOWED_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif']);
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const INNER_WHITESPACE_RE = /\s/;
const CREDENTIALS_RE = /\/\/[^\s/@]+:[^\s/@]*@/;

function isAllowedProductImageUrl(input, options) {
  return normalizeProductImageUrl(input, options).ok === true;
}

function normalizeProductImageUrl(input, options) {
  // F-NULL-01 guard: null/undefined options must fail closed, not throw.
  const opts = (options === null || options === undefined) ? {} : options;

  // Empty / null / undefined => empty result (allowed, no image)
  if (input === null || input === undefined) return { ok: true, value: '', reason: '' };
  if (typeof input !== 'string') return { ok: false, value: '', reason: 'not_string' };

  const raw = input.trim();
  if (raw === '') return { ok: true, value: '', reason: '' };

  // Control chars anywhere => reject
  if (CONTROL_CHARS_RE.test(raw)) return { ok: false, value: '', reason: 'control_chars' };
  // Whitespace inside => reject (trimmed ends already removed)
  if (INNER_WHITESPACE_RE.test(raw)) return { ok: false, value: '', reason: 'whitespace' };

  // Length
  const maxLength = Number.isFinite(opts.maxLength) && opts.maxLength > 0 ? Math.floor(opts.maxLength) : DEFAULT_MAX_LENGTH;
  if (raw.length > maxLength) return { ok: false, value: '', reason: 'too_long' };

  // Scheme
  const allowRootRelative = opts.allowRootRelative === true;
  let parsed;
  if (/^\/\//.test(raw)) {
    if (!allowRootRelative) return { ok: false, value: '', reason: 'protocol_relative' };
    try { parsed = new URL('https:' + raw); } catch (_) { return { ok: false, value: '', reason: 'malformed' }; }
  } else if (/^https:\/\//i.test(raw)) {
    try { parsed = new URL(raw); } catch (_) { return { ok: false, value: '', reason: 'malformed' }; }
  } else {
    return { ok: false, value: '', reason: 'bad_scheme' };
  }

  // Credentials
  if (parsed.username || parsed.password || CREDENTIALS_RE.test(raw)) {
    return { ok: false, value: '', reason: 'credentials' };
  }

  // Host policy — always enforced (fail closed when no valid hosts).
  // When no explicit policy is supplied, derive it from env (SUPABASE_URL /
  // PRODUCT_IMAGE_ALLOWED_HOSTS); with no env config this yields an empty set.
  const host = parsed.hostname.toLowerCase();
  const hostPolicy = opts.allowedHosts === undefined
    ? getDefaultProductImagePolicy().allowedHosts
    : opts.allowedHosts;
  const hostAllow = toHostSet(hostPolicy);
  if (!hostAllow.has(host)) return { ok: false, value: '', reason: 'host_not_allowed' };

  // Path prefixes
  const prefixes = Array.isArray(opts.allowedPathPrefixes) && opts.allowedPathPrefixes.length > 0
    ? opts.allowedPathPrefixes
    : DEFAULT_PATH_PREFIXES;
  const pathname = parsed.pathname;
  if (!prefixes.some(p => typeof p === 'string' && pathname.startsWith(p))) {
    return { ok: false, value: '', reason: 'bad_path' };
  }

  // Traversal / encoded dot segments
  if (pathname.includes('..')) return { ok: false, value: '', reason: 'traversal' };
  if (/%2e|%2f|%5c/i.test(pathname)) return { ok: false, value: '', reason: 'encoded_traversal' };
  if (/%00/i.test(raw)) return { ok: false, value: '', reason: 'encoded_null' };

  // Query / fragment (default reject; trailing empty ? or # also rejected)
  const allowQuery = opts.allowQuery === true;
  const allowFragment = opts.allowFragment === true;
  if (raw.includes('?')) {
    if (!allowQuery || /\/\?/.test(raw) === false ? false : false) {
      // any '?' at all is rejected unless allowQuery
    }
    if (!allowQuery) return { ok: false, value: '', reason: 'query' };
  }
  if (raw.includes('#') && !allowFragment) return { ok: false, value: '', reason: 'fragment' };

  // Extension
  const lastSegment = pathname.split('/').pop() || '';
  const dot = lastSegment.lastIndexOf('.');
  if (dot === -1) return { ok: false, value: '', reason: 'unsupported_ext' };
  const ext = lastSegment.slice(dot + 1).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) return { ok: false, value: '', reason: 'unsupported_ext' };
  const basename = lastSegment.slice(0, dot);
  if (basename === '' || basename.startsWith('.')) return { ok: false, value: '', reason: 'bad_filename' };

  return { ok: true, value: raw, reason: '' };
}

/* ─────────────────────────────────────────────────────
   Storage normalization wrapper
   Uses a policy (from getDefaultProductImagePolicy) for hosts.
───────────────────────────────────────────────────────*/
function normalizeProductImageUrlForStorage(input, policy) {
  const p = (policy === null || policy === undefined)
    ? getDefaultProductImagePolicy()
    : policy;
  return normalizeProductImageUrl(input, {
    allowedHosts: p.allowedHosts,
    allowedPathPrefixes: DEFAULT_PATH_PREFIXES,
    allowQuery: false,
    allowFragment: false,
    allowRootRelative: false,
    maxLength: DEFAULT_MAX_LENGTH,
  });
}

module.exports = {
  SUPABASE_STORAGE_HOST_RE,
  isSupabaseStorageHost,
  getSupabaseHostname,
  getAllowedImageHostsFromEnv,
  getDefaultProductImagePolicy,
  isProductImageConfigTrusted,
  toHostSet,
  isAllowedProductImageUrl,
  normalizeProductImageUrl,
  normalizeProductImageUrlForStorage,
  ALLOWED_EXTENSIONS,
  DEFAULT_PATH_PREFIXES,
  DEFAULT_MAX_LENGTH,
};