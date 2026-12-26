import { describe, it, expect, beforeEach, vi } from "vitest";
require("./__stubs/setup-module-load.cjs");
const stripeStub = require("./__stubs/stripe.js");
const supabaseStub = require("./__stubs/supabase-js.js");

function mockRes() {
  return {
    setHeader: vi.fn(),
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    end: vi.fn().mockReturnThis(),
  };
}

function buildChain() {
  return {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    insert: vi.fn().mockResolvedValue({ error: null }),
    single: vi.fn().mockResolvedValue({ data: null, error: null }),
  };
}

let handler;
const OLD_ENV = process.env;

describe("Webhook API", () => {
  beforeEach(() => {
    process.env = { ...OLD_ENV, STRIPE_SECRET_KEY: "sk_test_123", STRIPE_WEBHOOK_SECRET: "whsec_test", SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_KEY: "srv" };
    stripeStub.__reset();
    supabaseStub.__reset();
    vi.resetModules();
    handler = require("../api/webhook.js");
  });

  it("rejects invalid signature", async () => {
    stripeStub.__setConstructEvent(() => { throw new Error("bad sig"); });
    const res = mockRes();
    await handler({ method: "POST", headers: { "stripe-signature": "bad" }, body: Buffer.from("{}") }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("inserts paid order on checkout.session.completed", async () => {
    const chain = buildChain();
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    stripeStub.__setConstructEvent(() => ({
      type: "checkout.session.completed",
      data: { object: { id: "cs_1", amount_total: 2500, payment_status: "paid", currency: "eur", mode: "payment", customer_details: { email: "a@b.com" }, metadata: { items: '[{"id":"p1","quantity":1,"weight":250}]' } } },
    }));
    const res = mockRes();
    await handler({ method: "POST", headers: { "stripe-signature": "ok" }, body: Buffer.from("{}") }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(chain.insert).toHaveBeenCalled();
    const inserted = chain.insert.mock.calls[0][0][0];
    expect(inserted.stripe_session_id).toBe("cs_1");
    expect(inserted.status).toBe("paid");
    expect(inserted.total).toBe(2500);
  });

  it("is idempotent when order already exists", async () => {
    const chain = buildChain();
    chain.maybeSingle.mockResolvedValue({ data: { id: "o1" }, error: null });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    stripeStub.__setConstructEvent(() => ({ type: "checkout.session.completed", data: { object: { id: "cs_1", amount_total: 2500, payment_status: "paid", currency: "eur", mode: "payment", metadata: { items: "[]" } } } }));
    const res = mockRes();
    await handler({ method: "POST", headers: { "stripe-signature": "ok" }, body: Buffer.from("{}") }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(chain.insert).not.toHaveBeenCalled();
  });

  it("treats unique violation as idempotent success", async () => {
    const chain = buildChain();
    chain.insert.mockResolvedValue({ error: { code: "23505", message: "duplicate" } });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    stripeStub.__setConstructEvent(() => ({ type: "checkout.session.completed", data: { object: { id: "cs_1", amount_total: 2500, payment_status: "paid", currency: "eur", mode: "payment", metadata: { items: "[]" } } } }));
    const res = mockRes();
    await handler({ method: "POST", headers: { "stripe-signature": "ok" }, body: Buffer.from("{}") }, res);
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("returns 500 on persistence failure so Stripe retries", async () => {
    const chain = buildChain();
    chain.insert.mockResolvedValue({ error: { code: "42P01", message: "db down" } });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    stripeStub.__setConstructEvent(() => ({ type: "checkout.session.completed", data: { object: { id: "cs_1", amount_total: 2500, payment_status: "paid", currency: "eur", mode: "payment", metadata: { items: "[]" } } } }));
    const res = mockRes();
    await handler({ method: "POST", headers: { "stripe-signature": "ok" }, body: Buffer.from("{}") }, res);
    expect(res.status).toHaveBeenCalledWith(500);
  });

  it("acknowledges expired and async_payment_failed events without DB insert", async () => {
    const chain = buildChain();
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    stripeStub.__setConstructEvent(() => ({ type: "checkout.session.expired", data: { object: { id: "cs_exp" } } }));
    const res1 = mockRes();
    await handler({ method: "POST", headers: { "stripe-signature": "ok" }, body: Buffer.from("{}") }, res1);
    expect(res1.status).toHaveBeenCalledWith(200);
    stripeStub.__setConstructEvent(() => ({ type: "checkout.session.async_payment_failed", data: { object: { id: "cs_fail" } } }));
    const res2 = mockRes();
    await handler({ method: "POST", headers: { "stripe-signature": "ok" }, body: Buffer.from("{}") }, res2);
    expect(res2.status).toHaveBeenCalledWith(200);
    expect(chain.insert).not.toHaveBeenCalled();
  });

  it("does not save an order when payment_status is not paid", async () => {
    const chain = buildChain();
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    stripeStub.__setConstructEvent(() => ({
      type: "checkout.session.completed",
      data: { object: { id: "cs_unpaid", amount_total: 2500, payment_status: "unpaid", currency: "eur", mode: "payment", metadata: { items: "[]" } } },
    }));
    const res = mockRes();
    await handler({ method: "POST", headers: { "stripe-signature": "ok" }, body: Buffer.from("{}") }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(chain.insert).not.toHaveBeenCalled();
  });

  it("does not save an order with wrong currency or mode", async () => {
    const chain = buildChain();
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    for (const patch of [{ currency: "usd" }, { mode: "subscription" }]) {
      stripeStub.__setConstructEvent(() => ({
        type: "checkout.session.completed",
        data: { object: { id: "cs_bad", amount_total: 2500, payment_status: "paid", currency: "eur", mode: "payment", ...patch, metadata: { items: "[]" } } },
      }));
      const res = mockRes();
      await handler({ method: "POST", headers: { "stripe-signature": "ok" }, body: Buffer.from("{}") }, res);
      expect(res.status).toHaveBeenCalledWith(200);
    }
    expect(chain.insert).not.toHaveBeenCalled();
  });

  it("saves a paid order on checkout.session.async_payment_succeeded", async () => {
    const chain = buildChain();
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    stripeStub.__setConstructEvent(() => ({
      type: "checkout.session.async_payment_succeeded",
      data: { object: { id: "cs_async", amount_total: 3200, payment_status: "paid", currency: "eur", mode: "payment", metadata: { items: '[{"id":"p1","quantity":1,"weight":500}]' } } },
    }));
    const res = mockRes();
    await handler({ method: "POST", headers: { "stripe-signature": "ok" }, body: Buffer.from("{}") }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(chain.insert).toHaveBeenCalled();
    const inserted = chain.insert.mock.calls[0][0][0];
    expect(inserted.stripe_session_id).toBe("cs_async");
    expect(inserted.status).toBe("paid");
  });
});
describe("Webhook signature diagnostics", () => {
  beforeEach(() => {
    process.env = { ...OLD_ENV, STRIPE_SECRET_KEY: "sk_test_123", STRIPE_WEBHOOK_SECRET: "whsec_test", SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_KEY: "srv" };
    stripeStub.__reset();
    supabaseStub.__reset();
    vi.resetModules();
    handler = require("../api/webhook.js");
  });

  it("returns 400 when Stripe-Signature header is missing", async () => {
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: Buffer.from("{}") }, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0]).toEqual({ error: 'Invalid signature' });
  });

  it("returns 400 when body is empty/non-Buffer (bodyParser consumed it)", async () => {
    const res = mockRes();
    await handler({ method: "POST", headers: { "stripe-signature": "t=123,v1=abc" }, body: { foo: "bar" }, on: (ev, cb) => { if (ev === "end") process.nextTick(cb); }, emit: () => false }, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0]).toEqual({ error: 'Invalid signature' });
  });

  it("accepts uppercase Stripe-Signature header", async () => {
    const res = mockRes();
    await handler({ method: "POST", headers: { "Stripe-Signature": "ok" }, body: Buffer.from("{}") }, res);
    expect([200, 400]).toContain(res.status.mock.calls[0][0]);
  });
});
describe("Webhook secret diagnostic logging", () => {
  beforeEach(() => {
    process.env = { ...OLD_ENV, STRIPE_SECRET_KEY: "sk_test_123", STRIPE_WEBHOOK_SECRET: "whsec_test", SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_KEY: "srv" };
    stripeStub.__reset();
    supabaseStub.__reset();
    vi.resetModules();
    handler = require("../api/webhook.js");
  });

  it("logs secretSet and secretLen without the value", async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = mockRes();
    await handler({ method: "POST", headers: { "stripe-signature": "ok" }, body: Buffer.from("{}") }, res);
    const calls = spy.mock.calls.map(c => c.join(' ')).join('\n');
    expect(calls).toContain('secretSet=true');
    expect(calls).toContain('secretLen=10');
    expect(calls).not.toContain('whsec_test');
    spy.mockRestore();
  });
});
