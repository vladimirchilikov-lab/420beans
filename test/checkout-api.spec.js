import { describe, it, expect, beforeEach, vi } from "vitest";
require("./__stubs/setup-module-load.cjs");
const stripeStub = require("./__stubs/stripe.js");

function mockRes() {
  return {
    setHeader: vi.fn(),
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    end: vi.fn().mockReturnThis(),
  };
}

let handler;
const OLD_ENV = process.env;

describe("Checkout API", () => {
  beforeEach(() => {
    process.env = { ...OLD_ENV, STRIPE_SECRET_KEY: "sk_test_123", SITE_URL: "https://example.test" };
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_KEY;
    stripeStub.__reset();
    vi.resetModules();
    // re-require handler so it picks env and stubs
    handler = require("../api/checkout.js");
  });

  it("rejects non-POST", async () => {
    const res = mockRes();
    await handler({ method: "GET", headers: {}, body: {} }, res);
    expect(res.status).toHaveBeenCalledWith(405);
  });

  it("rejects invalid weight", async () => {
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { items: [{ id: "p1", quantity: 1, weight: 999 }] } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0].error).toMatch(/Invalid weight/);
  });

  it("rejects invalid quantity", async () => {
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { items: [{ id: "p1", quantity: 0, weight: 250 }] } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("creates session with server-side price and cleaned metadata", async () => {
    let captured;
    stripeStub.__setCreateSession(async (args, opts) => {
      captured = { args, opts };
      return { id: "cs_test", url: "https://stripe.test/ok" };
    });
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { items: [{ id: "p1", quantity: 2, weight: 500, evil: "x" }], email: "a@b.com", checkoutAttemptId: "attempt-1" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(captured.args.mode).toBe("payment");
    expect(captured.args.line_items[0].price_data.currency).toBe("eur");
    expect(captured.args.line_items[0].quantity).toBe(2);
    expect(captured.args.metadata.items).toBe(JSON.stringify([{ id: "p1", quantity: 2, weight: 500 }]));
    expect(captured.args.metadata.checkout_attempt).toBe("attempt-1");
    expect(captured.opts.idempotencyKey).toMatch(/^chk_[a-f0-9]{32}$/);
  });

  it("uses same idempotency key for same attempt retry and different key for new attempt", async () => {
    const keys = [];
    stripeStub.__setCreateSession(async (_args, opts) => { keys.push(opts.idempotencyKey); return { id: "cs_test", url: "https://stripe.test/ok" }; });
    const body = { items: [{ id: "p1", quantity: 1, weight: 250 }], email: "a@b.com" };
    await handler({ method: "POST", headers: {}, body: { ...body, checkoutAttemptId: "same-attempt" } }, mockRes());
    await handler({ method: "POST", headers: {}, body: { ...body, checkoutAttemptId: "same-attempt" } }, mockRes());
    await handler({ method: "POST", headers: {}, body: { ...body, checkoutAttemptId: "new-attempt" } }, mockRes());
    expect(keys[0]).toMatch(/^chk_[a-f0-9]{32}$/);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("rejects when Stripe not configured", async () => {
    process.env.STRIPE_SECRET_KEY = "REPLACE_ME";
    vi.resetModules();
    handler = require("../api/checkout.js");
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { items: [{ id: "p1", quantity: 1, weight: 250 }] } }, res);
    expect(res.status).toHaveBeenCalledWith(500);
  });

  it("returns 500 when Stripe session creation throws", async () => {
    stripeStub.__setCreateSession(async () => { throw new Error("stripe down"); });
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { items: [{ id: "p1", quantity: 1, weight: 250 }], checkoutAttemptId: "a1" } }, res);
    expect(res.status).toHaveBeenCalledWith(500);
  });

  it("blocks live Stripe keys unless explicitly enabled", async () => {
    process.env.STRIPE_SECRET_KEY = "sk_live_blocked";
    delete process.env.STRIPE_ALLOW_LIVE;
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { items: [{ id: "p1", quantity: 1, weight: 250 }] } }, res);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json.mock.calls[0][0].error).toContain("тестов режим");
  });

  it("returns 500 when Stripe session has no url", async () => {
    stripeStub.__setCreateSession(async () => ({ id: "cs_test", url: "" }));
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { items: [{ id: "p1", quantity: 1, weight: 250 }], checkoutAttemptId: "a2" } }, res);
    expect(res.status).toHaveBeenCalledWith(500);
  });

  it("rejects malformed/empty bodies and oversized items", async () => {
    const r1 = mockRes();
    await handler({ method: "POST", headers: {}, body: {} }, r1);
    expect(r1.status).toHaveBeenCalledWith(400);
    const r2 = mockRes();
    await handler({ method: "POST", headers: {}, body: { items: [] } }, r2);
    expect(r2.status).toHaveBeenCalledWith(400);
    const big = Array.from({ length: 51 }, () => ({ id: "p1", quantity: 1, weight: 250 }));
    const r3 = mockRes();
    await handler({ method: "POST", headers: {}, body: { items: big } }, r3);
    expect(r3.status).toHaveBeenCalledWith(400);
  });

  it("ignores invalid email but accepts valid email", async () => {
    let captured;
    stripeStub.__setCreateSession(async (args) => { captured = args; return { id: "cs_test", url: "https://stripe.test/ok" }; });
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { items: [{ id: "p1", quantity: 1, weight: 250 }], email: "not-an-email", checkoutAttemptId: "a3" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(captured.customer_email).toBeUndefined();
  });
});

describe("Checkout API ? inactive/missing products (A1-04)", () => {
  beforeEach(() => {
    process.env = { ...OLD_ENV, STRIPE_SECRET_KEY: "sk_test_123", SITE_URL: "https://example.test", SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_KEY: "srv" };
    stripeStub.__reset();
    vi.resetModules();
  });

  it("rejects checkout when requested product is inactive/missing from active DB results", async () => {
    vi.doMock("@supabase/supabase-js", () => ({
      createClient: () => ({
        from: () => {
          const chain = {
            select() { return chain; },
            in() { return chain; },
            eq() { return Promise.resolve({ data: [], error: null }); },
          };
          return chain;
        },
      }),
    }));
    handler = require("../api/checkout.js");
    let sessionCalled = false;
    stripeStub.__setCreateSession(async () => { sessionCalled = true; return { id: "cs_test", url: "https://stripe.test/ok" }; });
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { items: [{ id: "p-inactive", quantity: 1, weight: 250 }] } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(sessionCalled).toBe(false);
  });

  it("rejects checkout when one requested product is not active", async () => {
    vi.doMock("@supabase/supabase-js", () => ({
      createClient: () => ({
        from: () => {
          const chain = {
            select() { return chain; },
            in() { return chain; },
            eq() { return Promise.resolve({ data: [{ id: "p1", name: "A", description: "", price: 1000, price_500: 2000, price_1000: 4000, image_url: "", active: true }], error: null }); },
          };
          return chain;
        },
      }),
    }));
    handler = require("../api/checkout.js");
    let sessionCalled = false;
    stripeStub.__setCreateSession(async () => { sessionCalled = true; return { id: "cs_test", url: "https://stripe.test/ok" }; });
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { items: [{ id: "p1", quantity: 1, weight: 250 }, { id: "p2-missing", quantity: 1, weight: 250 }] } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(sessionCalled).toBe(false);
  });

  it("sets no-store cache headers for dynamic/checkout responses (A1.18.1)", async () => {
    const opt = mockRes();
    await handler({ method: "OPTIONS", headers: { origin: "https://beans420.com" } }, opt);
    expect(opt.status).toHaveBeenCalledWith(200);
    expect(opt.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");

    const bad = mockRes();
    await handler({ method: "GET", headers: { origin: "https://beans420.com" } }, bad);
    expect(bad.status).toHaveBeenCalledWith(405);
    expect(bad.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");

    const badBody = mockRes();
    await handler({ method: "POST", headers: { origin: "https://beans420.com" }, body: { cart: [] } }, badBody);
    expect(badBody.status).toHaveBeenCalledWith(400);
    expect(badBody.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
  });
});
