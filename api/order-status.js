const { createClient } = require('@supabase/supabase-js');
const { rateLimit } = require('../lib/rate-limit');
const { getSiteUrl } = require('../lib/site-url');

const SESSION_RE = /^cs_(?:test_|live_)?[A-Za-z0-9]+$/;
const SAFE_STATUSES = new Set(['pending', 'paid', 'shipped', 'completed', 'cancelled', 'refunded', 'failed', 'expired']);

function safeStatus(raw) {
  const s = String(raw || '').toLowerCase();
  return SAFE_STATUSES.has(s) ? s : 'pending';
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', getSiteUrl());
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const rl = rateLimit(req, { limit: 20, windowMs: 60 * 1000 });
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec || 60));
    return res.status(429).json({ error: 'Too many requests' });
  }

  const sessionId = String((req.query || {}).session_id || '').trim();
  if (!SESSION_RE.test(sessionId) || sessionId.length > 255) {
    return res.status(400).json({ error: 'Invalid session id' });
  }

  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
    // Cannot confirm against persisted server-side data; do not claim success.
    return res.status(200).json({ status: 'pending', confirmed: false });
  }

  try {
    const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
    const { data, error } = await supabase
      .from('orders')
      .select('status, stripe_session_id')
      .eq('stripe_session_id', sessionId)
      .maybeSingle();

    if (error) {
      console.error('Order status lookup error');
      return res.status(200).json({ status: 'pending', confirmed: false });
    }

    if (!data) {
      // Webhook may not have arrived yet; do not confirm payment.
      return res.status(200).json({ status: 'pending', confirmed: false });
    }

    const status = safeStatus(data.status);
    const confirmed = ['paid', 'shipped', 'completed', 'refunded'].includes(status);
    return res.status(200).json({ status, confirmed });
  } catch (_) {
    return res.status(200).json({ status: 'pending', confirmed: false });
  }
};