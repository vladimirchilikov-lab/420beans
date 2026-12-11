import { describe, it, expect, beforeEach, vi } from "vitest";
require("./__stubs/setup-module-load.cjs");
const supabaseStub = require("./__stubs/supabase-js.js");

function mockRes() { return { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), end: vi.fn().mockReturnThis() }; }
function buildChain() { return { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }) }; }

let handler;
const OLD_ENV = process.env;

describe("Order status API", () => {
  beforeEach(() => {
    process.env = { ...OLD_ENV, SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_KEY: "srv" };
    supabaseStub.__reset();
    vi.resetModules();
    handler = require("../api/order-status.js");
  });

  it("rejects invalid session id", async () => {
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "123" } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("returns pending unconfirmed when not found", async () => {
    const chain = buildChain();
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "cs_test_abc123" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toEqual({ status: "pending", confirmed: false });
  });

  it("returns confirmed paid when webhook-persisted order is paid", async () => {
    const chain = buildChain();
    chain.maybeSingle.mockResolvedValue({ data: { status: "paid", stripe_session_id: "cs_test_abc123" }, error: null });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "cs_test_abc123" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toEqual({ status: "paid", confirmed: true });
  });

  it("does not leak PII fields", async () => {
    const chain = buildChain();
    chain.maybeSingle.mockResolvedValue({ data: { status: "paid", stripe_session_id: "cs_test_abc123", customer_email: "a@b.com", total: 1000 }, error: null });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "cs_test_abc123" } }, res);
    const body = res.json.mock.calls[0][0];
    expect(body.customer_email).toBeUndefined();
    expect(body.total).toBeUndefined();
  });

  it("returns pending unconfirmed on DB error (no false success)", async () => {
    const chain = buildChain();
    chain.maybeSingle.mockResolvedValue({ data: null, error: { message: "db fail" } });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "cs_test_abc123" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toEqual({ status: "pending", confirmed: false });
  });

  it("returns pending unconfirmed when env missing", async () => {
    process.env = { ...OLD_ENV };
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_KEY;
    vi.resetModules();
    handler = require("../api/order-status.js");
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "cs_test_abc123" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toEqual({ status: "pending", confirmed: false });
  });

  it("rejects unsupported methods and malformed ids", async () => {
    const res1 = mockRes();
    await handler({ method: "POST", headers: {}, query: { session_id: "cs_test_abc123" } }, res1);
    expect(res1.status).toHaveBeenCalledWith(405);
    const res2 = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "" } }, res2);
    expect(res2.status).toHaveBeenCalledWith(400);
  });

  it("maps unknown status to pending unconfirmed", async () => {
    const chain = buildChain();
    chain.maybeSingle.mockResolvedValue({ data: { status: "weird", stripe_session_id: "cs_test_abc123" }, error: null });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { session_id: "cs_test_abc123" } }, res);
    expect(res.json.mock.calls[0][0]).toEqual({ status: "pending", confirmed: false });
  });
});