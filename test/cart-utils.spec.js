import { describe, it, expect } from "vitest";
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const { normalizeCartItems, cartTotalCents, formatEur } = require("../lib/cart-utils.js");

describe("cart-utils", () => {
  it("normalizes valid items and refreshes price from catalog", () => {
    const catalog = { p1: { price: 1400, price500: 2700, price1000: 5200 } };
    const out = normalizeCartItems([{ id: "p1", qty: 2, weight: 250, price: 1 }], catalog);
    expect(out).toEqual([{ id: "p1", qty: 2, weight: 250, price: 1400 }]);
  });

  it("drops invalid entries and clamps qty/weight", () => {
    const out = normalizeCartItems([
      null,
      { id: "../bad", qty: 1, weight: 250, price: 100 },
      { id: "ok", qty: 999, weight: 500, price: 100 },
      { id: "ok", qty: 1, weight: 500, price: 100 },
      { id: "x", qty: 1, weight: 333, price: 100 },
    ], {});
    expect(out).toEqual([{ id: "ok", qty: 20, weight: 500, price: 100 }]);
  });

  it("ignores non-array and invalid price", () => {
    expect(normalizeCartItems("bad", {})).toEqual([]);
    expect(normalizeCartItems([{ id: "a", qty: 1, weight: 250, price: -5 }], {})[0].price).toBe(0);
  });

  it("calculates totals and formats EUR", () => {
    const items = [{ price: 1400, qty: 2 }, { price: 2700, qty: 1 }];
    expect(cartTotalCents(items)).toBe(5500);
    expect(formatEur(5500)).toBe("€55.00");
  });

  it("handles corrupt storage shapes safely", () => {
    expect(normalizeCartItems(null, {})).toEqual([]);
    expect(normalizeCartItems(undefined, {})).toEqual([]);
    expect(normalizeCartItems({}, {})).toEqual([]);
    expect(normalizeCartItems("[]", {})).toEqual([]);
    expect(normalizeCartItems([null, false, 0, "x", []], {})).toEqual([]);
  });

  it("drops invalid ids, weights, and sanitizes qty/price", () => {
    const catalog = { p1: { price: 1000, price500: 1900, price1000: 3600 } };
    const out = normalizeCartItems([
      { id: "p1", qty: -5, weight: 250, price: 99999 },
      { id: "p1", qty: 1.7, weight: 250, price: -1 },
      { id: "p1", qty: 1, weight: 999, price: 1000 },
      { id: "bad/id", qty: 1, weight: 250, price: 1000 },
      { id: "", qty: 1, weight: 250, price: 1000 },
    ], catalog);
    expect(out).toEqual([{ id: "p1", qty: 3, weight: 250, price: 1000 }]);
  });

  it("merges duplicate id+weight and caps at max qty/items", () => {
    const raw = [];
    for (let i = 0; i < 60; i++) raw.push({ id: "p" + i, qty: 1, weight: 250, price: 100 });
    const out = normalizeCartItems(raw, {});
    expect(out.length).toBe(50);
    const merged = normalizeCartItems([{ id: "p1", qty: 10, weight: 250, price: 100 }, { id: "p1", qty: 15, weight: 250, price: 100 }], {});
    expect(merged[0].qty).toBe(20);
  });

  it("cartTotalCents ignores invalid values and handles NaN/Infinity", () => {
    expect(cartTotalCents([{ price: NaN, qty: 1 }, { price: 100, qty: Infinity }, { price: 200, qty: 2 }])).toBe(400);
    expect(cartTotalCents("bad")).toBe(0);
    expect(formatEur(NaN)).toBe("€0.00");
    expect(formatEur(Infinity)).toBe("€0.00");
  });
});
