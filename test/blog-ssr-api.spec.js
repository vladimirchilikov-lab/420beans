import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
require("./__stubs/setup-module-load.cjs");
const postsHandler = require("../api/posts.js");
const supabaseStub = require("./__stubs/supabase-js.js");
const adminAuthStub = require("./__stubs/admin-auth.js");

const ORIGINAL_ENV = process.env;
const TEST_ENV = {
  SUPABASE_URL: "https://test.supabase.co",
  SUPABASE_ANON_KEY: "test-anon-key",
  SUPABASE_SERVICE_KEY: "test-service-key",
};

function makeClient(articleData, relatedData = [], translationData = []) {
  let calls = 0;
  return {
    from: vi.fn(() => {
      calls++;
      const callNo = calls;
      return {
        select() { return this; },
        eq() { return this; },
        is() { return this; },
        order() { return this; },
        limit() {
          if (callNo === 1) return Promise.resolve({ data: articleData ? [articleData] : [], error: null });
          return Promise.resolve({ data: relatedData, error: null });
        },
        then(resolve, reject) { return Promise.resolve({ data: translationData, error: null }).then(resolve, reject); },
      };
    }),
  };
}

function mockRenderRes() {
  return {
    setHeader: vi.fn(),
    status: vi.fn().mockReturnThis(),
    send: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    statusCode: 200,
  };
}

const VALID_PUBLISHED = {
  id: "1", title: "T", slug: "x", locale: "bg", status: "published",
  content: "текст", excerpt: "е", published_at: "2026-11-26T10:00:00Z",
};

describe("SSR render=html — API status codes", () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV, ...TEST_ENV };
    supabaseStub.__reset();
    adminAuthStub.__reset();
  });
  afterEach(() => { process.env = ORIGINAL_ENV; });

  it("returns real HTTP 404 with noindex for a nonexistent article", async () => {
    supabaseStub.__setCreateClient(() => makeClient(null));
    const req = { method: "GET", headers: {}, query: { render: "html", slug: "nope", locale: "bg" } };
    const res = mockRenderRes();
    await postsHandler(req, res);

    expect(res.status).toHaveBeenCalledWith(404);
    const body = res.send.mock.calls[0][0];
    expect(body).toContain('name="robots" content="noindex, nofollow"');
    expect(body).toContain("Статията не е намерена");
    expect(res.setHeader).toHaveBeenCalledWith("Content-Type", "text/html; charset=utf-8");
  });

  it("returns 404 (not 200) for draft / archived / soft-deleted articles", async () => {
    for (const status of ["draft", "archived"]) {
      supabaseStub.__reset();
      supabaseStub.__setCreateClient(() => makeClient({ ...VALID_PUBLISHED, status }));
      const res = mockRenderRes();
      await postsHandler({ method: "GET", headers: {}, query: { render: "html", slug: "x" } }, res);
      expect(res.status, status).toHaveBeenCalledWith(404);
      expect(res.status, status).not.toHaveBeenCalledWith(200);
    }
    // soft-deleted + published can't happen in practice (query filters), but app-level check rejects it
    supabaseStub.__reset();
    supabaseStub.__setCreateClient(() => makeClient({ ...VALID_PUBLISHED, deleted_at: "2026-01-01T00:00:00Z" }));
    const res = mockRenderRes();
    await postsHandler({ method: "GET", headers: {}, query: { render: "html", slug: "x" } }, res);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it("returns real HTTP 200 + rendered HTML for a published article, correctly escaped", async () => {
    const nasty = '<script>alert(1)</script>';
    supabaseStub.__setCreateClient(() => makeClient({ ...VALID_PUBLISHED, title: nasty, content: nasty }));
    const res = mockRenderRes();
    await postsHandler({ method: "GET", headers: {}, query: { render: "html", slug: "x" } }, res);

    expect(res.status).toHaveBeenCalledWith(200);
    const body = res.send.mock.calls[0][0];
    expect(body).not.toContain("<script>alert(1)</script>");
    expect(body).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(res.setHeader).toHaveBeenCalledWith("Content-Type", "text/html; charset=utf-8");
  });

  it("empty slug → 404", async () => {
    supabaseStub.__setCreateClient(() => makeClient(VALID_PUBLISHED));
    const res = mockRenderRes();
    await postsHandler({ method: "GET", headers: {}, query: { render: "html", slug: "  " } }, res);
    expect(res.status).toHaveBeenCalledWith(404);
  });
});

describe("A1.3.1 — SSR service-role separation", () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV, ...TEST_ENV };
    supabaseStub.__reset();
    adminAuthStub.__reset();
  });
  afterEach(() => { process.env = ORIGINAL_ENV; });

  it("SSR uses the anon key when both anon and service keys are configured", async () => {
    const anonClient = makeClient(VALID_PUBLISHED);
    const serviceClient = { from: vi.fn(() => makeClient(VALID_PUBLISHED)) };
    supabaseStub.__setCreateClient((url, key) => {
      if (key === TEST_ENV.SUPABASE_ANON_KEY) return anonClient;
      if (key === TEST_ENV.SUPABASE_SERVICE_KEY) return serviceClient;
      throw new Error("unexpected Supabase key");
    });
    const res = mockRenderRes();
    await postsHandler({ method: "GET", headers: {}, query: { render: "html", slug: "x" } }, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(anonClient.from).toHaveBeenCalledWith("posts");
    expect(serviceClient.from).not.toHaveBeenCalled();
    expect(supabaseStub.__getCalls().map((c) => c.key)).toEqual(["<anon>"]);
  });

  it("SSR does not use service-role when the anon key is missing", async () => {
    delete process.env.SUPABASE_ANON_KEY;
    const serviceClient = { from: vi.fn(() => makeClient(VALID_PUBLISHED)) };
    const createSpy = vi.fn(() => serviceClient);
    supabaseStub.__setCreateClient(createSpy);
    const res = mockRenderRes();
    await postsHandler({ method: "GET", headers: {}, query: { render: "html", slug: "x" } }, res);

    expect(res.status).toHaveBeenCalledWith(503);
    expect(serviceClient.from).not.toHaveBeenCalled();
    expect(createSpy).not.toHaveBeenCalled();
    expect(res.send.mock.calls[0][0]).not.toMatch(/SUPABASE|stack|service.?key/i);
  });

  it("SSR returns a controlled 503 when Supabase config is missing", async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
    delete process.env.SUPABASE_SERVICE_KEY;
    const createSpy = vi.fn();
    supabaseStub.__setCreateClient(createSpy);
    const res = mockRenderRes();
    await postsHandler({ method: "GET", headers: {}, query: { render: "html", slug: "x" } }, res);

    expect(res.status).toHaveBeenCalledWith(503);
    expect(createSpy).not.toHaveBeenCalled();
    expect(res.send).toHaveBeenCalledWith("Service temporarily unavailable");
  });
});
