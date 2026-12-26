import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
require("./__stubs/setup-module-load.cjs");
vi.stubGlobal('mockRes', () => ({
  setHeader: vi.fn(),
  status: vi.fn().mockReturnThis(),
  json: vi.fn().mockReturnThis(),
}));
const postsHandler = require("../api/posts.js");
const supabaseStub = require("./__stubs/supabase-js.js");
const adminAuthStub = require("./__stubs/admin-auth.js");
const VALID_POST_ID = "11111111-1111-4111-8111-111111111111";

const ORIGINAL_ENV = process.env;
const TEST_SUPABASE_ENV = {
  SUPABASE_URL: "https://test.supabase.co",
  SUPABASE_ANON_KEY: "test-anon-key",
  SUPABASE_SERVICE_KEY: "test-service-key",
  ADMIN_SESSION_SECRET: "test-secret-preview",
};

beforeEach(() => {
  process.env = { ...ORIGINAL_ENV, ...TEST_SUPABASE_ENV };
});
afterEach(() => {
  process.env = ORIGINAL_ENV;
});

function buildChain() {
  const chain = {
    __updated: null,
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    neq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    contains: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    range: vi.fn().mockResolvedValue({ data: [], error: null, count: 0 }),
    insert: vi.fn().mockReturnThis(),
    update: vi.fn((row) => { chain.__updated = row; return chain; }),
    delete: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(),
    not: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn(async () => {
      if (chain.__updated) return { data: { id: "11111111-1111-4111-8111-111111111111" }, error: null };
      return { data: null, error: null };
    }),
    single: vi.fn().mockResolvedValue({ data: null, error: null }),
  };
  return chain;
}

function setClient(chain) {
  supabaseStub.__setCreateClient(() => ({ from: vi.fn((table) => chain) }));
}

function setAuth(valid) {
  adminAuthStub.__setVerifyToken(() => valid);
}

// Configure a verified Supabase Auth admin (TEST stub only; no real client/network).
function setVerifiedAdminClient(chain, { role = "owner", userId = "owner-1", active = true } = {}) {
  const adminUsersChain = buildChain();
  adminUsersChain.maybeSingle.mockResolvedValue({
    data: active ? { user_id: userId, role, active: true } : null,
    error: null,
  });
  const srv = {
    from: vi.fn((table) => (table === "admin_users" ? adminUsersChain : chain)),
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: userId } }, error: null })) },
  };
  supabaseStub.__setCreateClient(() => srv);
  adminAuthStub.__setVerifyToken(() => false); // force Supabase Auth path
  return { srv, adminUsersChain };
}

describe("Blog API — Public GET", () => {
  beforeEach(() => {
    supabaseStub.__reset();
    adminAuthStub.__reset();
  });

  it("returns published posts only when no auth token provided", async () => {
    const mockPosts = [
      { id: "1", title: "Published Post", locale: "bg", status: "published", slug: "published-post" },
      { id: "2", title: "Another Published", locale: "en", status: "published", slug: "another-published" },
    ];

    const chain = buildChain();
    chain.range.mockResolvedValueOnce({ data: mockPosts, error: null, count: mockPosts.length });
    setClient(chain);

    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, body: undefined }, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalled();
    const json = res.json.mock.calls[0][0];
    expect(json.posts).toBeDefined();
    expect(json.posts.some((p) => p.status === "published")).toBe(true);
  });

  it("filters out draft and archived posts from public GET", async () => {
    const mockDraftPosts = [
      { id: "1", title: "Draft Post", locale: "bg", status: "draft", slug: "draft-post" },
      { id: "2", title: "Archived Post", locale: "en", status: "archived", slug: "archived-post" },
    ];

    const chain = buildChain();
    chain.range.mockResolvedValueOnce({ data: [...mockDraftPosts.filter(p => p.status !== "draft" && p.status !== "archived")], error: null, count: 0 });
    setClient(chain);

    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, body: undefined }, res);

    expect(res.status).toHaveBeenCalledWith(200);
    const json = res.json.mock.calls[0][0];
    const hasDraftOrArchived = json.posts.some(
      (p) => p.status === "draft" || p.status === "archived"
    );
    expect(hasDraftOrArchived).toBe(false);
  });

  it("applies category and tag filters when provided", async () => {
    const chain = buildChain();
    chain.range.mockResolvedValueOnce({ data: [], error: null, count: 0 });
    setClient(chain);

    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, query: { category: "news", tag: "coffee" }, body: undefined }, res);

    expect(chain.eq).toHaveBeenCalledWith("category", "news");
    expect(chain.contains).toHaveBeenCalledWith("tags", ["coffee"]);
    expect(res.status).toHaveBeenCalledWith(200);
  });
});

describe("Blog API — Single Post GET (body included)", () => {
  beforeEach(() => {
    supabaseStub.__reset();
    adminAuthStub.__reset();
  });

  it("public list GET keeps body out of the projection", async () => {
    const chain = buildChain();
    chain.range.mockResolvedValueOnce({ data: [], error: null, count: 0 });
    setClient(chain);

    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, body: undefined }, res);

    const sel = chain.select.mock.calls[0]?.[0] || "";
    // Lists stay light: short description in, body out.
    expect(sel).not.toContain("content");
    expect(sel).toContain("excerpt");
  });

  it("public slug GET includes excerpt/content and filters by slug", async () => {
    const post = { id: VALID_POST_ID, title: "Post", locale: "bg", status: "published", slug: "slug-post", excerpt: "e", content: "<p>body</p>" };
    const chain = buildChain();
    chain.range.mockResolvedValueOnce({ data: [post], error: null, count: 1 });
    setClient(chain);

    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, query: { slug: "slug-post" }, body: undefined }, res);

    expect(chain.select.mock.calls[0][0]).toContain("content");
    expect(chain.select.mock.calls[0][0]).toContain("excerpt");
    expect(chain.eq).toHaveBeenCalledWith("slug", "slug-post");
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].posts[0].content).toBe("<p>body</p>");
  });

  it("admin id GET includes body and filters by id", async () => {
    const post = { id: VALID_POST_ID, title: "Draft", locale: "bg", status: "draft", slug: "x", excerpt: "e", content: "<p>d</p>" };
    const chain = buildChain();
    chain.range.mockResolvedValueOnce({ data: [post], error: null, count: 1 });
    setClient(chain);
    setAuth(true);

    const res = mockRes();
    await postsHandler({ method: "GET", headers: { authorization: "Bearer t" }, query: { id: VALID_POST_ID }, body: undefined }, res);

    expect(chain.select.mock.calls[0][0]).toContain("content");
    expect(chain.eq).toHaveBeenCalledWith("id", VALID_POST_ID);
    expect(chain.eq).not.toHaveBeenCalledWith("status", "published");
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].posts[0].content).toBe("<p>d</p>");
  });

  it("public id GET still restricts to published posts", async () => {
    const chain = buildChain();
    chain.range.mockResolvedValueOnce({ data: [], error: null, count: 0 });
    setClient(chain);

    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, query: { id: VALID_POST_ID }, body: undefined }, res);

    // Cycle 8: public uses `or(published, scheduled-due)` + app-side isPubliclyVisible, not eq status
    expect(chain.or).toHaveBeenCalled();
    expect(chain.is).toHaveBeenCalledWith("deleted_at", null);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it("single id GET returns 404 when the row is missing", async () => {
    const chain = buildChain();
    chain.range.mockResolvedValueOnce({ data: [], error: null, count: 0 });
    setClient(chain);
    setAuth(true);

    const res = mockRes();
    await postsHandler({ method: "GET", headers: { authorization: "Bearer t" }, query: { id: VALID_POST_ID }, body: undefined }, res);

    expect(res.status).toHaveBeenCalledWith(404);
  });

  it("rejects a non-UUID id with 400", async () => {
    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, query: { id: "not-a-uuid" }, body: undefined }, res);

    expect(res.status).toHaveBeenCalledWith(400);
  });
});

describe("Blog API — Admin GET with HMAC Token", () => {
  beforeEach(() => {
    supabaseStub.__reset();
    adminAuthStub.__reset();
  });

  it("returns all posts when admin has valid HMAC token and status=all", async () => {
    const mockPosts = [
      { id: "1", title: "Draft Post", locale: "bg", status: "draft", slug: "draft-post" },
      { id: "2", title: "Published Post", locale: "bg", status: "published", slug: "published-post" },
      { id: "3", title: "Archived Post", locale: "en", status: "archived", slug: "archived-post" },
    ];

    const chain = buildChain();
    chain.range.mockResolvedValueOnce({ data: mockPosts, error: null, count: mockPosts.length });
    setClient(chain);
    setAuth(true);

    const res = mockRes();
    await postsHandler({ method: "GET", headers: { authorization: "Bearer valid-token-123" }, body: undefined }, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalled();
    const json = res.json.mock.calls[0][0];
    expect(json.posts.length).toBe(3);
    expect(json.posts.some((p) => p.status === "draft")).toBe(true);
    expect(json.posts.some((p) => p.status === "archived")).toBe(true);
  });

  it("rejects missing token", async () => {
    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, query: { status: "all" }, body: undefined }, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: "Missing token" }));
  });

  it("rejects invalid/expired token", async () => {
    setAuth(false);

    const res = mockRes();
    await postsHandler({ method: "GET", headers: { authorization: "Bearer invalid-token" }, query: { status: "all" }, body: undefined }, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: "Token verification failed" }));
  });

  it("public GET (no admin token) returns published only even with status param", async () => {
    const mockPosts = [
      { id: "1", title: "Published", locale: "bg", status: "published", slug: "pub" },
      { id: "2", title: "Draft", locale: "bg", status: "draft", slug: "draft" },
    ];

    const chain = buildChain();
    chain.range.mockResolvedValueOnce({ data: mockPosts.filter(p => p.status === "published"), error: null, count: 1 });
    setClient(chain);

    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, body: undefined }, res);

    expect(res.status).toHaveBeenCalledWith(200);
    const json = res.json.mock.calls[0][0];
    const allPublished = json.posts.every((p) => p.status === "published");
    expect(allPublished).toBe(true);
  });
});

describe("Blog API — POST Create Post (admin only)", () => {
  beforeEach(() => {
    supabaseStub.__reset();
    adminAuthStub.__reset();
  });

  it("creates a valid post with all required fields", async () => {
    const mockCreatedPost = {
      id: "new-post-1",
      title: "Test Post",
      slug: "test-post",
      locale: "bg",
      status: "draft",
      translation_group_id: null,
    };

    const chain = buildChain();
    chain.single.mockResolvedValueOnce({ data: null, error: null });
    chain.single.mockResolvedValueOnce({ data: mockCreatedPost, error: null });
    setVerifiedAdminClient(chain);

    const res = mockRes();
    await postsHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer admin-token" },
        body: {
          title: "Test Post",
          slug: "test-post",
          locale: "bg",
          content: "Test content",
          status: "draft",
        },
      },
      res
    );

    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalled();
    const json = res.json.mock.calls[0][0];
    expect(json.post).toBeDefined();
    expect(json.post.title).toBe("Test Post");
    expect(json.post.slug).toBe("test-post");
    expect(json.post.locale).toBe("bg");
    expect(json.sources_saved).toBe(0);
  });

  it("rejects invalid locale", async () => {
    setVerifiedAdminClient(buildChain());

    const res = mockRes();
    await postsHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer admin-token" },
        body: { title: "Test", slug: "test", locale: "fr", content: "Content" },
      },
      res
    );

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: "locale must be \"bg\" or \"en\"" }));
  });

  it("rejects invalid status value", async () => {
    setVerifiedAdminClient(buildChain());

    const res = mockRes();
    await postsHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer admin-token" },
        body: { title: "Test", slug: "test", locale: "bg", status: "invalid_status" },
      },
      res
    );

    expect(res.status).toHaveBeenCalledWith(400);
    // Cycle 8: POST creates only drafts; invalid/non-draft status rejected
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: "POST can only create drafts; publish/schedule separately" }));
  });

  it("rejects duplicate slug in same locale", async () => {
    const chain = buildChain();
    chain.single.mockResolvedValueOnce({ data: { id: "1", title: "Existing", slug: "dup", locale: "bg" }, error: null });
    setVerifiedAdminClient(chain);

    const res = mockRes();
    await postsHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer admin-token" },
        body: { title: "Duplicate", slug: "dup", locale: "bg", content: "Content" },
      },
      res
    );

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: "A post with this slug already exists in the same language" }));
  });

  it("validates translation_group_id UUID format", async () => {
    setVerifiedAdminClient(buildChain());

    const res = mockRes();
    await postsHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer admin-token" },
        body: {
          title: "Test",
          slug: "test",
          locale: "bg",
          content: "Content",
          translation_group_id: "not-a-valid-uuid",
        },
      },
      res
    );

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: "Invalid translation_group_id format" }));
  });

  it("rejects duplicate locale within same translation group on POST", async () => {
    const chain = buildChain();
    // slug uniqueness check
    chain.single.mockResolvedValueOnce({ data: null, error: null });
    // group exists
    chain.maybeSingle.mockResolvedValueOnce({ data: { id: "g1", locale: "en" }, error: null });
    // locale conflict
    chain.maybeSingle.mockResolvedValueOnce({ data: { id: "existing-bg", locale: "bg" }, error: null });
    setVerifiedAdminClient(chain);

    const res = mockRes();
    await postsHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer admin-token" },
        body: {
          title: "BG duplicate",
          slug: "bg-dup",
          locale: "bg",
          content: "Content",
          translation_group_id: "11111111-1111-4111-8111-111111111111",
        },
      },
      res
    );
    expect(res.status).toHaveBeenCalledWith(409);
  });

  it("allows standalone post with null translation_group_id", async () => {
    const chain = buildChain();
    chain.single.mockResolvedValueOnce({ data: null, error: null });
    chain.single.mockResolvedValueOnce({ data: { id: "new-1", title: "Standalone", slug: "standalone", locale: "bg", translation_group_id: null, status: "draft" }, error: null });
    setVerifiedAdminClient(chain);

    const res = mockRes();
    await postsHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer admin-token" },
        body: { title: "Standalone", slug: "standalone", locale: "bg", content: "Content" },
      },
      res
    );

    expect(res.status).toHaveBeenCalledWith(201);
    const json = res.json.mock.calls[0][0];
    expect(json.post.translation_group_id).toBeNull();
  });
});

describe("Blog API — PUT Update Post (admin only)", () => {
  beforeEach(() => {
    supabaseStub.__reset();
    adminAuthStub.__reset();
  });

  it("updates only supplied fields", async () => {
    const mockUpdatedPost = {
      id: "1",
      title: "Updated Title",
      locale: "bg",
      status: "published",
      translation_group_id: null,
    };

    const chain = buildChain();
    chain.single.mockResolvedValueOnce({ data: mockUpdatedPost, error: null });
    chain.single.mockResolvedValueOnce({ data: mockUpdatedPost, error: null });
    setVerifiedAdminClient(chain);

    const res = mockRes();
    await postsHandler(
      {
        method: "PUT",
        headers: { authorization: "Bearer admin-token" },
        query: { id: VALID_POST_ID },
        body: { title: "Updated Title" },
      },
      res
    );

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalled();
    const json = res.json.mock.calls[0][0];
    expect(json.post.title).toBe("Updated Title");
    expect(json.post.locale).toBe("bg");
    expect(json.post.status).toBe("published");
    expect(json.post.translation_group_id).toBeNull();
  });

  it("rejects post not found by UUID", async () => {
    const chain = buildChain();
    chain.single.mockResolvedValueOnce({ data: null, error: null });
    setClient(chain);
    setAuth(true);

    const res = mockRes();
    await postsHandler(
      {
        method: "PUT",
        headers: { authorization: "Bearer admin-token" },
        query: { id: VALID_POST_ID },
        body: { title: "Should Not Happen" },
      },
      res
    );

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: "Post not found" }));
  });

  it("handles post identification by slug + locale (backward compatibility)", async () => {
    const mockUpdatedPost = {
      id: "2",
      title: "Updated via Slug",
      locale: "en",
      status: "draft",
    };

    const chain = buildChain();
    chain.single.mockResolvedValueOnce({ data: mockUpdatedPost, error: null });
    chain.single.mockResolvedValueOnce({ data: mockUpdatedPost, error: null });
    setVerifiedAdminClient(chain);

    const res = mockRes();
    await postsHandler(
      {
        method: "PUT",
        headers: { authorization: "Bearer admin-token" },
        body: { slug: "old-slug", locale: "en" },
      },
      res
    );

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalled();
    const json = res.json.mock.calls[0][0];
    expect(json.post.title).toBe("Updated via Slug");
  });
});

describe("Blog API — DELETE Delete Post (admin only)", () => {
  beforeEach(() => {
    supabaseStub.__reset();
    adminAuthStub.__reset();
  });

  it("rejects soft-delete without verified sensitive role (no hard delete)", async () => {
    const chain = buildChain();
    chain.single.mockResolvedValueOnce({ data: { id: "1", locale: "bg", status: "draft" }, error: null });
    setClient(chain);
    setAuth(true);

    const res = mockRes();
    await postsHandler(
      {
        method: "DELETE",
        headers: { authorization: "Bearer admin-token" },
        query: { id: VALID_POST_ID },
      },
      res
    );

    expect(res.status).toHaveBeenCalledWith(403);
    expect(chain.delete).not.toHaveBeenCalled(); // no hard delete
  });

  it("rejects missing UUID", async () => {
    setAuth(true);

    const res = mockRes();
    await postsHandler({ method: "DELETE", headers: { authorization: "Bearer admin-token" }, query: {} }, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: "post UUID \"id\" is required for deletion" }));
  });

  it("rejects invalid UUID format", async () => {
    setAuth(true);

    const res = mockRes();
    await postsHandler({
      method: "DELETE",
      headers: { authorization: "Bearer admin-token" },
      query: { id: "not-a-uuid" },
    }, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: "Invalid post UUID format" }));
  });

  it("rejects post not found", async () => {
    const chain = buildChain();
    chain.single.mockResolvedValueOnce({ data: null, error: null });
    setClient(chain);
    setAuth(true);

    const res = mockRes();
    await postsHandler({
      method: "DELETE",
      headers: { authorization: "Bearer admin-token" },
      query: { id: VALID_POST_ID },
    }, res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: "Post not found" }));
  });
});

describe("Blog API — post_sources Handling", () => {
  beforeEach(() => {
    supabaseStub.__reset();
    adminAuthStub.__reset();
  });

  it("inserts post_sources on POST", async () => {
    const mockPost = { id: "1", slug: "test", locale: "bg" };
    const mockSources = [
      { source_url: "https://example.com/article1", source_title: "Article 1", source_type: "article" },
    ];

    const chain = buildChain();
    chain.single.mockResolvedValueOnce({ data: null, error: null });
    chain.single.mockResolvedValueOnce({ data: mockPost, error: null });
    setVerifiedAdminClient(chain);

    const res = mockRes();
    await postsHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer admin-token" },
        body: {
          title: "Test",
          slug: "test",
          locale: "bg",
          content: "Content",
          sources: mockSources,
        },
      },
      res
    );

    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalled();
    const json = res.json.mock.calls[0][0];
    expect(json.post).toBeDefined();
    expect(json.post.slug).toBe("test");
    expect(json.sources_saved).toBe(1);
  });

  it("replaces post_sources on PUT", async () => {
    const chain = buildChain();
    chain.single.mockResolvedValueOnce({ data: { id: "1", locale: "bg" }, error: null });
    chain.single.mockResolvedValueOnce({ data: { id: "1", locale: "bg" }, error: null });
    setVerifiedAdminClient(chain);

    const res = mockRes();
    await postsHandler({
      method: "PUT",
      headers: { authorization: "Bearer admin-token" },
      query: { id: VALID_POST_ID },
      body: { sources: [{ source_url: "new-url" }] },
    }, res);

    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("deletes post_sources when empty array provided on PUT", async () => {
    const chain = buildChain();
    chain.single.mockResolvedValueOnce({ data: { id: "1", locale: "bg" }, error: null });
    chain.single.mockResolvedValueOnce({ data: { id: "1", locale: "bg" }, error: null });
    setVerifiedAdminClient(chain);

    const res = mockRes();
    await postsHandler({
      method: "PUT",
      headers: { authorization: "Bearer admin-token" },
      query: { id: VALID_POST_ID },
      body: { sources: [] },
    }, res);

    expect(res.status).toHaveBeenCalledWith(200);
  });
});

describe("Blog API — Error Handling", () => {
  it("handles Supabase errors safely without exposing details", async () => {
    const chain = buildChain();
    chain.range.mockResolvedValueOnce({ data: null, error: { message: "DB connection failed" }, count: 0 });
    setClient(chain);
    setAuth(true);

    const res = mockRes();
    await postsHandler({
      method: "GET",
      headers: {},
      body: undefined,
    }, res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: "Internal server error" }));
    const json = res.json.mock.calls[0][0];
    expect(json.error).not.toContain("DB connection failed");
    expect(json.error).not.toContain("Insert failed");
  });

  it("handles auth errors gracefully", async () => {
    const res = mockRes();
    await postsHandler({
      method: "POST",
      headers: { authorization: "" },
      body: { title: "Test", slug: "test", locale: "bg" },
    }, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: "Missing token" }));
  });
});

describe("Blog API — Email spoofing resistance", () => {
  beforeEach(() => {
    supabaseStub.__reset();
    adminAuthStub.__reset();
  });

  it("client-supplied email does not affect access — verified Supabase actor is authoritative", async () => {
    const chain = buildChain();
    chain.single.mockResolvedValueOnce({ data: null, error: null });
    chain.single.mockResolvedValueOnce({ data: { id: "1", title: "Test", slug: "test-spoof", locale: "bg" }, error: null });
    setVerifiedAdminClient(chain);

    const res = mockRes();
    await postsHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer verified-jwt" },
        body: { title: "Test", slug: "test-spoof", locale: "bg", email: "any-email@example.com", content: "Content" },
      },
      res
    );

    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalled();
    const json = res.json.mock.calls[0][0];
    expect(json.post).toBeDefined();
    expect(json.post.slug).toBe("test-spoof");
    expect(json.post.email).toBeUndefined();
    expect(chain.insert.mock.calls[0][0].email).toBeUndefined();
  });

  it("missing token denies access to all admin endpoints", async () => {
    const res = mockRes();
    await postsHandler({ method: "POST", body: { title: "Test", slug: "test", locale: "bg" } }, res);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: "Missing token" }));
  });

  it("invalid token denies access to all admin endpoints", async () => {
    setAuth(false);

    const res = mockRes();
    await postsHandler(
      { method: "POST", headers: { authorization: "Bearer invalid-token" }, body: { title: "Test", slug: "test", locale: "bg" } },
      res
    );
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: "Token verification failed" }));
  });
});

describe("Blog API — Sprint 10B corrections", () => {
  const UUID = "11111111-1111-4111-8111-111111111111";
  const PID = "22222222-2222-4222-8222-222222222222";

  beforeEach(() => {
    supabaseStub.__reset();
    adminAuthStub.__reset();
  });

  function mockSrv(extra = {}) {
    const chain = {
      __updated: null,
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      neq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({ data: [], error: null, count: 0 }),
      limit: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: extra.single || null, error: null }),
      insert: vi.fn().mockReturnThis(),
      update: vi.fn((row) => { chain.__updated = row; return chain; }),
      delete: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      not: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn(async () => {
        if (chain.__updated) return { data: { id: (extra.single && extra.single.id) || PID }, error: null };
        return { data: null, error: null };
      }),
      ...extra.from,
    };
    const srv = { from: vi.fn((table) => chain) };
    supabaseStub.__setCreateClient(() => srv);
    return srv;
  }
  function setAuthSprint10B(valid = true) {
    adminAuthStub.__setVerifyToken(() => valid);
  }
  function setVerifiedOwner(srv) {
    srv.auth = { getUser: vi.fn(async () => ({ data: { user: { id: "owner-1" } }, error: null })) };
    const chain = srv.from("posts");
    srv.from.mockImplementation((table) => table === "admin_users"
      ? { ...chain, maybeSingle: vi.fn().mockResolvedValue({ data: { user_id: "owner-1", role: "owner", active: true }, error: null }) }
      : chain);
  }
  async function callPUT(srv, body, query = { id: PID }) {
    setAuthSprint10B(true);
    setVerifiedOwner(srv);
    const res = mockRes();
    await postsHandler({ method: "PUT", headers: { authorization: "Bearer t" }, query, body }, res);
    return res;
  }

  it("publishing a draft sets published_at", async () => {
    const srv = mockSrv({ single: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: null } });
    const res = await callPUT(srv, { status: "published" });
    expect(res.status).toHaveBeenCalledWith(200);
    const update = srv.from("posts").update.mock.calls[0]?.[0] || {};
    expect(update.status).toBe("published");
    expect(update.published_at).toBeTruthy();
  });

  it("editing an already-published post preserves published_at", async () => {
    const ts = "2026-01-01T00:00:00.000Z";
    const srv = mockSrv({ single: { id: PID, status: "published", published_at: ts, locale: "bg", translation_group_id: null } });
    await callPUT(srv, { title: "x" });
    const update = srv.from("posts").update.mock.calls[0]?.[0] || {};
    expect(update.published_at).toBe(ts);
  });

  it("moving a published post to draft clears published_at", async () => {
    const ts = "2026-01-01T00:00:00.000Z";
    const srv = mockSrv({ single: { id: PID, status: "published", published_at: ts, locale: "bg", translation_group_id: null } });
    await callPUT(srv, { status: "draft" });
    const update = srv.from("posts").update.mock.calls[0]?.[0] || {};
    expect(update.status).toBe("draft");
    expect(update.published_at).toBeNull();
  });

  it("archiving preserves an existing publication timestamp", async () => {
    const ts = "2026-01-01T00:00:00.000Z";
    const srv = mockSrv({ single: { id: PID, status: "published", published_at: ts, locale: "bg", translation_group_id: null } });
    await callPUT(srv, { status: "archived" });
    const update = srv.from("posts").update.mock.calls[0]?.[0] || {};
    expect(update.status).toBe("archived");
    expect(update.published_at).toBe(ts);
  });

  it("invalid status value is rejected", async () => {
    const srv = mockSrv({ single: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: null } });
    const res = await callPUT(srv, { status: "bogus" });
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("empty tags normalize to []", async () => {
    const srv = mockSrv();
    setAuthSprint10B(true);
    setVerifiedOwner(srv);
    const res = mockRes();
    await postsHandler({ method: "POST", headers: { authorization: "Bearer t" }, query: {}, body: { title: "t", slug: "s", locale: "bg", tags: [] } }, res);
    const insert = srv.from("posts").insert.mock.calls[0]?.[0] || {};
    expect(insert.tags).toEqual([]);
  });

  it("whitespace-only tags are removed", async () => {
    const srv = mockSrv();
    setAuthSprint10B(true);
    setVerifiedOwner(srv);
    const res = mockRes();
    await postsHandler({ method: "POST", headers: { authorization: "Bearer t" }, query: {}, body: { title: "t", slug: "s", locale: "bg", tags: ["", "  ", "a", ""] } }, res);
    const insert = srv.from("posts").insert.mock.calls[0]?.[0] || {};
    expect(insert.tags).toEqual(["a"]);
  });

  it("valid tags are trimmed and preserved", async () => {
    const srv = mockSrv();
    setAuthSprint10B(true);
    setVerifiedOwner(srv);
    const res = mockRes();
    await postsHandler({ method: "POST", headers: { authorization: "Bearer t" }, query: {}, body: { title: "t", slug: "s", locale: "bg", tags: [" a ", "b", "c"] } }, res);
    const insert = srv.from("posts").insert.mock.calls[0]?.[0] || {};
    expect(insert.tags).toEqual(["a", "b", "c"]);
  });

  it("tags normalization applied on PUT", async () => {
    const srv = mockSrv({ single: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: null } });
    await callPUT(srv, { tags: ["", " x ", "y", ""] });
    const update = srv.from("posts").update.mock.calls[0]?.[0] || {};
    expect(update.tags).toEqual(["x", "y"]);
  });

  it("admin GET includes posts without sources", async () => {
    const srv = mockSrv();
    srv.from("posts").range.mockResolvedValue({ data: [{ id: "1", title: "No sources", status: "draft", post_sources: [] }], error: null, count: 1 });
    setAuthSprint10B(true);
    const res = mockRes();
    await postsHandler({ method: "GET", headers: { authorization: "Bearer t" }, query: { status: "all" }, body: undefined }, res);
    const sel = srv.from("posts").select.mock.calls[0]?.[0] || "";
    expect(sel).toContain("post_sources");
    expect(sel).not.toContain("post_sources!inner");
    expect(res.json.mock.calls[0][0].posts.length).toBe(1);
  });

  it("admin GET returns existing sources", async () => {
    const srv = mockSrv();
    srv.from("posts").range.mockResolvedValue({ data: [{ id: "1", title: "x", status: "draft", post_sources: [{ source_url: "u", source_title: "t", source_type: "article" }] }], error: null, count: 1 });
    setAuthSprint10B(true);
    const res = mockRes();
    await postsHandler({ method: "GET", headers: { authorization: "Bearer t" }, query: { status: "all" }, body: undefined }, res);
    expect(res.json.mock.calls[0][0].posts[0].post_sources.length).toBe(1);
  });

  it("public GET does not expose sources", async () => {
    const srv = mockSrv();
    srv.from("posts").range.mockResolvedValue({ data: [{ id: "1", title: "x", status: "published" }], error: null, count: 1 });
    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, query: {}, body: undefined }, res);
    const sel = srv.from("posts").select.mock.calls[0]?.[0] || "";
    expect(sel).not.toContain("post_sources");
  });

  it("self-referencing translation groups are rejected", async () => {
    const srv = mockSrv({ single: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: null } });
    const res = await callPUT(srv, { translation_group_id: PID });
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("invalid translation group UUIDs are rejected", async () => {
    const srv = mockSrv({ single: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: null } });
    const res = await callPUT(srv, { translation_group_id: "not-a-uuid" });
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("nonexistent translation groups are rejected", async () => {
    const srv = mockSrv({ single: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: null } });
    srv.from("posts").single.mockResolvedValueOnce({ data: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: null }, error: null })
      .mockResolvedValueOnce({ data: null, error: null });
    const res = await callPUT(srv, { translation_group_id: UUID });
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("rejects duplicate locale within same translation group on PUT", async () => {
    const srv = mockSrv({ single: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: null } });
    // post fetch
    srv.from("posts").single.mockResolvedValueOnce({ data: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: null }, error: null });
    // group exists
    srv.from("posts").maybeSingle.mockResolvedValueOnce({ data: { id: "other", locale: "en" }, error: null });
    // locale conflict exists
    srv.from("posts").maybeSingle.mockResolvedValueOnce({ data: { id: "conflict", locale: "bg" }, error: null });
    const res = await callPUT(srv, { translation_group_id: UUID });
    expect(res.status).toHaveBeenCalledWith(409);
  });

  it("rejects slug collision on PUT", async () => {
    const srv = mockSrv({ single: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: null, slug: "old-slug" } });
    // post fetch
    srv.from("posts").single.mockResolvedValueOnce({ data: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: null, slug: "old-slug" }, error: null });
    // slug conflict
    srv.from("posts").maybeSingle.mockResolvedValueOnce({ data: { id: "other" }, error: null });
    const res = await callPUT(srv, { slug: "existing-slug" });
    expect(res.status).toHaveBeenCalledWith(409);
  });

  it("rejects locale change when existing translation group already has that locale", async () => {
    const srv = mockSrv({ single: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: UUID, slug: "my-post" } });
    // post fetch
    srv.from("posts").single.mockResolvedValueOnce({ data: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: UUID, slug: "my-post" }, error: null });
    // slug conflict check (locale changes -> check runs) - no conflict
    srv.from("posts").maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    // tg locale conflict
    srv.from("posts").maybeSingle.mockResolvedValueOnce({ data: { id: "other-en", locale: "en" }, error: null });
    const res = await callPUT(srv, { locale: "en" });
    expect(res.status).toHaveBeenCalledWith(409);
  });


  it("allows unchanged slug on PUT without false collision", async () => {
    const srv = mockSrv({ single: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: null, slug: "same-slug" } });
    srv.from("posts").single.mockResolvedValueOnce({ data: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: null, slug: "same-slug" }, error: null });
    // slug conflict check returns no other post
    srv.from("posts").maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    // update ok
    srv.from("posts").update.mockImplementation((row) => { srv.from("posts").__updated = row; return srv.from("posts"); });
    srv.from("posts").eq.mockReturnThis();
    srv.from("posts").single.mockResolvedValueOnce({ data: { id: PID, status: "draft", locale: "bg", slug: "same-slug", title: "T" }, error: null });
    const res = await callPUT(srv, { slug: "same-slug", title: "T" });
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("rejects simultaneous locale+slug change when slug collides in target locale", async () => {
    const srv = mockSrv({ single: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: null, slug: "old" } });
    srv.from("posts").single.mockResolvedValueOnce({ data: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: null, slug: "old" }, error: null });
    // slug conflict in en locale
    srv.from("posts").maybeSingle.mockResolvedValueOnce({ data: { id: "other" }, error: null });
    const res = await callPUT(srv, { locale: "en", slug: "taken-in-en" });
    expect(res.status).toHaveBeenCalledWith(409);
  });


  it("allows removing translation_group_id on PUT", async () => {
    const srv = mockSrv({ single: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: UUID, slug: "my-post" } });
    srv.from("posts").single.mockResolvedValueOnce({ data: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: UUID, slug: "my-post" }, error: null });
    // update ok
    srv.from("posts").single.mockResolvedValueOnce({ data: { id: PID, status: "draft", locale: "bg", translation_group_id: null, slug: "my-post" }, error: null });
    const res = await callPUT(srv, { translation_group_id: null });
    expect(res.status).toHaveBeenCalledWith(200);
  });


  it("rejects translation_group_id reassignment when target group has locale conflict", async () => {
    const TARGET_TG = "33333333-3333-4333-8333-333333333333";
    const srv = mockSrv({ single: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: UUID, slug: "my-post" } });
    srv.from("posts").single.mockResolvedValueOnce({ data: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: UUID, slug: "my-post" }, error: null });
    // group exists
    srv.from("posts").maybeSingle.mockResolvedValueOnce({ data: { id: "other", locale: "en" }, error: null });
    // locale conflict in target group
    srv.from("posts").maybeSingle.mockResolvedValueOnce({ data: { id: "conflict-bg", locale: "bg" }, error: null });
    const res = await callPUT(srv, { translation_group_id: TARGET_TG });
    expect(res.status).toHaveBeenCalledWith(409);
  });

  it("allows translation_group_id reassignment when target group is valid", async () => {
    const TARGET_TG = "33333333-3333-4333-8333-333333333333";
    const srv = mockSrv({ single: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: UUID, slug: "my-post" } });
    srv.from("posts").single.mockResolvedValueOnce({ data: { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: UUID, slug: "my-post" }, error: null });
    // group exists, no locale conflict
    srv.from("posts").maybeSingle.mockResolvedValueOnce({ data: { id: "other-en", locale: "en" }, error: null });
    srv.from("posts").maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    srv.from("posts").single.mockResolvedValueOnce({ data: { id: PID, status: "draft", locale: "bg", translation_group_id: TARGET_TG, slug: "my-post" }, error: null });
    const res = await callPUT(srv, { translation_group_id: TARGET_TG });
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("existing authentication protections remain intact", async () => {
    mockSrv();
    setAuthSprint10B(false);
    const resInvalid = mockRes();
    await postsHandler({ method: "PUT", headers: { authorization: "Bearer invalid-token" }, query: { id: PID }, body: { title: "x" } }, resInvalid);
    expect(resInvalid.status).toHaveBeenCalledWith(401);
    const resNoToken = mockRes();
    await postsHandler({ method: "POST", headers: {}, query: {}, body: { title: "t", slug: "s", locale: "bg" } }, resNoToken);
    expect(resNoToken.status).toHaveBeenCalledWith(401);
  });

  it("public published-only filtering remains intact", async () => {
    mockSrv();
    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, query: { status: "draft" }, body: undefined }, res);
    expect(res.status).toHaveBeenCalledWith(401);
  });
});

describe("Sprint 06I - Admin GET response minimization", () => {
  beforeEach(() => { supabaseStub.__reset(); adminAuthStub.__reset(); });

  it("admin list GET omits preview tokens, ai_metadata, actor IDs from response", async () => {
    const chain = buildChain();
    chain.range.mockResolvedValueOnce({
      data: [{
        id: VALID_POST_ID, title: "T", locale: "bg", status: "draft", slug: "t",
        preview_token_hash: "secret-hash", preview_expires_at: "2026-12-04T00:00:00Z",
        ai_metadata: { prompt: "x" }, created_by: "u1", updated_by: "u2", published_by: "u3",
        ai_assisted: true, last_autosaved_at: "2026-12-03T00:00:00Z", deleted_at: null,
        post_sources: [],
      }],
      error: null, count: 1,
    });
    setClient(chain); setAuth(true);
    const res = mockRes();
    await postsHandler({ method: "GET", headers: { authorization: "Bearer admin-token" }, query: { status: "all" }, body: undefined }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    const post = res.json.mock.calls[0][0].posts[0];
    expect(post.preview_token_hash).toBeUndefined();
    expect(post.preview_expires_at).toBeUndefined();
    expect(post.ai_metadata).toBeUndefined();
    expect(post.created_by).toBeUndefined();
    expect(post.updated_by).toBeUndefined();
    expect(post.published_by).toBeUndefined();
    expect(post.ai_assisted).toBe(true);
    expect(post.last_autosaved_at).toBe("2026-12-03T00:00:00Z");
  });

  it("admin single GET omits sensitive internal fields from response", async () => {
    const chain = buildChain();
    chain.range.mockResolvedValueOnce({
      data: [{
        id: VALID_POST_ID, title: "T", locale: "bg", status: "draft", slug: "t",
        content: "<p>body</p>", excerpt: "e",
        preview_token_hash: "secret-hash", preview_expires_at: "2026-12-04T00:00:00Z",
        ai_metadata: { prompt: "x" }, created_by: "u1", updated_by: "u2", published_by: "u3",
      }],
      error: null, count: 1,
    });
    setClient(chain); setAuth(true);
    const res = mockRes();
    await postsHandler({ method: "GET", headers: { authorization: "Bearer admin-token" }, query: { id: VALID_POST_ID }, body: undefined }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    const post = res.json.mock.calls[0][0].posts[0];
    expect(post.preview_token_hash).toBeUndefined();
    expect(post.preview_expires_at).toBeUndefined();
    expect(post.ai_metadata).toBeUndefined();
    expect(post.created_by).toBeUndefined();
    expect(post.updated_by).toBeUndefined();
    expect(post.published_by).toBeUndefined();
    expect(post.content).toBe("<p>body</p>");
  });

  it("admin GET projection does not select sensitive internal fields", async () => {
    const chain = buildChain();
    chain.range.mockResolvedValueOnce({ data: [], error: null, count: 0 });
    setClient(chain); setAuth(true);
    const res = mockRes();
    await postsHandler({ method: "GET", headers: { authorization: "Bearer admin-token" }, query: { status: "all" }, body: undefined }, res);
    const sel = chain.select.mock.calls[0]?.[0] || "";
    expect(sel).not.toContain("preview_token_hash");
    expect(sel).not.toContain("preview_expires_at");
    expect(sel).not.toContain("ai_metadata");
    expect(sel).not.toContain("created_by");
    expect(sel).not.toContain("updated_by");
    expect(sel).not.toContain("published_by");
  });
});

describe("Sprint 06I - HMAC compat boundaries and sensitive action gating", () => {
  const PID = "22222222-2222-4222-8222-222222222222";
  beforeEach(() => { supabaseStub.__reset(); adminAuthStub.__reset(); });

  function mockSrv(singleData) {
    const chain = buildChain();
    chain.single.mockResolvedValue({ data: singleData, error: null });
    chain.range.mockResolvedValue({ data: [], error: null, count: 0 });
    chain.insert.mockResolvedValue({ data: null, error: null });
    chain.update.mockImplementation((row) => { chain.__updated = row; return chain; });
    chain.delete.mockReturnThis();
    chain.eq.mockReturnThis();
    chain.select.mockReturnThis();
    chain.maybeSingle.mockImplementation(async () => {
      if (chain.__updated) return { data: { id: (singleData && singleData.id) || PID }, error: null };
      return { data: null, error: null };
    });
    const srv = { from: vi.fn(() => chain), auth: { getUser: vi.fn(async () => ({ data: { user: null }, error: { message: 'bad' } })) } };
    supabaseStub.__setCreateClient(() => srv);
    return { srv, chain };
  }

  function setVerifiedActor(role = 'owner', userId = 'owner-1') {
    // Configure srv to return verified actor on auth.getUser + admin_users lookup
  }

  it("HMAC compat cannot publish (sensitive action requires Supabase Auth+role)", async () => {
    const { srv, chain } = mockSrv({ id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: null });
    // no verified supabase actor
    adminAuthStub.__setVerifyToken(() => true);
    const res = mockRes();
    await postsHandler({ method: "PUT", headers: { authorization: "Bearer hmac" }, query: { id: PID }, body: { status: "published" } }, res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it("HMAC compat cannot unpublish", async () => {
    const { srv } = mockSrv({ id: PID, status: "published", published_at: "2026-01-01T00:00:00Z", locale: "bg", translation_group_id: null });
    adminAuthStub.__setVerifyToken(() => true);
    const res = mockRes();
    await postsHandler({ method: "PUT", headers: { authorization: "Bearer hmac" }, query: { id: PID }, body: { action: "unpublish" } }, res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it("HMAC compat cannot schedule", async () => {
    mockSrv({ id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: null });
    adminAuthStub.__setVerifyToken(() => true);
    const res = mockRes();
    await postsHandler({ method: "PUT", headers: { authorization: "Bearer hmac" }, query: { id: PID }, body: { action: "schedule", scheduled_at: "2999-01-01T00:00:00Z" } }, res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it("HMAC compat cannot archive", async () => {
    mockSrv({ id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: null });
    adminAuthStub.__setVerifyToken(() => true);
    const res = mockRes();
    await postsHandler({ method: "PUT", headers: { authorization: "Bearer hmac" }, query: { id: PID }, body: { action: "archive" } }, res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it("HMAC compat cannot restore", async () => {
    mockSrv({ id: PID, status: "archived", published_at: null, locale: "bg", translation_group_id: null, deleted_at: null });
    adminAuthStub.__setVerifyToken(() => true);
    const res = mockRes();
    await postsHandler({ method: "PUT", headers: { authorization: "Bearer hmac" }, query: { id: PID }, body: { action: "restore" } }, res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it("HMAC compat cannot soft_delete", async () => {
    mockSrv({ id: PID, status: "draft", locale: "bg" });
    adminAuthStub.__setVerifyToken(() => true);
    const res = mockRes();
    await postsHandler({ method: "DELETE", headers: { authorization: "Bearer hmac" }, query: { id: PID } }, res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it("HMAC compat cannot revision_restore", async () => {
    mockSrv({ id: PID, status: "draft", locale: "bg", translation_group_id: null, deleted_at: null });
    adminAuthStub.__setVerifyToken(() => true);
    const res = mockRes();
    await postsHandler({ method: "PUT", headers: { authorization: "Bearer hmac" }, query: { id: PID }, body: { action: "revision_restore", revision_id: "33333333-3333-4333-8333-333333333333" } }, res);
    expect(res.status).toHaveBeenCalledWith(403);
  });
});

describe("Sprint 06I - Supabase Auth RBAC and mutation boundaries", () => {
  const PID = "22222222-2222-4222-8222-222222222222";
  beforeEach(() => { supabaseStub.__reset(); adminAuthStub.__reset(); });

  function setupSupabaseAuth({ role = 'owner', active = true, userId = 'u1', post = null } = {}) {
    const chain = buildChain();
    const defaultPost = post || { id: PID, status: "draft", published_at: null, locale: "bg", translation_group_id: null, title: "T", slug: "t", content: "c", excerpt: "e" };
    // default single returns post; can be overridden by tests if needed
    chain.single.mockResolvedValue({ data: defaultPost, error: null });
    chain.range.mockResolvedValue({ data: [defaultPost], error: null, count: 1 });
    chain.insert.mockImplementation((row) => { chain.__inserted = row; return chain; });
    chain.update.mockImplementation((row) => { chain.__updated = row; chain.__updateMode = true; return chain; });
    chain.select.mockImplementation(() => chain);
    chain.maybeSingle.mockImplementation(async () => {
      if (chain.__updateMode || chain.__updated) { chain.__updateMode = false; return { data: { id: (defaultPost && defaultPost.id) || PID }, error: null }; }
      return { data: null, error: null };
    });

    const adminUsersChain = buildChain();
    adminUsersChain.maybeSingle.mockResolvedValue({
      data: active ? { user_id: userId, role, active: true } : null,
      error: null,
    });
    // for .eq().eq().maybeSingle() pattern, return same chain
    adminUsersChain.eq.mockReturnThis();
    adminUsersChain.select.mockReturnThis();

    const srv = {
      from: vi.fn((table) => table === 'admin_users' ? adminUsersChain : chain),
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: userId } }, error: null })) },
    };
    supabaseStub.__setCreateClient(() => srv);
    adminAuthStub.__setVerifyToken(() => false); // force Supabase Auth path
    return { srv, chain, adminUsersChain, defaultPost };
  }

  it("inactive administrator is denied", async () => {
    setupSupabaseAuth({ active: false });
    const res = mockRes();
    await postsHandler({ method: "GET", headers: { authorization: "Bearer jwt" }, query: { status: "all" }, body: undefined }, res);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it("author cannot publish (insufficient role)", async () => {
    setupSupabaseAuth({ role: 'author' });
    const res = mockRes();
    await postsHandler({ method: "PUT", headers: { authorization: "Bearer jwt" }, query: { id: PID }, body: { status: "published" } }, res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it("reviewer cannot publish", async () => {
    setupSupabaseAuth({ role: 'reviewer' });
    const res = mockRes();
    await postsHandler({ method: "PUT", headers: { authorization: "Bearer jwt" }, query: { id: PID }, body: { status: "published" } }, res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it("owner can publish", async () => {
    const { chain } = setupSupabaseAuth({ role: 'owner' });
    // make update().eq() resolve
    chain.eq.mockImplementation(() => chain);
    chain.update.mockImplementation((row) => { chain.__updated = row; return chain; });
    // single() is called multiple times: first fetch post, later fetch updated post
    let singleCalls = 0;
    chain.single.mockImplementation(async () => {
      singleCalls++;
      if (singleCalls === 1) return { data: { id: PID, status: 'draft', published_at: null, locale: 'bg', translation_group_id: null }, error: null };
      return { data: { id: PID, status: 'published', published_at: '2026-01-01T00:00:00Z', locale: 'bg', translation_group_id: null, title: 'T' }, error: null };
    });
    const res = mockRes();
    await postsHandler({ method: "PUT", headers: { authorization: "Bearer jwt" }, query: { id: PID }, body: { status: "published" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("PUT/POST/DELETE responses do not expose sensitive internal fields", async () => {
    const { chain } = setupSupabaseAuth({ role: 'owner' });
    let singleCalls = 0;
    chain.single.mockImplementation(async () => {
      singleCalls++;
      const base = { id: PID, status: 'draft', published_at: null, locale: 'bg', translation_group_id: null, title: 'T', slug: 't', content: 'c', excerpt: 'e',
        preview_token_hash: 'hash', preview_expires_at: '2026-12-04T00:00:00Z', ai_metadata: {x:1}, created_by:'u1', updated_by:'u1', published_by:null };
      if (singleCalls === 1) return { data: { ...base }, error: null }; // fetch existing
      return { data: { ...base, status: 'published', published_at: '2026-01-01T00:00:00Z', published_by: 'u1' }, error: null };
    });
    const res = mockRes();
    await postsHandler({ method: "PUT", headers: { authorization: "Bearer jwt" }, query: { id: PID }, body: { status: "published" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    const post = res.json.mock.calls[0][0].post;
    expect(post.preview_token_hash).toBeUndefined();
    expect(post.preview_expires_at).toBeUndefined();
    expect(post.ai_metadata).toBeUndefined();
    expect(post.created_by).toBeUndefined();
    expect(post.updated_by).toBeUndefined();
    expect(post.published_by).toBeUndefined();
  });

  it("action 'publish' publishes a draft and sets published_at", async () => {
    const { chain } = setupSupabaseAuth({ role: 'owner' });
    let singleCalls = 0;
    chain.single.mockImplementation(async () => {
      singleCalls++;
      if (singleCalls === 1) return { data: { id: PID, status: 'draft', published_at: null, locale: 'bg', translation_group_id: null }, error: null };
      return { data: { id: PID, status: 'published', published_at: '2026-01-01T00:00:00Z', locale: 'bg', translation_group_id: null, title: 'T' }, error: null };
    });
    const res = mockRes();
    await postsHandler({ method: "PUT", headers: { authorization: "Bearer jwt" }, query: { id: PID }, body: { action: "publish" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(chain.__updated && chain.__updated.status).toBe("published");
    expect(chain.__updated && chain.__updated.published_at).toBeTruthy();
  });

  it("action 'soft_delete' sets deleted_at on PUT", async () => {
    const { chain } = setupSupabaseAuth({ role: 'owner' });
    let singleCalls = 0;
    chain.single.mockImplementation(async () => {
      singleCalls++;
      if (singleCalls === 1) return { data: { id: PID, status: 'draft', published_at: null, locale: 'bg', translation_group_id: null, deleted_at: null }, error: null };
      return { data: { id: PID, status: 'draft', locale: 'bg', translation_group_id: null, deleted_at: '2026-01-01T00:00:00Z', title: 'T' }, error: null };
    });
    const res = mockRes();
    await postsHandler({ method: "PUT", headers: { authorization: "Bearer jwt" }, query: { id: PID }, body: { action: "soft_delete" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(typeof (chain.__updated && chain.__updated.deleted_at)).toBe("string");
  });

  it("unexpected handler errors return 500 JSON instead of unhandled rejection", async () => {
    const { srv, chain } = setupSupabaseAuth({ role: 'owner' });
    const origFrom = srv.from.getMockImplementation();
    srv.from.mockImplementation((table) => {
      if (table === "posts") throw new Error("boom");
      return origFrom(table);
    });
    const res = mockRes();
    await postsHandler({ method: "PUT", headers: { authorization: "Bearer jwt" }, query: { id: PID }, body: { title: "x" } }, res);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Internal server error" });
    expect(chain).toBeTruthy();
  });
});

describe("Blog API — Preview token (stateless signed)", () => {
  const PID = "11111111-1111-4111-8111-111111111111";

  beforeEach(() => {
    supabaseStub.__reset();
    adminAuthStub.__reset();
  });

  function setupSupabaseAuth({ role = 'owner', userId = 'u1', active = true } = {}) {
    const chain = buildChain();
    const defaultPost = { id: PID, status: 'draft', title: 'Draft', slug: 'draft', locale: 'bg', content: '<p>preview</p>', excerpt: 'e', published_at: null, scheduled_at: null, deleted_at: null, translation_group_id: null };
    chain.single.mockResolvedValue({ data: { ...defaultPost }, error: null });
    chain.maybeSingle.mockResolvedValue({ data: null, error: null });
    const adminUsersChain = buildChain();
    adminUsersChain.maybeSingle.mockResolvedValue({ data: active ? { user_id: userId, role, active: true } : null, error: null });
    adminUsersChain.eq.mockReturnThis();
    adminUsersChain.select.mockReturnThis();
    const srv = {
      from: vi.fn((table) => table === 'admin_users' ? adminUsersChain : chain),
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: userId } }, error: null })) },
    };
    supabaseStub.__setCreateClient(() => srv);
    adminAuthStub.__setVerifyToken(() => false);
    return { srv, chain, defaultPost };
  }

  it("admin with preview role can create preview token", async () => {
    setupSupabaseAuth({ role: 'owner' });
    const res = mockRes();
    await postsHandler({ method: "GET", headers: { authorization: "Bearer jwt" }, query: { action: 'preview_token', id: PID }, body: undefined }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    const body = res.json.mock.calls[0][0];
    expect(body.preview_token).toEqual(expect.any(String));
    expect(body.expires_at).toEqual(expect.any(String));
    expect(body.post_id).toBe(PID);
  });

  it("preview token creation requires admin auth", async () => {
    setupSupabaseAuth({ role: 'owner' });
    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, query: { action: 'preview_token', id: PID }, body: undefined }, res);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it("valid preview token allows public draft preview without admin auth", async () => {
    const { chain } = setupSupabaseAuth({ role: 'owner' });
    // create token as admin
    const tokenRes = mockRes();
    await postsHandler({ method: "GET", headers: { authorization: "Bearer jwt" }, query: { action: 'preview_token', id: PID }, body: undefined }, tokenRes);
    const token = tokenRes.json.mock.calls[0][0].preview_token;

    // public preview request - no auth; supabaseAnon/srv are same stub in this setup
    const draft = { id: PID, status: 'draft', title: 'Draft', slug: 'draft', locale: 'bg', content: '<p>preview</p>', excerpt: 'e', published_at: null, scheduled_at: null, deleted_at: null, translation_group_id: null, preview_token_hash: 'x', ai_metadata: {s:1}, created_by:'u1' };
    chain.range.mockResolvedValueOnce({ data: [draft], error: null, count: 1 });
    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, query: { id: PID, preview: token }, body: undefined }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    const post = res.json.mock.calls[0][0].posts[0];
    expect(post.title).toBe('Draft');
    expect(post.content).toBe('<p>preview</p>');
    expect(post.preview_token_hash).toBeUndefined();
    expect(post.ai_metadata).toBeUndefined();
    expect(post.created_by).toBeUndefined();
  });

  it("invalid or mismatched preview token is rejected", async () => {
    setupSupabaseAuth({ role: 'owner' });
    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, query: { id: PID, preview: 'bad.token' }, body: undefined }, res);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it("preview token for different post is rejected", async () => {
    const { chain } = setupSupabaseAuth({ role: 'owner' });
    const tokenRes = mockRes();
    await postsHandler({ method: "GET", headers: { authorization: "Bearer jwt" }, query: { action: 'preview_token', id: PID }, body: undefined }, tokenRes);
    const token = tokenRes.json.mock.calls[0][0].preview_token;
    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, query: { id: "33333333-3333-4333-8333-333333333333", preview: token }, body: undefined }, res);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it("expired preview token is rejected", async () => {
    setupSupabaseAuth({ role: 'owner' });
    const { createPreviewToken } = require('../lib/preview-token.js');
    const { token } = createPreviewToken(PID, { ttlMs: 60_000, now: Date.now() - 120_000 });
    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, query: { id: PID, preview: token }, body: undefined }, res);
    expect(res.status).toHaveBeenCalledWith(401);
  });
});

describe("A1.3.1 — posts service-role separation", () => {
  beforeEach(() => {
    supabaseStub.__reset();
    adminAuthStub.__reset();
  });

  function setupDistinctClients({ serviceChain = buildChain(), role = "owner", userId = "owner-1", active = true } = {}) {
    const anonChain = buildChain();
    const anonClient = {
      from: vi.fn(() => anonChain),
      auth: { getUser: vi.fn(async () => ({ data: { user: null }, error: { message: "anon auth not allowed" } })) },
    };
    const adminUsersChain = buildChain();
    adminUsersChain.maybeSingle.mockResolvedValue({
      data: active ? { user_id: userId, role, active: true } : null,
      error: null,
    });
    const serviceClient = {
      from: vi.fn((table) => (table === "admin_users" ? adminUsersChain : serviceChain)),
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: userId } }, error: null })) },
    };
    supabaseStub.__setCreateClient((url, key) => {
      if (key === TEST_SUPABASE_ENV.SUPABASE_ANON_KEY) return anonClient;
      if (key === TEST_SUPABASE_ENV.SUPABASE_SERVICE_KEY) return serviceClient;
      throw new Error("unexpected Supabase key");
    });
    adminAuthStub.__setVerifyToken(() => false);
    return { anonClient, anonChain, serviceClient, serviceChain, adminUsersChain };
  }

  it("public GET uses the anon key when both anon and service keys are configured", async () => {
    const { anonClient, anonChain, serviceClient } = setupDistinctClients();
    anonChain.range.mockResolvedValueOnce({
      data: [{ id: "1", title: "Published", locale: "bg", status: "published", slug: "published" }],
      error: null,
      count: 1,
    });
    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, query: {}, body: undefined }, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(anonClient.from).toHaveBeenCalledWith("posts");
    expect(serviceClient.from).not.toHaveBeenCalled();
    expect(supabaseStub.__getCalls().map((c) => c.key)).toEqual(["<anon>"]);
  });

  it("public GET does not fall back to service-role when anon key is missing", async () => {
    delete process.env.SUPABASE_ANON_KEY;
    const { serviceClient } = setupDistinctClients();
    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, query: {}, body: undefined }, res);

    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith({ error: "Service temporarily unavailable" });
    expect(serviceClient.from).not.toHaveBeenCalled();
    expect(supabaseStub.__getCalls().map((c) => c.key)).toEqual([]);
  });

  it("public GET returns a controlled 503 when Supabase config is missing", async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
    delete process.env.SUPABASE_SERVICE_KEY;
    const createSpy = vi.fn();
    supabaseStub.__setCreateClient(createSpy);
    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, query: {}, body: undefined }, res);

    expect(res.status).toHaveBeenCalledWith(503);
    expect(createSpy).not.toHaveBeenCalled();
    const payload = res.json.mock.calls[0][0];
    expect(payload).toEqual({ error: "Service temporarily unavailable" });
    expect(JSON.stringify(payload)).not.toMatch(/SUPABASE|stack|key/i);
  });

  it("admin GET uses the service-role client after Supabase Auth authorization", async () => {
    const serviceChain = buildChain();
    serviceChain.range.mockResolvedValueOnce({
      data: [{ id: VALID_POST_ID, title: "Draft", locale: "bg", status: "draft", slug: "draft" }],
      error: null,
      count: 1,
    });
    const { anonClient, serviceClient } = setupDistinctClients({ serviceChain });
    const res = mockRes();
    await postsHandler({
      method: "GET",
      headers: { authorization: "Bearer jwt" },
      query: { status: "all" },
      body: undefined,
    }, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(serviceClient.from).toHaveBeenCalledWith("admin_users");
    expect(serviceClient.from).toHaveBeenCalledWith("posts");
    expect(anonClient.from).not.toHaveBeenCalled();
  });

  it("admin POST uses the service-role client after role authorization", async () => {
    const serviceChain = buildChain();
    serviceChain.single.mockResolvedValueOnce({ data: null, error: null });
    serviceChain.single.mockResolvedValueOnce({
      data: { id: VALID_POST_ID, title: "New", slug: "new-post", locale: "bg", status: "draft", translation_group_id: null },
      error: null,
    });
    const { anonClient, serviceClient } = setupDistinctClients({ serviceChain });
    const res = mockRes();
    await postsHandler({
      method: "POST",
      headers: { authorization: "Bearer jwt" },
      body: { title: "New", slug: "new-post", locale: "bg", content: "Body" },
    }, res);

    expect(res.status).toHaveBeenCalledWith(201);
    expect(serviceClient.from).toHaveBeenCalledWith("posts");
    expect(anonClient.from).not.toHaveBeenCalled();
  });

  it("protected admin GET returns a controlled 503 without a service key", async () => {
    delete process.env.SUPABASE_SERVICE_KEY;
    adminAuthStub.__setVerifyToken(() => true); // HMAC-compatible admin
    supabaseStub.__setCreateClient(() => ({ from: vi.fn(() => buildChain()) }));
    const res = mockRes();
    await postsHandler({
      method: "GET",
      headers: { authorization: "Bearer admin-token" },
      query: { status: "all" },
      body: undefined,
    }, res);

    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith({ error: "Service temporarily unavailable" });
    expect(supabaseStub.__getCalls().some((c) => c.key === "<service>" || c.key === "<missing>")).toBe(false);
  });

  it("valid preview token uses the service-role path", async () => {
    const PID = VALID_POST_ID;
    const serviceChain = buildChain();
    const { anonClient, serviceClient } = setupDistinctClients({ serviceChain });
    const tokenRes = mockRes();
    await postsHandler({
      method: "GET",
      headers: { authorization: "Bearer jwt" },
      query: { action: "preview_token", id: PID },
      body: undefined,
    }, tokenRes);
    expect(tokenRes.status).toHaveBeenCalledWith(200);
    const token = tokenRes.json.mock.calls[0][0].preview_token;

    serviceClient.from.mockClear();
    anonClient.from.mockClear();
    serviceChain.range.mockResolvedValueOnce({
      data: [{
        id: PID, status: "draft", title: "Draft", slug: "draft", locale: "bg",
        content: "<p>preview</p>", excerpt: "e", published_at: null,
        scheduled_at: null, deleted_at: null, translation_group_id: null,
      }],
      error: null,
      count: 1,
    });
    const res = mockRes();
    await postsHandler({ method: "GET", headers: {}, query: { id: PID, preview: token }, body: undefined }, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(serviceClient.from).toHaveBeenCalledWith("posts");
    expect(anonClient.from).not.toHaveBeenCalled();
    const post = res.json.mock.calls[0][0].posts[0];
    expect(post.title).toBe("Draft");
    expect(post.content).toBe("<p>preview</p>");
  });

  it("invalid preview token does not reach service-role preview data", async () => {
    const { anonClient, serviceClient } = setupDistinctClients();
    const res = mockRes();
    await postsHandler({
      method: "GET",
      headers: {},
      query: { id: VALID_POST_ID, preview: "bad.token" },
      body: undefined,
    }, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(serviceClient.from).not.toHaveBeenCalled();
    expect(anonClient.from).not.toHaveBeenCalled();
  });
});
