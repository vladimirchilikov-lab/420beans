const Stripe = require('stripe');
const { createClient } = require('@supabase/supabase-js');

async function getRawBody(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body);

  // Ако runtime-ът вече е парснал JSON-а, точните байтове са загубени и
  // подписът не може да се провери. Затова парсването се изключва по-долу.
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseItems(metadata) {
  try {
    const raw = JSON.parse(metadata?.items || '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(i => i && typeof i === 'object')
      .map(i => ({
        id: String(i.id || '').slice(0, 100),
        quantity: Math.max(1, Math.min(20, parseInt(i.quantity, 10) || 1)),
        weight: [250, 500, 1000].includes(Number(i.weight)) ? Number(i.weight) : 250,
      }))
      .filter(i => i.id);
  } catch (_) {
    return [];
  }
}

function isPaidCheckoutSession(session) {
  return Boolean(session)
    && session.payment_status === 'paid'
    && session.currency === 'eur'
    && session.mode === 'payment';
}

async function persistPaidOrder(supabase, session) {
  // Idempotency: check for duplicate, and also tolerate unique constraint race.
  const { data: existing, error: lookupError } = await supabase
    .from('orders')
    .select('id')
    .eq('stripe_session_id', session.id)
    .maybeSingle();

  if (lookupError) throw lookupError;

  if (existing) return;

  const { error } = await supabase
    .from('orders')
    .insert([{
      stripe_session_id: session.id,
      user_email: session.customer_details?.email || session.customer_email || 'unknown',
      total: session.amount_total,
      status: 'paid',
      items: parseItems(session.metadata),
    }]);

  if (error) {
    // Unique violation means another delivery already inserted - idempotent OK.
    if (error.code === '23505') {
      console.log(`Webhook duplicate ignored for session ${session.id}`);
    } else {
      // Safe diagnostics: log error code/message/details/hint, never secrets or PII
      console.error('Webhook insert error:', {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
        sessionId: session.id,
      });
      throw error;
    }
  } else {
    console.log(`Order saved for session ${session.id}`);
  }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).end();

  if (!process.env.STRIPE_SECRET_KEY || !process.env.STRIPE_WEBHOOK_SECRET) {
    console.error('Webhook misconfigured: missing Stripe env');
    return res.status(500).json({ error: 'Webhook not configured' });
  }
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
    console.error('Webhook misconfigured: missing Supabase env');
    return res.status(500).json({ error: 'Webhook not configured' });
  }

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_KEY
  );

  const rawBody = await getRawBody(req);
  const sig = req.headers['stripe-signature'] || req.headers['Stripe-Signature'];

  // Safe diagnostics (no secrets logged — only presence/length booleans)
  if (!sig) {
    console.error('Webhook diagnostic: missing Stripe-Signature header');
    return res.status(400).json({ error: 'Invalid signature' });
  }
  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
    console.error('Webhook diagnostic: empty or non-Buffer raw body (bodyParser may have consumed it) | bodyLen=' + (Buffer.isBuffer(rawBody) ? rawBody.length : 'N/A'));
    return res.status(400).json({ error: 'Invalid signature' });
  }
  // Log secret presence/length (never the value) so owner can verify env is loaded
  console.log('Webhook diagnostic: secretSet=' + Boolean(process.env.STRIPE_WEBHOOK_SECRET) + ' secretLen=' + (process.env.STRIPE_WEBHOOK_SECRET ? process.env.STRIPE_WEBHOOK_SECRET.length : 0) + ' bodyLen=' + rawBody.length);

  let event;
  try {
    event = stripe.webhooks.constructEvent(
      rawBody,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    const reason = (err && err.type) ? err.type : (err && err.message ? err.message : 'unknown');
    // Log only the error type/message, never the secret or body
    console.error('Webhook signature failed:', reason, '| bodyLen=' + rawBody.length, '| hasSig=' + (sig ? 'yes' : 'no'));
    return res.status(400).json({ error: 'Invalid signature' });
  }

  const paidEventTypes = ['checkout.session.completed', 'checkout.session.async_payment_succeeded'];
  if (paidEventTypes.includes(event.type)) {
    const session = (event.data && event.data.object) || {};
    if (!isPaidCheckoutSession(session)) {
      // Delayed payment methods fire `completed` before funds settle. Never mark
      // an order as paid unless Stripe confirms payment_status=paid for EUR one-off.
      console.log(
        `Webhook ignored non-paid/mismatched session ${session.id || 'unknown'} ` +
        `(type=${event.type}, payment_status=${session.payment_status || 'unknown'}, ` +
        `currency=${session.currency || 'unknown'}, mode=${session.mode || 'unknown'})`
      );
      return res.status(200).json({ received: true });
    }
    try {
      await persistPaidOrder(supabase, session);
    } catch (err) {
      console.error('Order save error:', err && err.message ? err.message : err);
      // Return 500 so Stripe retries; idempotency guards against duplicates.
      return res.status(500).json({ error: 'Order persistence failed' });
    }
  } else if (event.type === 'checkout.session.expired') {
    // No order is created before payment in current flow; acknowledge safely.
    console.log(`Checkout session expired: ${event.data?.object?.id || 'unknown'}`);
  } else if (event.type === 'checkout.session.async_payment_failed') {
    console.log(`Async payment failed: ${event.data?.object?.id || 'unknown'}`);
  }

  return res.status(200).json({ received: true });
};

// Stripe подписва суровите байтове, затова парсването на тялото трябва да е изключено.
module.exports.config = { api: { bodyParser: false } };
