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

const OTHER_PID = "33333333-3333-4333-8333-333333333333";
const BASE_SOURCE = {
  id: SID,
  post_id: PID,
  source_url: "https://old.example/source",
  source_title: "Old title",
  source_type: "article",
  created_at: "2026-01-01T00:00:00.000Z",
};

function setRoleBackend({
  role = "owner",
  userId = "u1",
  active = true,
  post,
  postError = null,
  hmac = false,
  verified = true,
} = {}) {
  const adminUsers = buildChain();
  adminUsers.maybeSingle.mockResolvedValue({
    data: active ? { user_id: userId, role, active: true } : null,
    error: null,
  });
  const posts = buildChain();
  posts.maybeSingle.mockResolvedValue({
    data: post !== undefined ? post : { id: PID, created_by: userId, status: "draft", deleted_at: null },
    error: postError,
  });
  const postSources = buildChain();
  postSources.__awaitResult = { error: null };
  postSources.then = (resolve, reject) => Promise.resolve(postSources.__awaitResult).then(resolve, reject);
  const tables = { admin_users: adminUsers, posts, post_sources: postSources };
  const srv = {
    from: vi.fn((table) => tables[table] || buildChain()),
    auth: {
      getUser: vi.fn(async () => {
        if (hmac || !verified) return { data: { user: null }, error: { message: "bad jwt" } };
        return { data: { user: { id: userId } }, error: null };
      }),
    },
  };
  supabaseStub.__setCreateClient(() => srv);
  adminAuthStub.__setVerifyToken(() => hmac);
  return { srv, tables, postSources, posts };
}

function sourceMutationRequest(method) {
  if (method === "POST") {
    return { method, body: { post_id: PID, source_url: "https://example.com/source", source_title: "Title", source_type: "article" } };
  }
  if (method === "PUT") {
    return { method, body: { id: SID, post_id: PID, source_title: "Updated" } };
  }
  return { method, query: { id: SID, post_id: PID }, body: {} };
}

function expectNoSourceWrites(chain) {
  expect(chain.insert).not.toHaveBeenCalled();
  expect(chain.update).not.toHaveBeenCalled();
  expect(chain.delete).not.toHaveBeenCalled();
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
    chain.maybeSingle
      .mockResolvedValueOnce({ data: { id: SID, post_id: PID }, error: null })
      .mockResolvedValueOnce({ data: { id: PID, created_by: "u1", status: "draft", deleted_at: null }, error: null });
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

  function primeMutation(method, postSources) {
    if (method === "POST") {
      postSources.single.mockResolvedValue({
        data: { id: SID, post_id: PID, source_url: "https://example.com/source", source_title: "Title", source_type: "article", created_at: "2026-01-01" },
        error: null,
      });
    } else if (method === "PUT") {
      postSources.maybeSingle.mockResolvedValueOnce({ data: BASE_SOURCE, error: null });
      postSources.single.mockResolvedValue({ data: { ...BASE_SOURCE, source_title: "Updated" }, error: null });
    } else {
      postSources.maybeSingle.mockResolvedValueOnce({ data: BASE_SOURCE, error: null });
    }
  }

  for (const role of ["owner", "editor"]) {
    for (const method of ["POST", "PUT", "DELETE"]) {
      it(`${role} can ${method} sources on any post`, async () => {
        const { postSources, posts } = setRoleBackend({
          role,
          userId: `${role}-1`,
          post: { id: PID, created_by: "someone-else", status: "published", deleted_at: null },
        });
        primeMutation(method, postSources);
        const res = mockRes();
        await handler({
          headers: { authorization: "Bearer jwt" },
          ...sourceMutationRequest(method),
        }, res);
        expect(res.status).toHaveBeenCalledWith(method === "POST" ? 201 : 200);
        expect(posts.maybeSingle).toHaveBeenCalledTimes(1);
        if (method === "POST") {
          expect(postSources.insert).toHaveBeenCalledWith({
            post_id: PID,
            source_url: "https://example.com/source",
            source_title: "Title",
            source_type: "article",
          });
        } else if (method === "PUT") {
          expect(postSources.update).toHaveBeenCalledWith({ source_title: "Updated" });
        } else {
          expect(postSources.delete).toHaveBeenCalledTimes(1);
        }
      });
    }
  }

  for (const method of ["POST", "PUT", "DELETE"]) {
    it(`author can ${method} sources on own draft`, async () => {
      const { postSources } = setRoleBackend({
        role: "author",
        userId: "author-1",
        post: { id: PID, created_by: "author-1", status: "draft", deleted_at: null },
      });
      primeMutation(method, postSources);
      const res = mockRes();
      await handler({
        headers: { authorization: "Bearer jwt" },
        ...sourceMutationRequest(method),
      }, res);
      expect(res.status).toHaveBeenCalledWith(method === "POST" ? 201 : 200);
      if (method === "POST") {
        expect(postSources.insert).toHaveBeenCalledWith({
          post_id: PID,
          source_url: "https://example.com/source",
          source_title: "Title",
          source_type: "article",
        });
      } else if (method === "PUT") {
        expect(postSources.update).toHaveBeenCalledWith({ source_title: "Updated" });
      } else {
        expect(postSources.delete).toHaveBeenCalledTimes(1);
      }
    });
  }

  it("author cannot add sources to another author's draft", async () => {
    const { postSources } = setRoleBackend({
      role: "author",
      userId: "author-1",
      post: { id: PID, created_by: "author-2", status: "draft", deleted_at: null },
    });
    const res = mockRes();
    await handler({
      headers: { authorization: "Bearer jwt" },
      ...sourceMutationRequest("POST"),
    }, res);
    expect(res.status).toHaveBeenCalledWith(403);
    expectNoSourceWrites(postSources);
  });

  it("author cannot edit another author's source", async () => {
    const { postSources } = setRoleBackend({
      role: "author",
      userId: "author-1",
      post: { id: PID, created_by: "author-2", status: "draft", deleted_at: null },
    });
    postSources.maybeSingle.mockResolvedValueOnce({ data: BASE_SOURCE, error: null });
    const res = mockRes();
    await handler({
      headers: { authorization: "Bearer jwt" },
      ...sourceMutationRequest("PUT"),
    }, res);
    expect(res.status).toHaveBeenCalledWith(403);
    expectNoSourceWrites(postSources);
  });

  it("author cannot delete another author's source", async () => {
    const { postSources } = setRoleBackend({
      role: "author",
      userId: "author-1",
      post: { id: PID, created_by: "author-2", status: "draft", deleted_at: null },
    });
    postSources.maybeSingle.mockResolvedValueOnce({ data: BASE_SOURCE, error: null });
    const res = mockRes();
    await handler({
      headers: { authorization: "Bearer jwt" },
      ...sourceMutationRequest("DELETE"),
    }, res);
    expect(res.status).toHaveBeenCalledWith(403);
    expectNoSourceWrites(postSources);
  });

  for (const [label, postPatch] of [
    ["published", { status: "published", deleted_at: null }],
    ["soft-deleted", { status: "draft", deleted_at: "2026-02-01T00:00:00.000Z" }],
  ]) {
    for (const method of ["POST", "PUT", "DELETE"]) {
      it(`author cannot ${method} sources on own ${label} post`, async () => {
        const { postSources } = setRoleBackend({
          role: "author",
          userId: "author-1",
          post: { id: PID, created_by: "author-1", ...postPatch },
        });
        if (method !== "POST") postSources.maybeSingle.mockResolvedValueOnce({ data: BASE_SOURCE, error: null });
        const res = mockRes();
        await handler({
          headers: { authorization: "Bearer jwt" },
          ...sourceMutationRequest(method),
        }, res);
        expect(res.status).toHaveBeenCalledWith(403);
        expectNoSourceWrites(postSources);
      });
    }
  }

  for (const method of ["POST", "PUT", "DELETE"]) {
    it(`rejects ${method} when target post is missing without writing`, async () => {
      const { postSources } = setRoleBackend({
        role: "author",
        userId: "author-1",
        post: null,
      });
      if (method !== "POST") postSources.maybeSingle.mockResolvedValueOnce({ data: BASE_SOURCE, error: null });
      const res = mockRes();
      await handler({
        headers: { authorization: "Bearer jwt" },
        ...sourceMutationRequest(method),
      }, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expectNoSourceWrites(postSources);
    });
  }

  for (const role of ["reviewer", "viewer"]) {
    for (const method of ["POST", "PUT", "DELETE"]) {
      it(`${role} receives 403 for ${method} source mutation without writes`, async () => {
        const { postSources, posts } = setRoleBackend({
          role,
          userId: `${role}-1`,
          post: { id: PID, created_by: `${role}-1`, status: "draft", deleted_at: null },
        });
        const res = mockRes();
        await handler({
          headers: { authorization: "Bearer jwt" },
          ...sourceMutationRequest(method),
        }, res);
        expect(res.status).toHaveBeenCalledWith(403);
        expectNoSourceWrites(postSources);
        expect(posts.maybeSingle).not.toHaveBeenCalled();
      });
    }
  }

  for (const method of ["POST", "PUT", "DELETE"]) {
    it(`blocks hmac-compat ${method} source mutation without writes`, async () => {
      const { postSources, posts } = setRoleBackend({
        hmac: true,
        post: { id: PID, created_by: "u1", status: "draft", deleted_at: null },
      });
      const res = mockRes();
      await handler({
        headers: { authorization: "Bearer hmac" },
        ...sourceMutationRequest(method),
      }, res);
      expect(res.status).toHaveBeenCalledWith(403);
      expectNoSourceWrites(postSources);
      expect(posts.maybeSingle).not.toHaveBeenCalled();
    });
  }

  it("ignores client-supplied actor_id and role spoofing on source creation", async () => {
    const { postSources } = setRoleBackend({
      role: "author",
      userId: "author-1",
      post: { id: PID, created_by: "author-2", status: "draft", deleted_at: null },
    });
    const res = mockRes();
    await handler({
      method: "POST",
      headers: { authorization: "Bearer jwt" },
      body: {
        post_id: PID,
        source_url: "https://example.com/source",
        source_title: "Spoof attempt",
        role: "owner",
        actor_role: "owner",
        actor_id: "author-2",
        created_by: "author-2",
        user_id: "author-2",
      },
    }, res);
    expect(res.status).toHaveBeenCalledWith(403);
    expectNoSourceWrites(postSources);
  });

  it("ignores client-supplied role spoofing by a viewer", async () => {
    const { postSources } = setRoleBackend({
      role: "viewer",
      userId: "viewer-1",
      post: { id: PID, created_by: "viewer-1", status: "draft", deleted_at: null },
    });
    const res = mockRes();
    await handler({
      method: "PUT",
      headers: { authorization: "Bearer jwt" },
      body: {
        id: SID,
        post_id: PID,
        source_title: "Spoof attempt",
        role: "owner",
        actor_role: "owner",
        actor_id: "viewer-1",
      },
    }, res);
    expect(res.status).toHaveBeenCalledWith(403);
    expectNoSourceWrites(postSources);
  });

  it("PUT cannot move a source to another post", async () => {
    const { postSources, posts } = setRoleBackend({
      role: "author",
      userId: "author-1",
      post: { id: OTHER_PID, created_by: "author-1", status: "draft", deleted_at: null },
    });
    postSources.maybeSingle.mockResolvedValueOnce({ data: BASE_SOURCE, error: null });
    const res = mockRes();
    await handler({
      method: "PUT",
      headers: { authorization: "Bearer jwt" },
      body: { id: SID, post_id: OTHER_PID, source_title: "Moved" },
    }, res);
    expect(res.status).toHaveBeenCalledWith(403);
    expectNoSourceWrites(postSources);
    expect(posts.maybeSingle).not.toHaveBeenCalled();
  });

  it("PUT updates only allowed fields and cannot change source ownership or post", async () => {
    const { postSources } = setRoleBackend({
      role: "author",
      userId: "author-1",
      post: { id: PID, created_by: "author-1", status: "draft", deleted_at: null },
    });
    postSources.maybeSingle.mockResolvedValueOnce({ data: BASE_SOURCE, error: null });
    postSources.single.mockResolvedValue({ data: { ...BASE_SOURCE, source_title: "Changed" }, error: null });
    const res = mockRes();
    await handler({
      method: "PUT",
      headers: { authorization: "Bearer jwt" },
      body: {
        id: SID,
        post_id: PID,
        source_title: "Changed",
        post_id_new: OTHER_PID,
        created_by: "author-2",
        actor_id: "author-2",
        user_id: "author-2",
      },
    }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(postSources.update).toHaveBeenCalledWith({
      source_title: "Changed",
    });
  });

  it("POST inserts only sanitized allowed source fields", async () => {
    const { postSources } = setRoleBackend({
      role: "author",
      userId: "author-1",
      post: { id: PID, created_by: "author-1", status: "draft", deleted_at: null },
    });
    postSources.single.mockResolvedValue({
      data: { id: SID, post_id: PID, source_url: "https://example.com/source", source_title: "Title", source_type: "video", created_at: "2026-01-01" },
      error: null,
    });
    const res = mockRes();
    await handler({
      method: "POST",
      headers: { authorization: "Bearer jwt" },
      body: {
        post_id: PID,
        source_url: "https://example.com/source",
        source_title: "Title",
        source_type: "video",
        created_by: "author-2",
        actor_id: "author-2",
        user_id: "author-2",
      },
    }, res);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(postSources.insert).toHaveBeenCalledWith({
      post_id: PID,
      source_url: "https://example.com/source",
      source_title: "Title",
      source_type: "video",
    });
  });

  it("rejects malformed ids before writes", async () => {
    const { postSources } = setRoleBackend({
      role: "author",
      userId: "author-1",
      post: { id: PID, created_by: "author-1", status: "draft", deleted_at: null },
    });
    const resPost = mockRes();
    await handler({
      method: "POST",
      headers: { authorization: "Bearer jwt" },
      body: { post_id: "not-a-uuid", source_url: "https://example.com/source" },
    }, resPost);
    expect(resPost.status).toHaveBeenCalledWith(400);
    const resPut = mockRes();
    await handler({
      method: "PUT",
      headers: { authorization: "Bearer jwt" },
      body: { id: "not-a-uuid", post_id: PID, source_title: "x" },
    }, resPut);
    expect(resPut.status).toHaveBeenCalledWith(400);
    const resDelete = mockRes();
    await handler({
      method: "DELETE",
      headers: { authorization: "Bearer jwt" },
      query: { id: SID, post_id: "not-a-uuid" },
    }, resDelete);
    expect(resDelete.status).toHaveBeenCalledWith(400);
    expectNoSourceWrites(postSources);
  });

  it("returns 404 for missing source without writing", async () => {
    const { postSources } = setRoleBackend({
      role: "author",
      userId: "author-1",
      post: { id: PID, created_by: "author-1", status: "draft", deleted_at: null },
    });
    const resPut = mockRes();
    await handler({
      method: "PUT",
      headers: { authorization: "Bearer jwt" },
      body: { id: SID, post_id: PID, source_title: "x" },
    }, resPut);
    expect(resPut.status).toHaveBeenCalledWith(404);
    const resDelete = mockRes();
    await handler({
      method: "DELETE",
      headers: { authorization: "Bearer jwt" },
      query: { id: SID, post_id: PID },
    }, resDelete);
    expect(resDelete.status).toHaveBeenCalledWith(404);
    expectNoSourceWrites(postSources);
  });
});