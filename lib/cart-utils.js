function normalizeCartItems(raw, catalog, opts) {
  const allowedWeights = new Set([250, 500, 1000]);
  const maxQty = (opts && opts.maxQty) || 20;
  const maxItems = (opts && opts.maxItems) || 50;
  const maxPrice = (opts && opts.maxPrice) || 10000000;
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id == null ? '' : item.id).trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) continue;
    const weight = Number(item.weight);
    if (!allowedWeights.has(weight)) continue;
    const qtyNum = Math.round(Number(item.qty));
    const qty = Math.min(maxQty, Math.max(1, Number.isFinite(qtyNum) ? qtyNum : 1));
    let price = Math.round(Number(item.price));
    if (!Number.isFinite(price) || price < 0 || price > maxPrice) price = 0;
    const p = catalog && typeof catalog === 'object' ? catalog[id] : null;
    if (p) {
      const catalogPrice = weight === 1000 ? p.price1000 : weight === 500 ? p.price500 : p.price;
      if (Number.isFinite(Number(catalogPrice)) && Number(catalogPrice) >= 0) price = Math.round(Number(catalogPrice));
    }
    const existing = out.find(i => i.id === id && i.weight === weight);
    if (existing) existing.qty = Math.min(maxQty, existing.qty + qty);
    else out.push({ id, qty, weight, price });
  }
  return out.slice(0, maxItems);
}

function cartTotalCents(items) {
  if (!Array.isArray(items)) return 0;
  return items.reduce((sum, i) => {
    const price = Math.round(Number(i && i.price));
    const qty = Math.round(Number(i && i.qty));
    if (!Number.isFinite(price) || !Number.isFinite(qty) || price < 0 || qty <= 0) return sum;
    return sum + price * qty;
  }, 0);
}

function formatEur(cents) {
  const n = Math.round(Number(cents));
  const value = (Number.isFinite(n) ? n : 0) / 100;
  return '€' + value.toFixed(2);
}

const api = { normalizeCartItems, cartTotalCents, formatEur };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.CartUtils = api;
