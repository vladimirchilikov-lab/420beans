import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
require("./__stubs/setup-module-load.cjs");
const supabaseStub = require("./__stubs/supabase-js.js");
const rlStub = require("./__stubs/setup-module-load.cjs").__rateLimit;

function mockRes() {
  return { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), end: vi.fn().mockReturnThis() };
}
function buildChain() {
  return { select: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data: [{ id: 1 }], error: null }) };
}

let handler;
const OLD_ENV = process.env;

describe("Keepalive API regression", () => {
  beforeEach(() => {
    process.env = { ...OLD_ENV, SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_KEY: "srv" };
    delete process.env.KEEPALIVE_SECRET;
    supabaseStub.__reset();
    if (rlStub && rlStub.__resetRateLimit) rlStub.__resetRateLimit();
    vi.resetModules();
    handler = require("../api/keepalive.js");
  });
  afterEach(() => { process.env = OLD_ENV; });

  it("allows GET when secret not configured (backward compat)", async () => {
    const chain = buildChain();
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].ok).toBe(true);
  });

  it("allows HEAD", async () => {
    const chain = buildChain();
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "HEAD", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("rejects unsupported methods", async () => {
    const res = mockRes();
    await handler({ method: "POST", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(405);
  });

  it("requires KEEPALIVE_SECRET when configured", async () => {
    process.env.KEEPALIVE_SECRET = "s3cret";
    vi.resetModules();
    handler = require("../api/keepalive.js");
    const res = mockRes();
    await handler({ method: "GET", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it("accepts correct KEEPALIVE_SECRET", async () => {
    process.env.KEEPALIVE_SECRET = "s3cret";
    vi.resetModules();
    handler = require("../api/keepalive.js");
    const chain = buildChain();
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: { "x-keepalive-token": "s3cret" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("does not leak internal DB error details", async () => {
    const chain = buildChain();
    chain.limit.mockResolvedValue({ data: null, error: { message: "secret db" } });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain) }));
    const res = mockRes();
    await handler({ method: "GET", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(JSON.stringify(res.json.mock.calls[0][0])).not.toContain("secret db");
  });

  it("enforces rate limit", async () => {
    if (rlStub && rlStub.__setRateLimit) rlStub.__setRateLimit(() => ({ allowed: false, retryAfterSec: 5 }));
    const res = mockRes();
    await handler({ method: "GET", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(429);
  });
});