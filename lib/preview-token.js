const crypto = require('crypto');

const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000; // 24h

function getSecret() {
  return process.env.ADMIN_SESSION_SECRET || process.env.ADMIN_PASSWORD || '';
}

function b64urlEncode(buf) {
  return Buffer.from(buf).toString('base64url');
}
function b64urlDecode(str) {
  return Buffer.from(String(str || ''), 'base64url').toString('utf8');
}

function sign(payloadB64) {
  return crypto.createHmac('sha256', getSecret()).update(`preview:${payloadB64}`).digest('base64url');
}

function safeEqual(a, b) {
  const aa = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (aa.length !== bb.length) return false;
  return crypto.timingSafeEqual(aa, bb);
}

function createPreviewToken(postId, { ttlMs = DEFAULT_TTL_MS, now = Date.now() } = {}) {
  if (!getSecret()) throw new Error('preview_secret_not_configured');
  if (!postId || typeof postId !== 'string') throw new Error('invalid_post_id');
  const payload = { pid: postId, iat: now, exp: now + Math.max(60_000, Number(ttlMs) || DEFAULT_TTL_MS) };
  const payloadB64 = b64urlEncode(JSON.stringify(payload));
  const sig = sign(payloadB64);
  return { token: `${payloadB64}.${sig}`, expiresAt: new Date(payload.exp).toISOString() };
}

function verifyPreviewToken(token, postId, { now = Date.now() } = {}) {
  if (!getSecret() || typeof token !== 'string') return { ok: false, reason: 'invalid' };
  const parts = token.split('.');
  if (parts.length !== 2) return { ok: false, reason: 'invalid' };
  const [payloadB64, sig] = parts;
  const expected = sign(payloadB64);
  if (!safeEqual(sig, expected)) return { ok: false, reason: 'invalid' };
  let payload;
  try { payload = JSON.parse(b64urlDecode(payloadB64)); } catch (_) { return { ok: false, reason: 'invalid' }; }
  if (!payload || payload.pid !== postId) return { ok: false, reason: 'mismatch' };
  if (!payload.exp || Number(payload.exp) < now) return { ok: false, reason: 'expired' };
  return { ok: true, payload };
}

module.exports = { createPreviewToken, verifyPreviewToken, DEFAULT_TTL_MS };