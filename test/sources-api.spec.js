import { describe, it, expect, beforeEach, vi } from "vitest";
require("./__stubs/setup-module-load.cjs");
const supabaseStub = require("./__stubs/supabase-js.js");
const adminAuthStub = require("./__stubs/admin-auth.js");

function mockRes() {
  return { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), end: vi.fn().mockReturnThis() };
}
function buildChain() {
  return {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), neq: vi.fn().mockReturnThis(),
    order: vi.fn().mockResolvedValue({ data: [], error: null }), limit: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    single: vi.fn().mockResolvedValue({ data: null, error: null }),
    insert: vi.fn().mockReturnThis(), update: vi.fn().mockReturnThis(), delete: vi.fn().mockReturnThis(),
  };
}

let handler;
const OLD_ENV = process.env;
const PID = "11111111-1111-4111-8111-111111111111";
const SID = "22222222-2222-4222-8222-222222222222";

function setSrv(chain, { role = 'owner', userId = 'u1' } = {}) {
  const adminUsersChain = buildChain();
  adminUsersChain.maybeSingle.mockResolvedValue({ data: { user_id: userId, role, active: true }, error: null });
  const srv = {
    from: vi.fn((table) => table === 'admin_users' ? adminUsersChain : chain),
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: userId } }, error: null })) },
  };
  supabaseStub.__setCreateClient(() => srv);
  adminAuthStub.__setVerifyToken(() => false);
  return srv;
}

describe("Sources API", () => {
  beforeEach(() => {
    process.env = { ...OLD_ENV, SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_KEY: "srv" };
    supabaseStub.__reset(); adminAuthStub.__reset(); vi.resetModules();
    handler = require("../api/sources.js");
  });

  it("rejects missing auth", async () => {
    setSrv(buildChain());
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: { post_id: PID } }, res);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it("lists sources for authorized admin", async () => {
    const chain = buildChain();
    chain.maybeSingle.mockResolvedValueOnce({ data: { id: PID }, error: null }); // post exists
    chain.order.mockResolvedValueOnce({ data: [{ id: SID, post_id: PID, source_url: "https://ex.com", source_title: "t", source_type: "article", created_at: "2026-01-01" }], error: null });
    setSrv(chain);
    const res = mockRes();
    await handler({ method: "GET", headers: { authorization: "Bearer jwt" }, query: { post_id: PID } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].sources).toHaveLength(1);
  });

  it("creates source for valid post", async () => {
    const chain = buildChain();
    chain.maybeSingle
      .mockResolvedValueOnce({ data: { id: PID }, error: null }) // post exists
      .mockResolvedValueOnce({ data: null, error: null }); // no dup
    chain.single.mockResolvedValueOnce({ data: { id: SID, post_id: PID, source_url: "https://ex.com", source_title: "T", source_type: "article", created_at: "2026-01-01" }, error: null });
    setSrv(chain);
    const res = mockRes();
    await handler({ method: "POST", headers: { authorization: "Bearer jwt" }, body: { post_id: PID, source_url: "https://ex.com", source_title: "T", source_type: "article" } }, res);
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it("prevents cross-article source update", async () => {
    const chain = buildChain();
    chain.maybeSingle.mockResolvedValueOnce({ data: { id: SID, post_id: "33333333-3333-4333-8333-333333333333", source_url: "https://ex.com", source_title: "", source_type: "article" }, error: null });
    setSrv(chain);
    const res = mockRes();
    await handler({ method: "PUT", headers: { authorization: "Bearer jwt" }, body: { id: SID, post_id: PID, source_title: "x" } }, res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it("blocks hmac-compat mutation without verified role", async () => {
    const chain = buildChain();
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain), auth: { getUser: vi.fn(async () => ({ data: { user: null }, error: null })) } }));
    adminAuthStub.__setVerifyToken(() => true);
    const res = mockRes();
    await handler({ method: "POST", headers: { authorization: "Bearer hmac" }, body: { post_id: PID, source_url: "https://ex.com" } }, res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it("deletes source only when it belongs to post", async () => {
    const chain = buildChain();
    chain.maybeSingle.mockResolvedValueOnce({ data: { id: SID, post_id: PID }, error: null });
    chain.eq.mockReturnThis();
    chain.eq.mockImplementation(() => chain);
    chain.delete.mockReturnValue({ eq: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) }) });
    setSrv(chain);
    const res = mockRes();
    await handler({ method: "DELETE", headers: { authorization: "Bearer jwt" }, query: { id: SID, post_id: PID } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("rejects malformed or empty bearer token", async () => {
    setSrv(buildChain());
    const res = mockRes();
    await handler({ method: "GET", headers: { authorization: "Bearer " }, query: { post_id: PID } }, res);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it("rejects invalid token when supabase auth fails and hmac invalid", async () => {
    const chain = buildChain();
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain), auth: { getUser: vi.fn(async () => ({ data: { user: null }, error: { message: "bad" } })) } }));
    adminAuthStub.__setVerifyToken(() => false);
    const res = mockRes();
    await handler({ method: "GET", headers: { authorization: "Bearer bad" }, query: { post_id: PID } }, res);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it("rejects authenticated non-admin user", async () => {
    const chain = buildChain();
    const adminUsersChain = buildChain();
    adminUsersChain.maybeSingle.mockResolvedValue({ data: null, error: null }); // not in admin_users/active
    supabaseStub.__setCreateClient(() => ({ from: vi.fn((t) => t === 'admin_users' ? adminUsersChain : chain), auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'u2' } }, error: null })) } }));
    adminAuthStub.__setVerifyToken(() => false);
    const res = mockRes();
    await handler({ method: "GET", headers: { authorization: "Bearer jwt" }, query: { post_id: PID } }, res);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it("returns 500 when admin config missing", async () => {
    delete process.env.SUPABASE_URL;
    const res = mockRes();
    await handler({ method: "GET", headers: { authorization: "Bearer jwt" }, query: { post_id: PID } }, res);
    expect(res.status).toHaveBeenCalledWith(500);
  });

  it("rejects non-admin on PUT and DELETE", async () => {
    const chain = buildChain();
    const adminUsersChain = buildChain();
    adminUsersChain.maybeSingle.mockResolvedValue({ data: null, error: null });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn((t) => t === 'admin_users' ? adminUsersChain : chain), auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'u2' } }, error: null })) } }));
    adminAuthStub.__setVerifyToken(() => false);
    const resPut = mockRes();
    await handler({ method: "PUT", headers: { authorization: "Bearer jwt" }, body: { id: SID, post_id: PID, source_title: "x" } }, resPut);
    expect(resPut.status).toHaveBeenCalledWith(401);
    const resDel = mockRes();
    await handler({ method: "DELETE", headers: { authorization: "Bearer jwt" }, query: { id: SID, post_id: PID } }, resDel);
    expect(resDel.status).toHaveBeenCalledWith(401);
  });

  it("rejects invalid token on mutation", async () => {
    const chain = buildChain();
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain), auth: { getUser: vi.fn(async () => ({ data: { user: null }, error: { message: "bad" } })) } }));
    adminAuthStub.__setVerifyToken(() => false);
    const res = mockRes();
    await handler({ method: "DELETE", headers: { authorization: "Bearer bad" }, query: { id: SID, post_id: PID } }, res);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it("rejects non-admin on POST mutation", async () => {
    const chain = buildChain();
    const adminUsersChain = buildChain();
    adminUsersChain.maybeSingle.mockResolvedValue({ data: null, error: null });
    supabaseStub.__setCreateClient(() => ({ from: vi.fn((t) => t === 'admin_users' ? adminUsersChain : chain), auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'u2' } }, error: null })) } }));
    adminAuthStub.__setVerifyToken(() => false);
    const res = mockRes();
    await handler({ method: "POST", headers: { authorization: "Bearer jwt" }, body: { post_id: PID, source_url: "https://example.com", source_title: "t" } }, res);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it("rejects expired/invalid supabase token on PUT mutation", async () => {
    const chain = buildChain();
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => chain), auth: { getUser: vi.fn(async () => ({ data: { user: null }, error: { message: "JWT expired" } })) } }));
    adminAuthStub.__setVerifyToken(() => false);
    const res = mockRes();
    await handler({ method: "PUT", headers: { authorization: "Bearer expired" }, body: { id: SID, post_id: PID, source_title: "x" } }, res);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it("returns 500 on mutation when admin config missing", async () => {
    delete process.env.SUPABASE_URL;
    const res = mockRes();
    await handler({ method: "POST", headers: { authorization: "Bearer jwt" }, body: { post_id: PID, source_url: "https://example.com" } }, res);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});