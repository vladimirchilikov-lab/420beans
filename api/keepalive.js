const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const { rateLimit } = require('../lib/rate-limit');

function secretEquals(provided, expected) {
  const a = crypto.createHash('sha256').update(String(provided || '')).digest();
  const b = crypto.createHash('sha256').update(String(expected || '')).digest();
  return crypto.timingSafeEqual(a, b);
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  // Мониторинг услугите (UptimeRobot и др.) често проверяват с HEAD.
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const rl = rateLimit(req, { limit: 10, windowMs: 60 * 1000 });
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec || 60));
    return res.status(429).json({ error: 'Too many requests' });
  }

  // Optional shared secret: when configured, require it to prevent unauthenticated
  // service-role DB probes. Backward-compatible when not configured.
  const requiredSecret = process.env.KEEPALIVE_SECRET || '';
  if (requiredSecret) {
    const provided = req.headers['x-keepalive-token'] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!provided || !secretEquals(provided, requiredSecret)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
  }

  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
    return res.status(200).json({ ok: true, skipped: true, reason: 'not_configured' });
  }

  const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_KEY
  );

  const { error } = await supabase
    .from('products')
    .select('id')
    .limit(1);

  if (error) {
    console.error('Keepalive error:', error.message);
    return res.status(500).json({ error: 'Database check failed' });
  }

  res.status(200).json({ ok: true, ts: new Date().toISOString() });
};