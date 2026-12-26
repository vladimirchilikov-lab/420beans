import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
require("./__stubs/setup-module-load.cjs");
const supabaseStub = require("./__stubs/supabase-js.js");
const rlStub = require("./__stubs/setup-module-load.cjs").__rateLimit;

function mockRes() {
  return { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), end: vi.fn().mockReturnThis() };
}
function buildChain() {
  return { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockResolvedValue({ data: [], error: null }) };
}

let handler;
const OLD_ENV = process.env;

describe("Products API regression", () => {
  beforeEach(() => {
    process.env = { ...OLD_ENV, SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_KEY: "srv" };
    supabaseStub.__reset();
    if (rlStub && rlStub.__resetRateLimit) rlStub.__resetRateLimit();
    vi.resetModules();
    handler = require("../api/products.js");
  });
  afterEach(() => { process.env = OLD_ENV; });

  it("handles OPTIONS", async () => {
    const res = mockRes();
    await handler({ method: "OPTIONS", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("rejects unsupported methods", async () => {
    const res = mockRes();
    await handler({ method: "POST", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(405);
  });

  it("returns mapped products and no internal fields leak", async () => {
    const chain = buildChain();
    chain.order.mockResolvedValue({ data: [{ id: "p1", name_en: "Coffee", price: 1400, active: true, sort_order: 1, created_at: "2026-01-01", secret_internal: "x" }], error: null });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    const body = res.json.mock.calls[0][0];
    expect(body.source).toBe("supabase");
    expect(body.products[0].id).toBe("p1");
    expect(body.products[0].secret_internal).toBeUndefined();
    expect(body.products[0].price).toBe(1400);
  });

  it("sanitizes supabase error details from public response", async () => {
    const chain = buildChain();
    chain.order.mockResolvedValue({ data: null, error: { message: "secret db", code: "X", details: "d", hint: "h" } });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    const body = res.json.mock.calls[0][0];
    expect(body.reason).toBe("supabase_error");
    expect(body.error).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain("secret db");
  });

  it("enforces rate limit", async () => {
    if (rlStub && rlStub.__setRateLimit) rlStub.__setRateLimit(() => ({ allowed: false, retryAfterSec: 9 }));
    const res = mockRes();
    await handler({ method: "GET", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(429);
  });

  it("returns empty array as valid supabase response (no stale fallback override)", async () => {
    const chain = buildChain();
    chain.order.mockResolvedValue({ data: [], error: null });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    const body = res.json.mock.calls[0][0];
    expect(body.source).toBe("supabase");
    expect(body.products).toEqual([]);
  });

  it("falls back to static when supabase not configured", async () => {
    process.env = { ...OLD_ENV };
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_KEY;
    vi.resetModules();
    handler = require("../api/products.js");
    const res = mockRes();
    await handler({ method: "GET", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    const body = res.json.mock.calls[0][0];
    expect(Array.isArray(body.products)).toBe(true);
    expect(["static","none","fallback"]).toContain(body.source);
  });

  it("does not silently fall back to static in production on Supabase error", async () => {
    process.env.VERCEL_ENV = "production";
    const chain = buildChain();
    chain.order.mockResolvedValue({ data: null, error: { message: "secret db", code: "X" } });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(503);
    const body = res.json.mock.calls[0][0];
    expect(body.error).toBeTruthy();
    expect(JSON.stringify(body)).not.toContain("secret db");
  });

  it("does not silently fall back to static in production when Supabase is not configured", async () => {
    process.env.VERCEL_ENV = "production";
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_KEY;
    vi.resetModules();
    handler = require("../api/products.js");
    const res = mockRes();
    await handler({ method: "GET", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(503);
  });

  it("excludes inactive products (A1-04)", async () => {
    const chain = buildChain();
    chain.order.mockResolvedValue({ data: [{ id: "p1", name_en: "Active", price: 1000, active: true, sort_order: 1 }, { id: "p2", name_en: "Inactive", price: 1000, active: false, sort_order: 2 }], error: null });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    const body = res.json.mock.calls[0][0];
    expect(body.products.map(p => p.id)).toEqual(["p1"]);
    expect(chain.eq).toHaveBeenCalledWith("active", true);
  });

  it("uses explicit DB column allowlist (A1.20.2) and keeps response schema", async () => {
    const chain = buildChain();
    chain.order.mockResolvedValue({ data: [{ id: "p1", name: "Name", name_en: "Name EN", name_bg: "???", description: "d", description_en: "de", description_bg: "dbg", price: 1400, price_500: 2800, price_1000: 5600, image_url: "https://x.supabase.co/storage/v1/object/public/products/img.jpg", category: "filter", region: "R", region_en: "RE", region_bg: "RBG", process: "P", process_en: "PE", process_bg: "PBG", badge: "new", roast: 50, sort_order: 1, active: true, created_at: "2026-01-01", stripe_link: "" }], error: null });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    const selectArg = chain.select.mock.calls[0][0];
    expect(selectArg).not.toBe("*");
    expect(selectArg).toContain("id");
    expect(selectArg).toContain("name_bg");
    expect(selectArg).toContain("image_url");
    expect(selectArg).toContain("active");
    expect(selectArg).toContain("sort_order");
    const body = res.json.mock.calls[0][0];
    expect(body.source).toBe("supabase");
    expect(body.products[0]).toMatchObject({ id: "p1", category: "filter", badge: "new", image: "https://x.supabase.co/storage/v1/object/public/products/img.jpg", price: 1400, price_500: 2800, price_1000: 5600, roast: 50 });
    expect(body.products[0].en).toMatchObject({ name: "Name EN", region: "RE", notes: "de", process: "PE" });
    expect(body.products[0].bg).toMatchObject({ name: "???", region: "RBG", notes: "dbg", process: "PBG" });
  });

  it("sets explicit cache headers (A1.16/A1.18.1)", async () => {
    const getCache = (res) => res.setHeader.mock.calls.filter(c => c[0] === 'Cache-Control').map(c => c[1]);

    // success -> public cache
    const chain = buildChain();
    chain.order.mockResolvedValue({ data: [{ id: "p1", name_en: "Coffee", price: 1400, active: true, sort_order: 1 }], error: null });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const ok = mockRes();
    await handler({ method: "GET", headers: {} }, ok);
    expect(ok.status).toHaveBeenCalledWith(200);
    expect(getCache(ok)).toContain('public, max-age=0, s-maxage=60, stale-while-revalidate=300');

    // OPTIONS -> no-store
    const opt = mockRes();
    await handler({ method: "OPTIONS", headers: {} }, opt);
    expect(opt.status).toHaveBeenCalledWith(200);
    expect(getCache(opt)).toContain('no-store');
    expect(getCache(opt)).not.toContain('public, max-age=0, s-maxage=60, stale-while-revalidate=300');

    // method not allowed -> no-store
    const bad = mockRes();
    await handler({ method: "POST", headers: {} }, bad);
    expect(bad.status).toHaveBeenCalledWith(405);
    expect(getCache(bad)).toContain('no-store');

    // rate limit -> no-store
    if (rlStub && rlStub.__setRateLimit) rlStub.__setRateLimit(() => ({ allowed: false, retryAfterSec: 9 }));
    const rl = mockRes();
    await handler({ method: "GET", headers: {} }, rl);
    expect(rl.status).toHaveBeenCalledWith(429);
    expect(getCache(rl)).toContain('no-store');
  });
});
