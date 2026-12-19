import { describe, it, expect, beforeEach, vi } from "vitest";
require("./__stubs/setup-module-load.cjs");
const supabaseStub = require("./__stubs/supabase-js.js");
const adminAuthStub = require("./__stubs/admin-auth.js");

function mockRes() {
  return { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), end: vi.fn().mockReturnThis() };
}
function buildChain() {
  return {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
    contains: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data: [], error: null }),
    update: vi.fn().mockReturnThis(), insert: vi.fn().mockReturnThis(), delete: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    single: vi.fn().mockResolvedValue({ data: { id: 'p1' }, error: null }),
  };
}

let handler;
const OLD_ENV = process.env;
const PID = "11111111-1111-1111-1111-111111111111";

describe("Admin API hardening", () => {
  beforeEach(() => {
    process.env = { ...OLD_ENV, SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_KEY: "srv", ADMIN_PASSWORD: "pw" };
    supabaseStub.__reset();
    adminAuthStub.__reset();
    vi.resetModules();
    handler = require("../api/admin.js");
  });

  it("rejects non-POST", async () => {
    const res = mockRes();
    await handler({ method: "GET", headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(405);
  });

  it("rejects unauthorized", async () => {
    adminAuthStub.__setVerifyToken(() => false);
    const chain = buildChain();
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain), auth: { getUser: vi.fn(async () => ({ data: { user: null }, error: { message: "bad" } })) } }));
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { action: "products.list" } }, res);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it("soft-deletes product instead of hard delete when extended schema available", async () => {
    adminAuthStub.__setVerifyToken(() => true);
    const chain = buildChain();
    // schemaStatus: ext query returns no error, content query returns no error
    chain.limit.mockResolvedValue({ data: [{ id: 1 }], error: null });
    chain.update.mockReturnThis();
    chain.eq.mockResolvedValue({ error: null });
    // Make select().limit() return ok for schemaStatus, and update().eq() return ok
    chain.select.mockReturnThis();
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain), auth: { getUser: vi.fn() } }));
    const res = mockRes();
    await handler({ method: "POST", headers: { authorization: "Bearer tok" }, body: { action: "products.delete", id: PID } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(chain.update).toHaveBeenCalledWith({ active: false });
  });

  it("rejects invalid product id on delete", async () => {
    adminAuthStub.__setVerifyToken(() => true);
    const chain = buildChain();
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain), auth: { getUser: vi.fn() } }));
    const res = mockRes();
    await handler({ method: "POST", headers: { authorization: "Bearer tok" }, body: { action: "products.delete", id: "bad-id" } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("rejects invalid order status", async () => {
    adminAuthStub.__setVerifyToken(() => true);
    const chain = buildChain();
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain), auth: { getUser: vi.fn() } }));
    const res = mockRes();
    await handler({ method: "POST", headers: { authorization: "Bearer tok" }, body: { action: "orders.setStatus", id: PID, status: "bogus" } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("allows Supabase Auth admins even when ADMIN_PASSWORD is not set", async () => {
    delete process.env.ADMIN_PASSWORD;
    adminAuthStub.__setVerifyToken(() => false);
    const schemaChain = buildChain();
    schemaChain.limit.mockResolvedValue({ data: [{ id: 1 }], error: null });
    const adminChain = buildChain();
    adminChain.maybeSingle.mockResolvedValue({ data: { user_id: "u1", role: "owner", active: true }, error: null });
    supabaseStub.__setCreateClient(() => ({
      from: vi.fn((table) => table === "admin_users" ? adminChain : schemaChain),
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: "u1" } }, error: null })) },
    }));
    const res = mockRes();
    await handler({ method: "POST", headers: { authorization: "Bearer jwt" }, body: { action: "init" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("rejects image upload whose bytes do not match the declared type", async () => {
    adminAuthStub.__setVerifyToken(() => true);
    const chain = buildChain();
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain), auth: { getUser: vi.fn() } }));
    const res = mockRes();
    await handler({
      method: "POST",
      headers: { authorization: "Bearer tok" },
      body: { action: "image.upload", contentType: "image/png", data: Buffer.from("not a png").toString("base64") },
    }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });
});