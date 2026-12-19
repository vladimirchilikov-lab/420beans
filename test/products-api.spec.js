import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
require("./__stubs/setup-module-load.cjs");
const supabaseStub = require("./__stubs/supabase-js.js");
const rlStub = require("./__stubs/setup-module-load.cjs").__rateLimit;

function mockRes() {
  return { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), end: vi.fn().mockReturnThis() };
}
function buildChain() {
  return { select: vi.fn().mockReturnThis(), order: vi.fn().mockResolvedValue({ data: [], error: null }) };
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
});