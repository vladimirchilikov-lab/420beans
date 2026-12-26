const Stripe = require('stripe');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const { rateLimit } = require('../lib/rate-limit');
const { getSiteUrl } = require('../lib/site-url');
const { normalizeProductImageUrlForStorage } = require('../lib/product-image-url');
const fs = require('fs');
const path = require('path');

const ALLOWED_WEIGHTS = new Set([250, 500, 1000]);

function loadStaticProducts() {
  const productsPath = path.join(__dirname, '..', 'products.json');
  const raw = JSON.parse(fs.readFileSync(productsPath, 'utf8'));
  // products.json is authored in euros; Stripe expects cents, so normalise.
  return raw.map(p => ({
    id: p.id,
    name: (p.en && p.en.name) ? p.en.name : (p.name || ''),
    description: (p.en && p.en.notes) ? p.en.notes : (p.description || ''),
    price: Math.round((p.price || 0) * 100),
    price_500: Math.round((p.price_500 || (p.price || 0) * 2) * 100),
    price_1000: Math.round((p.price_1000 || (p.price || 0) * 4) * 100),
    image_url: p.image || '',
    category: p.category || 'filter',
  }));
}

function normalizeItems(items) {
  if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
    return { error: 'Invalid items' };
  }
  const clean = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') return { error: 'Invalid item' };
    const id = String(item.id || '').trim();
    if (!id || id.length > 100) return { error: 'Invalid item id' };
    const quantity = parseInt(item.quantity, 10);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) return { error: 'Invalid quantity' };
    const weight = Number(item.weight) || 250;
    if (!ALLOWED_WEIGHTS.has(weight)) return { error: 'Invalid weight' };
    clean.push({ id, quantity, weight });
  }
  return { items: clean };
}

function getUnitAmount(product, weight) {
  if (weight === 500) return { amount: product.price_500 || product.price * 2, label: '500г' };
  if (weight === 1000) return { amount: product.price_1000 || product.price * 4, label: '1кг' };
  return { amount: product.price, label: '250г' };
}

module.exports = async (req, res) => {
  const siteOrigin = getSiteUrl();
  res.setHeader('Access-Control-Allow-Origin', siteOrigin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const limit = rateLimit(req, { limit: 10 });
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    return res.status(429).json({ error: 'Твърде много заявки. Опитай отново след малко.' });
  }

  try {
    if (!process.env.STRIPE_SECRET_KEY || process.env.STRIPE_SECRET_KEY.includes('REPLACE')) {
      return res.status(500).json({ error: 'Страницата за плащане не е конфигурирана. Опитайте по-късно.' });
    }
    if (/^sk_live_/.test(process.env.STRIPE_SECRET_KEY) && process.env.STRIPE_ALLOW_LIVE !== 'true') {
      return res.status(503).json({ error: 'Реалните плащания са изключени. Използвайте тестов режим.' });
    }
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    const { items, email, checkoutAttemptId } = req.body || {};
    const normalized = normalizeItems(items);
    if (normalized.error) return res.status(400).json({ error: normalized.error });
    const cleanItems = normalized.items;
    const cleanAttemptId = typeof checkoutAttemptId === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(checkoutAttemptId)
      ? checkoutAttemptId
      : crypto.randomBytes(16).toString('hex');

    const cleanEmail =
      typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())
        ? email.trim().slice(0, 254)
        : undefined;

    const productIds = [...new Set(cleanItems.map(i => i.id))];
    let products;
    if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY) {
      const supabase = createClient(
        process.env.SUPABASE_URL,
        process.env.SUPABASE_SERVICE_KEY
      );
      const { data, error } = await supabase
        .from('products')
        .select('id, name, description, price, price_500, price_1000, image_url, active')
        .in('id', productIds)
        .eq('active', true);
      if (error) throw error;
      products = data;
    } else {
      // Static fallback (non-production/dev only): no active flag in file.
      products = loadStaticProducts().filter(p => productIds.includes(p.id));
    }
    if (!products?.length) {
      return res.status(400).json({ error: 'Products not found' });
    }
    const missingIds = productIds.filter(id => !products.some(p => p && p.id === id));
    if (missingIds.length > 0) {
      return res.status(400).json({ error: 'One or more products are unavailable' });
    }

    const lineItems = cleanItems.map(item => {
      const product = products.find(p => p.id === item.id);
      if (!product) throw new Error(`Product ${item.id} not found`);
      const { amount, label } = getUnitAmount(product, item.weight);
      const unitAmount = Math.max(0, Math.round(Number(amount) || 0));
      if (!unitAmount) throw new Error(`Invalid price for ${item.id}`);

      // M4-S1/S1R: only include policy-valid product images in Stripe
      // product_data.images; invalid/empty => [] (checkout must not break).
      let stripeImages = [];
      if (product.image_url) {
        const normalizedImage = normalizeProductImageUrlForStorage(String(product.image_url).slice(0, 1000));
        if (normalizedImage.ok && normalizedImage.value) stripeImages = [normalizedImage.value];
      }

      return {
        price_data: {
          currency: 'eur',
          unit_amount: unitAmount,
          product_data: {
            name: `${product.name} — ${label}`.slice(0, 120),
            description: (product.description || undefined),
            images: stripeImages,
          },
        },
        quantity: item.quantity,
      };
    });

    const siteUrl = getSiteUrl();
    // Idempotency: same checkout attempt retries share key; new intentional attempts get a new key.
    const idemKey = crypto.createHash('sha256')
      .update(JSON.stringify({ items: cleanItems, email: cleanEmail || '', attempt: cleanAttemptId }))
      .digest('hex')
      .slice(0, 32);

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: lineItems,
      customer_email: cleanEmail,
      shipping_address_collection: {
        allowed_countries: ['BG', 'DE', 'FR', 'GB', 'GR', 'RO'],
      },
      phone_number_collection: { enabled: true },
      success_url: `${siteUrl}/success.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${siteUrl}/cancel.html`,
      metadata: {
        items: JSON.stringify(cleanItems),
        source: '420beans',
        checkout_attempt: cleanAttemptId.slice(0, 64),
      },
    }, { idempotencyKey: `chk_${idemKey}` });

    if (!session || typeof session.url !== 'string' || !session.url) {
      return res.status(500).json({ error: 'Payment session could not be created' });
    }
    return res.status(200).json({ url: session.url });
  } catch (err) {
    console.error('Checkout error:', err && err.message ? err.message : err);
    return res.status(500).json({ error: 'Плащането не можа да стартира. Опитай отново.' });
  }
};
