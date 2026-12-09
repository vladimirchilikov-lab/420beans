'use strict';

// Single source of truth for the public site origin.
// SITE_URL wins; the Vercel production alias is the fallback.
// No trailing slash is ever returned, so callers can append "/path".

const DEFAULT_SITE_URL = 'https://420beans.vercel.app';

function normalizeSiteUrl(value) {
  if (value === undefined || value === null) return '';
  const raw = String(value).trim();
  if (!raw) return '';
  let url;
  try {
    url = new URL(raw);
  } catch (_) {
    return '';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
  const origin = url.origin;
  const path = (url.pathname || '/').replace(/\/+$/, '');
  return (origin + path).replace(/\/+$/, '');
}

function getSiteUrl(env) {
  const source = env || process.env || {};
  return normalizeSiteUrl(source.SITE_URL) || DEFAULT_SITE_URL;
}

function absoluteUrl(pathname, env) {
  const base = getSiteUrl(env);
  let path = pathname === undefined || pathname === null ? '/' : String(pathname);
  if (!path) path = '/';
  if (!path.startsWith('/')) path = '/' + path;
  return base + path;
}

module.exports = { DEFAULT_SITE_URL, normalizeSiteUrl, getSiteUrl, absoluteUrl };
