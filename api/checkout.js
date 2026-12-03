const Stripe = require('stripe');
const { createClient } = require('@supabase/supabase-js');
const { rateLimit } = require('../lib/rate-limit');
const fs = require('fs');
const path = require('path');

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

module.exports = async (req, res) => {
  const siteOrigin = process.env.SITE_URL || 'https://420beans.vercel.app';
  res.setHeader('Access-Control-Allow-Origin', siteOrigin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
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
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    const { items, email } = req.body;
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'No items provided' });
    }

    const cleanEmail =
      typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())
        ? email.trim()
        : undefined;
    const productIds = items.map(i => i.id);
    let products;
    if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY) {
      const supabase = createClient(
        process.env.SUPABASE_URL,
        process.env.SUPABASE_SERVICE_KEY
      );
      const { data, error } = await supabase
        .from('products')
        .select('id, name, description, price, price_500, price_1000, image_url')
        .in('id', productIds);
      if (error) throw error;
      products = data;
    } else {
      products = loadStaticProducts().filter(p => productIds.includes(p.id));
    }
    if (!products?.length) {
      return res.status(400).json({ error: 'Products not found' });
    }
    const lineItems = items.map(item => {
      const product = products.find(p => p.id === item.id);
      if (!product) throw new Error(`Product ${item.id} not found`);
      const qty = parseInt(item.quantity, 10);
      if (!qty || qty < 1 || qty > 20) throw new Error('Invalid quantity');

      // Избери цена според теглото
      let unitAmount = product.price; // 250г по подразбиране
      let weightLabel = '250г';
      if (item.weight === 500) {
        unitAmount = product.price_500 || product.price * 2;
        weightLabel = '500г';
      } else if (item.weight === 1000) {
        unitAmount = product.price_1000 || product.price * 4;
        weightLabel = '1кг';
      }

      return {
        price_data: {
          currency: 'eur',
          unit_amount: unitAmount,
          product_data: {
            name: `${product.name} — ${weightLabel}`,
            description: product.description || undefined,
            images: product.image_url ? [product.image_url] : [],
          },
        },
        quantity: qty,
      };
    });

    const siteUrl = process.env.SITE_URL || 'https://420beans.vercel.app';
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
        items: JSON.stringify(items),
        source: '420beans',
      },
    });
    return res.status(200).json({ url: session.url });
  } catch (err) {
    console.error('Checkout error:', err && err.message ? err.message : err);
    return res.status(500).json({ error: 'Плащането не можа да стартира. Опитай отново.' });
  }
};