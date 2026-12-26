import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
require("./__stubs/setup-module-load.cjs");
const supabaseStub = require("./__stubs/supabase-js.js");
const stripeStub = require("./__stubs/stripe.js");
const rlStub = require("./__stubs/setup-module-load.cjs").__rateLimit;

function mockRes() {
  return { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), end: vi.fn().mockReturnThis() };
}

let handler;
const OLD_ENV = process.env;

function buildChain(overrides = {}) {
  return {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue(overrides.maybeSingle || { data: null, error: null })
  };
}

describe("Order status API regression", () => {
  beforeEach(() => {
    process.env = { ...OLD_ENV, SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_KEY: "srv" };
    delete process.env.SUPABASE_ANON_KEY;
    supabaseStub.__reset();
    if (rlStub && rlStub.__resetRateLimit) rlStub.__resetRateLimit();
    vi.resetModules();
    handler = require("../api/order-status.js");
  });
  afterEach(() => { process.env = OLD_ENV; });

  it("OPTIONS preflight returns 200", async () => {
    const res = mockRes();
    await handler({ method: "OPTIONS", headers: {}, query: {} }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.end).toHaveBeenCalled();
  });

  it("rejects POST with 405", async () => {
    const res = mockRes();
    await handler({ method: "POST", headers: {}, query: {} }, res);
    expect(res.status).toHaveBeenCalledWith(405);
  });

  it("sets CORS and cache headers", async () => {
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "cs_test_abc" } }, res);
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
    expect(res.setHeader).toHaveBeenCalledWith("Access-Control-Allow-Methods", "GET, OPTIONS");
    expect(res.setHeader).toHaveBeenCalledWith("Access-Control-Allow-Origin", expect.any(String));
  });

  it("rejects missing session id with 400", async () => {
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: {} }, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0].error).toBe("Invalid session id");
  });

  it("rejects malformed session id with 400", async () => {
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "not-a-session" } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("rejects empty session id with 400", async () => {
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "" } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("returns pending confirmed=false when Supabase env missing", async () => {
    process.env = { ...OLD_ENV };
    vi.resetModules();
    handler = require("../api/order-status.js");
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "cs_test_abc" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toEqual({ status: "pending", confirmed: false });
  });

  it("returns pending confirmed=false when no order found", async () => {
    const chain = buildChain({ maybeSingle: { data: null, error: null } });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "cs_test_abc" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toEqual({ status: "pending", confirmed: false });
  });

  it("returns paid confirmed=true when order is paid", async () => {
    const chain = buildChain({ maybeSingle: { data: { status: "paid", stripe_session_id: "cs_test_abc" }, error: null } });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "cs_test_abc" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toEqual({ status: "paid", confirmed: true });
  });

  it("returns cancelled confirmed=false when order is cancelled", async () => {
    const chain = buildChain({ maybeSingle: { data: { status: "cancelled", stripe_session_id: "cs_test_abc" }, error: null } });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "cs_test_abc" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toEqual({ status: "cancelled", confirmed: false });
  });

  it("returns pending confirmed=false when order is pending", async () => {
    const chain = buildChain({ maybeSingle: { data: { status: "pending", stripe_session_id: "cs_test_abc" }, error: null } });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "cs_test_abc" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toEqual({ status: "pending", confirmed: false });
  });

  it("does not leak internal DB error details", async () => {
    const chain = buildChain({ maybeSingle: { data: null, error: { message: "secret db" } } });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "cs_test_abc" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    const body = JSON.stringify(res.json.mock.calls[0][0]);
    expect(body).not.toContain("secret db");
    expect(res.json.mock.calls[0][0]).toEqual({ status: "pending", confirmed: false });
  });

  it("enforces rate limit", async () => {
    if (rlStub && rlStub.__setRateLimit) rlStub.__setRateLimit(() => ({ allowed: false, retryAfterSec: 5 }));
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "cs_test_abc" } }, res);
    expect(res.status).toHaveBeenCalledWith(429);
    expect(res.setHeader).toHaveBeenCalledWith("Retry-After", "5");
  });

  it("accepts cs_live_ prefixed session ids", async () => {
    const chain = buildChain({ maybeSingle: { data: { status: "paid", stripe_session_id: "cs_live_abc" }, error: null } });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "cs_live_abc" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toEqual({ status: "paid", confirmed: true });
  });

  it("rejects session id longer than 255 chars", async () => {
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "cs_test_" + "a".repeat(300) } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });
});

describe("Order status Stripe fallback", () => {
  beforeEach(() => {
    process.env = { ...OLD_ENV, SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_KEY: "srv", STRIPE_SECRET_KEY: "sk_test_123" };
    delete process.env.SUPABASE_ANON_KEY;
    supabaseStub.__reset();
    stripeStub.__reset();
    if (rlStub && rlStub.__resetRateLimit) rlStub.__resetRateLimit();
    vi.resetModules();
    handler = require("../api/order-status.js");
  });
  afterEach(() => { process.env = OLD_ENV; });

  it("returns paid when order missing from DB but Stripe session is paid", async () => {
    const chain = buildChain({ maybeSingle: { data: null, error: null } });
    chain.insert = vi.fn().mockResolvedValue({ error: null });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    stripeStub.__setRetrieveSession(() => ({ id: "cs_test_abc", payment_status: "paid", currency: "eur", mode: "payment", amount_total: 2500, customer_details: { email: "a@b.com" } }));
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "cs_test_abc" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toEqual({ status: "paid", confirmed: true });
  });

  it("returns pending when Stripe session is not paid", async () => {
    const chain = buildChain({ maybeSingle: { data: null, error: null } });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    stripeStub.__setRetrieveSession(() => ({ id: "cs_test_abc", payment_status: "unpaid", currency: "eur", mode: "payment" }));
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "cs_test_abc" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toEqual({ status: "pending", confirmed: false });
  });

  it("returns pending when STRIPE_SECRET_KEY is not set and order missing", async () => {
    process.env = { ...OLD_ENV, SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_KEY: "srv" };
    delete process.env.STRIPE_SECRET_KEY;
    vi.resetModules();
    handler = require("../api/order-status.js");
    const chain = buildChain({ maybeSingle: { data: null, error: null } });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "cs_test_abc" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toEqual({ status: "pending", confirmed: false });
  });
});