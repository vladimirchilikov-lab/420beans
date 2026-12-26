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

// Configure a verified Supabase Auth admin (stub only; no real client/network).
function setRoleClient(chain, { role = "owner", userId = "u1", active = true } = {}) {
  adminAuthStub.__setVerifyToken(() => false);
  const adminChain = buildChain();
  adminChain.maybeSingle.mockResolvedValue({
    data: active ? { user_id: userId, role, active: true } : null,
    error: null,
  });
  const srv = {
    from: vi.fn((table) => (table === "admin_users" ? adminChain : chain)),
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: userId } }, error: null })) },
  };
  supabaseStub.__setCreateClient(() => srv);
  return srv;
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
    const chain = buildChain();
    // schemaStatus: ext query returns no error, content query returns no error
    chain.limit.mockResolvedValue({ data: [{ id: 1 }], error: null });
    chain.update.mockReturnThis();
    chain.eq.mockResolvedValue({ error: null });
    // Make select().limit() return ok for schemaStatus, and update().eq() return ok
    chain.select.mockReturnThis();
    setRoleClient(chain, { role: "editor" });
    const res = mockRes();
    await handler({ method: "POST", headers: { authorization: "Bearer jwt" }, body: { action: "products.delete", id: PID } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(chain.update).toHaveBeenCalledWith({ active: false });
  });

  it("rejects invalid product id on delete", async () => {
    const chain = buildChain();
    setRoleClient(chain, { role: "owner" });
    const res = mockRes();
    await handler({ method: "POST", headers: { authorization: "Bearer jwt" }, body: { action: "products.delete", id: "bad-id" } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("rejects invalid order status", async () => {
    const chain = buildChain();
    setRoleClient(chain, { role: "owner" });
    const res = mockRes();
    await handler({ method: "POST", headers: { authorization: "Bearer jwt" }, body: { action: "orders.setStatus", id: PID, status: "bogus" } }, res);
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
    const chain = buildChain();
    setRoleClient(chain, { role: "owner" });
    const res = mockRes();
    await handler({
      method: "POST",
      headers: { authorization: "Bearer jwt" },
      body: { action: "image.upload", contentType: "image/png", data: Buffer.from("not a png").toString("base64") },
    }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });


  it("products.list uses explicit allowlist and does not expose sensitive fields (A1.7)", async () => {
    const chain = buildChain();
    // schemaStatus() does two limit() calls (products ext + site_content key)
    chain.limit
      .mockResolvedValueOnce({ data: [{ id: 1 }], error: null })
      .mockResolvedValueOnce({ data: [{ key: 'texts' }], error: null });
    // listProducts() awaits order() result in this code path
    chain.order.mockResolvedValueOnce({ data: [{ id: 'p1', name: 'N', password_hash: 'SECRET', token: 'x', price: 100 }], error: null });
    setRoleClient(chain, { role: "owner" });
    const res = mockRes();
    await handler({ method: "POST", headers: { authorization: "Bearer jwt" }, body: { action: "products.list" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    const selects = chain.select.mock.calls.map(c => c[0]);
    expect(selects.some(v => v === '*')).toBe(false);
    expect(selects.some(v => typeof v === 'string' && v.includes('id') && v.includes('name') && v.includes('active'))).toBe(true);
    const payload = res.json.mock.calls[0][0];
    expect(payload.products[0].password_hash).toBeUndefined();
    expect(payload.products[0].token).toBeUndefined();
    expect(payload.products[0].name).toBe('N');
  });

  it("orders.list uses explicit allowlist and does not expose sensitive fields (A1.7)", async () => {
    const chain = buildChain();
    chain.limit.mockResolvedValueOnce({ data: [{ id: 'o1', status: 'paid', total: 1000, customer_email: 'a@b.c', password_hash: 'SECRET', refresh_token: 'rt' }], error: null });
    setRoleClient(chain, { role: "editor" });
    const res = mockRes();
    await handler({ method: "POST", headers: { authorization: "Bearer jwt" }, body: { action: "orders.list" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    const selects = chain.select.mock.calls.map(c => c[0]);
    expect(selects.some(v => v === '*')).toBe(false);
    expect(selects.some(v => typeof v === 'string' && v.includes('customer_email') && v.includes('stripe_session_id'))).toBe(true);
    const payload = res.json.mock.calls[0][0];
    expect(payload.orders[0].password_hash).toBeUndefined();
    expect(payload.orders[0].refresh_token).toBeUndefined();
    expect(payload.orders[0].customer_email).toBe('a@b.c');
  });

  it("HMAC compat can read products.list but cannot perform restricted orders.list (A1.8)", async () => {
    adminAuthStub.__setVerifyToken(() => true);
    const chain = buildChain();
    chain.limit
      .mockResolvedValueOnce({ data: [{ id: 1 }], error: null })
      .mockResolvedValueOnce({ data: [{ key: 'texts' }], error: null });
    chain.order.mockResolvedValueOnce({ data: [], error: null });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain), auth: { getUser: vi.fn(async () => ({ data: { user: null }, error: { message: 'bad' } })) } }));

    const resRead = mockRes();
    await handler({ method: "POST", headers: { authorization: "Bearer hmac" }, body: { action: "products.list" } }, resRead);
    expect(resRead.status).toHaveBeenCalledWith(200);

    vi.resetModules();
    handler = require("../api/admin.js");
    adminAuthStub.__setVerifyToken(() => true);
    const chain2 = buildChain();
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain2), auth: { getUser: vi.fn(async () => ({ data: { user: null }, error: { message: 'bad' } })) } }));
    const resWrite = mockRes();
    await handler({ method: "POST", headers: { authorization: "Bearer hmac" }, body: { action: "orders.list" } }, resWrite);
    expect(resWrite.status).toHaveBeenCalledWith(403);
  });
});