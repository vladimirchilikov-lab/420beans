// Basic server-side content sanitization/validation helpers.
// Conservative: blocks obvious XSS vectors; full allowlist rendering should also be applied on output.

const SAFE_URL = /^(https?:\/\/|\/|#|mailto:|tel:)/i;
const DANGEROUS = /<\s*script\b|<\s*iframe\b|<\s*object\b|<\s*embed\b|<\s*link\b|<\s*meta\b|javascript\s*:|data\s*:text\/html|on[a-z]+\s*=\s*["']?/i;

function isSafeUrl(value) {
  if (typeof value !== 'string') return false;
  const v = value.trim();
  if (!v) return false;
  if (/^javascript\s*:/i.test(v) || /^data\s*:text\/html/i.test(v)) return false;
  // Protocol-relative //host/path loads from an attacker-controlled host on
  // HTTPS pages — reject to enforce explicit scheme, mirroring script.js.
  if (/^\/\//.test(v)) return false;
  return SAFE_URL.test(v);
}

function sanitizeText(value, max = 5000) {
  if (value === undefined || value === null) return '';
  return String(value).replace(/\u0000/g, '').trim().slice(0, max);
}

function sanitizeOptionalText(value, max = 5000) {
  const s = sanitizeText(value, max);
  return s === '' ? null : s;
}

function hasDangerousContent(value) {
  if (typeof value !== 'string') return false;
  return DANGEROUS.test(value);
}

function sanitizeRichContent(value, max = 50000) {
  const s = sanitizeText(value, max);
  if (!s) return '';
  // Strip script/iframe/object/embed/style tags and inline event handlers.
  return s
    .replace(/<\s*script\b[^>]*>[\s\S]*?<\s*\/\s*script\s*>/gi, '')
    .replace(/<\s*(iframe|object|embed|link|meta|base)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(iframe|object|embed|link|meta|base)\b[^>]*\/?\s*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, ' $1="#"')
    .replace(/\s(href|src)\s*=\s*(["'])\s*data:text\/html[^"']*\2/gi, ' $1="#"');
}

function validateBlogFields(input = {}) {
  const errors = [];
  const title = sanitizeText(input.title, 200);
  const slug = sanitizeText(input.slug, 120).toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  const locale = sanitizeText(input.locale, 5).toLowerCase();
  const excerpt = sanitizeText(input.excerpt, 500);
  const content = sanitizeRichContent(input.content, 100000);
  const seo_title = sanitizeText(input.seo_title, 120);
  const seo_description = sanitizeText(input.seo_description, 300);
  const cover_image_url = sanitizeOptionalText(input.cover_image_url, 1000);
  const og_image_url = sanitizeOptionalText(input.og_image_url, 1000);
  const cover_alt = sanitizeText(input.cover_alt, 200);
  const category = sanitizeText(input.category, 80);
  const author_name = sanitizeText(input.author_name, 120);

  if (!title) errors.push('title is required');
  if (!slug) errors.push('slug is required');
  if (!['bg', 'en'].includes(locale)) errors.push('locale must be bg or en');
  if (seo_title.length > 70) errors.push('seo_title should be <= 70 chars');
  if (seo_description.length > 160) errors.push('seo_description should be <= 160 chars');
  if (cover_image_url && !isSafeUrl(cover_image_url)) errors.push('cover_image_url is invalid');
  if (og_image_url && !isSafeUrl(og_image_url)) errors.push('og_image_url is invalid');
  if (cover_image_url && !cover_alt) errors.push('cover_alt is required when cover image exists');
  for (const [k,v] of Object.entries({title,excerpt,content,seo_title,seo_description,category,author_name,cover_alt})) {
    if (hasDangerousContent(v)) errors.push(`${k} contains unsafe content`);
  }

  return { ok: errors.length === 0, errors, value: { title, slug, locale, excerpt, content, seo_title, seo_description, cover_image_url, og_image_url, cover_alt, category, author_name } };
}

module.exports = { isSafeUrl, sanitizeText, sanitizeOptionalText, sanitizeRichContent, hasDangerousContent, validateBlogFields };
