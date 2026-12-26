const { createClient } = require('@supabase/supabase-js');
const { toLatin } = require('../lib/translit');
const { rateLimit } = require('../lib/rate-limit');
const { normalizeProductImageUrlForStorage } = require('../lib/product-image-url');
const fs = require('fs');
const path = require('path');

// M4-S1/S1R: defensive normalization of image URLs for output only.
// Invalid stored image => empty string. No DB mutation.
function normalizeImageForOutput(input) {
  const raw = (input === null || input === undefined) ? '' : String(input).slice(0, 2000);
  if (raw.trim() === '') return '';
  const result = normalizeProductImageUrlForStorage(raw);
  return result.ok ? result.value : '';
}

function loadStaticProducts() {
  const productsPath = path.join(__dirname, '..', 'products.json');
  const raw = JSON.parse(fs.readFileSync(productsPath, 'utf8'));
  // products.json is authored in euros (admin-facing); the rest of the system
  // (frontend display, Stripe) works in cents, so normalise here.
  return raw.map(p => ({
    id: p.id,
    category: p.category || 'filter',
    badge: p.badge || '',
    image: normalizeImageForOutput(p.image),
    price: Math.round((p.price || 0) * 100),
    price_500: Math.round(((p.price_500 != null ? p.price_500 : (p.price || 0) * 2)) * 100),
    price_1000: Math.round(((p.price_1000 != null ? p.price_1000 : (p.price || 0) * 4)) * 100),
    roast: p.roast === null || p.roast === undefined ? 50 : p.roast,
    stripeLink: p.stripeLink || '',
    en: {
      name: (p.en && p.en.name) ? p.en.name : (p.name || ''),
      region: (p.en && p.en.region) ? p.en.region : (p.category || ''),
      notes: (p.en && p.en.notes) ? p.en.notes : (p.description || ''),
      process: (p.en && p.en.process) ? p.en.process : ''
    },
    bg: {
      name: (p.bg && p.bg.name) ? p.bg.name : (p.name || ''),
      region: (p.bg && p.bg.region) ? p.bg.region : (p.category || ''),
      notes: (p.bg && p.bg.notes) ? p.bg.notes : (p.description || ''),
      process: (p.bg && p.bg.process) ? p.bg.process : ''
    }
  }));
}

function mapSupabaseRow(p) {
  return {
    id: p.id,
    category: p.category || 'filter',
    badge: p.badge || '',
    image: normalizeImageForOutput(p.image_url || p.image || ''),
    presentation: normalizeImageForOutput(p.presentation || p.presentation_image || p.presentationImage || ''),
    price: p.price || 0,
    price_500: p.price_500 != null ? p.price_500 : ((p.price || 0) * 2),
    price_1000: p.price_1000 != null ? p.price_1000 : ((p.price || 0) * 4),
    roast: p.roast === null || p.roast === undefined ? 50 : p.roast,
    stripeLink: p.stripe_link || p.stripeLink || '',
    en: {
      name: toLatin(p.name_en || p.name || ''),
      region: toLatin(p.region_en || p.region || p.category || ''),
      notes: p.description_en || p.description || '',
      process: p.process_en || p.process || ''
    },
    bg: {
      name: p.name_bg || p.name || '',
      region: p.region_bg || p.region || p.category || '',
      notes: p.description_bg || p.description || '',
      process: p.process_bg || p.process || ''
    }
  };
}

module.exports = async (req, res) => {
  try {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    // A1.16: default no-store; override to public only on successful catalog responses.
    res.setHeader('Cache-Control', 'no-store');

    if (req.method === 'OPTIONS') {
      return res.status(200).end();
    }
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

    const rl = rateLimit(req, { limit: 60, windowMs: 60 * 1000 });
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec || 60));
      return res.status(429).json({ error: 'Too many requests' });
    }

    const configured = !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY);

    // Diagnostic: only booleans, never secrets.
    console.log('Products ENV CHECK', { configured });

    // Production must never silently serve stale products.json when the live
    // catalog source is missing or failing: surface an explicit error instead.
    const isProduction = process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';

    if (!configured) {
      if (isProduction) {
        console.error('Products source unavailable: supabase not configured');
        return res.status(503).json({ error: 'Catalog temporarily unavailable' });
      }
      const products = loadStaticProducts();
      console.log('Products source: fallback (supabase not configured), count=', products.length);
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=300');
      return res.status(200).json({ products, source: 'fallback', reason: 'not_configured' });
    }

    const supabase = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_SERVICE_KEY
    );

     const { data, error } = await supabase
       .from('products')
       .select(['id','created_at','active','sort_order','name','name_bg','description','description_bg','price','price_500','price_1000','image_url','category','region','region_bg','process','process_bg','badge','roast'].join(','))
       .eq('active', true)
       .order('created_at', { ascending: true });

    if (error) {
      // Safe diagnostic: message/code/details only, no secrets.
      console.error('Products Supabase error:', {
        message: error.message,
        code: error.code,
        details: error.details,
        hint: error.hint
      });
      if (isProduction) {
        return res.status(503).json({ error: 'Catalog temporarily unavailable' });
      }
      const products = loadStaticProducts();
      console.log('Products source: fallback (supabase error), count=', products.length);
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=300');
      return res.status(200).json({ products, source: 'fallback', reason: 'supabase_error' });
    }

    const rows = (data || [])
      .filter(p => p.active !== false)
      .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));

    if (rows.length === 0) {
      console.log('Products Supabase: valid but empty (0 active rows out of', (data || []).length, 'total)');
    }

    const products = rows.map(mapSupabaseRow);
    console.log('Products source: supabase, count=', products.length, 'raw=', (data || []).length);

    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=300');
    return res.status(200).json({ products, source: 'supabase', total: (data || []).length });

  } catch (err) {
    console.error('Products unexpected error:', err && err.message ? err.message : err);
    const isProduction = process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';
    if (isProduction) {
      return res.status(503).json({ error: 'Catalog temporarily unavailable' });
    }
    try {
      const products = loadStaticProducts();
      console.log('Products source: fallback (unexpected error), count=', products.length);
      return res.status(200).json({ products, source: 'fallback', reason: 'unexpected_error' });
    } catch (e) {
      return res.status(500).json({ error: 'Failed to load products' });
    }
  }
};

// Test-friendly export of the output normalizer (handler stays callable).
module.exports.normalizeImageForOutput = normalizeImageForOutput;