import { describe, it, expect, beforeEach, vi } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
require("./__stubs/setup-module-load.cjs");
const postsHandler = require("../api/posts.js");
const supabaseStub = require("./__stubs/supabase-js.js");
const adminAuthStub = require("./__stubs/admin-auth.js");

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
    supabaseStub.__reset();
    adminAuthStub.__reset();
  });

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
