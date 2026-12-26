import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
require("./__stubs/setup-module-load.cjs");
const supabaseStub = require("./__stubs/supabase-js.js");

function mockRes() {
  return { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), end: vi.fn().mockReturnThis() };
}

let handler;
const OLD_ENV = process.env;

describe("Content API", () => {
  beforeEach(() => {
    process.env = { ...OLD_ENV, SUPABASE_URL: "https://x.supabase.co", SUPABASE_ANON_KEY: "anon-public", SUPABASE_SERVICE_KEY: "srv-secret" };
    supabaseStub.__reset();
    vi.resetModules();
    handler = require("../api/content.js");
  });
  afterEach(() => { process.env = OLD_ENV; });

  it("rejects unsupported methods with 405", async () => {
    const res = mockRes();
    await handler({ method: "POST", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(405);
  });

  it("returns texts and settings on GET (anon key only)", async () => {
    const chain = {
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({
        data: [{ key: "texts", value: { bg: { a: "b" } } }, { key: "settings", value: { freeShippingThreshold: 40 } }],
        error: null,
      }),
    };
    let seenKey = null;
    supabaseStub.__setCreateClient((_url, key) => { seenKey = key; return { from: vi.fn(() => chain) }; });
    const res = mockRes();
    await handler({ method: "GET", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      texts: { bg: { a: "b" } },
      settings: { freeShippingThreshold: 40 },
    });
    expect(seenKey).toBe("anon-public");
  });

  it("returns empty objects when Supabase is not configured", async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
    const res = mockRes();
    await handler({ method: "GET", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ texts: {}, settings: {} });
  });
});
