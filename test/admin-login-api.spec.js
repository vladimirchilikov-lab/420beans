import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
require("./__stubs/setup-module-load.cjs");
const setup = require("./__stubs/setup-module-load.cjs");

function mockRes() {
  return { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), end: vi.fn().mockReturnThis() };
}

let handler;
const OLD_ENV = process.env;

describe("Admin login API hardening", () => {
  beforeEach(() => {
    process.env = { ...OLD_ENV, ADMIN_PASSWORD: "pw" };
    setup.__rateLimit.__resetRateLimit();
    vi.resetModules();
    handler = require("../api/admin-login.js");
  });
  afterEach(() => {
    setup.__rateLimit.__resetRateLimit();
    process.env = OLD_ENV;
  });

  it("rejects non-POST", async () => {
    const res = mockRes();
    await handler({ method: "GET", headers: {}, body: {} }, res);
    expect(res.status).toHaveBeenCalledWith(405);
  });

  it("rate-limits repeated login attempts", async () => {
    setup.__rateLimit.__setRateLimit(() => ({ allowed: false, retryAfterSec: 42, remaining: 0 }));
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { password: "x" } }, res);
    expect(res.status).toHaveBeenCalledWith(429);
    expect(res.setHeader).toHaveBeenCalledWith("Retry-After", "42");
  });

  it("returns 503 when password login is not configured", async () => {
    delete process.env.ADMIN_PASSWORD;
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { password: "x" } }, res);
    expect(res.status).toHaveBeenCalledWith(503);
  });

  it("returns a token for a valid password", async () => {
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { password: "pw" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ token: "test-token" });
  });
});
