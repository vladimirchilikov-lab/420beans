import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
require("./__stubs/setup-module-load.cjs");
const supabaseStub = require("./__stubs/supabase-js.js");

function mockRes() {
  return { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), end: vi.fn().mockReturnThis() };
}

let handler;
const OLD_ENV = process.env;
let originalFetch;

function mockSupabaseClient(productsResult) {
  return {
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue(productsResult)
    }))
  };
}

function mockFetch(response) {
  return vi.fn().mockResolvedValue(response);
}

describe("Chat API regression", () => {
  beforeEach(() => {
    process.env = { ...OLD_ENV, GEMINI_API_KEY: "test-gemini-key", SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_KEY: "srv-key" };
    delete process.env.SUPABASE_ANON_KEY;
    supabaseStub.__reset();
    originalFetch = global.fetch;
    vi.resetModules();
    handler = require("../api/chat.js");
  });

  afterEach(() => {
    process.env = OLD_ENV;
    global.fetch = originalFetch;
    supabaseStub.__reset();
  });

  it("rejects non-POST with 405 and Allow header", async () => {
    const res = mockRes();
    await handler({ method: "GET", headers: {}, query: {} }, res);
    expect(res.status).toHaveBeenCalledWith(405);
    expect(res.setHeader).toHaveBeenCalledWith("Allow", "POST");
  });

  it("sets Cache-Control no-store", async () => {
    const res = mockRes();
    global.fetch = mockFetch({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: "Hello" }] } }] }) });
    supabaseStub.__setCreateClient(() => mockSupabaseClient({ data: [], error: null }));
    await handler({ method: "POST", headers: {}, body: { messages: [{ role: "user", content: "Hi" }], lang: "en" } }, res);
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
  });

  it("returns 429 when rate limited", async () => {
    const setup = require("./__stubs/setup-module-load.cjs");
    setup.__rateLimit.__setRateLimit(() => ({ allowed: false, remaining: 0, retryAfterSec: 60 }));
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { messages: [{ role: "user", content: "Hi" }], lang: "en" } }, res);
    expect(res.status).toHaveBeenCalledWith(429);
    expect(res.setHeader).toHaveBeenCalledWith("Retry-After", "60");
    setup.__rateLimit.__resetRateLimit();
  });

  it("returns 500 when GEMINI_API_KEY missing", async () => {
    process.env = { ...OLD_ENV, SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_KEY: "srv-key" };
    delete process.env.GEMINI_API_KEY;
    vi.resetModules();
    handler = require("../api/chat.js");
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { messages: [{ role: "user", content: "Hi" }], lang: "en" } }, res);
    expect(res.status).toHaveBeenCalledWith(500);
  });

  it("returns 500 when SUPABASE_URL missing", async () => {
    process.env = { ...OLD_ENV, GEMINI_API_KEY: "key", SUPABASE_SERVICE_KEY: "srv-key" };
    delete process.env.SUPABASE_URL;
    vi.resetModules();
    handler = require("../api/chat.js");
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { messages: [{ role: "user", content: "Hi" }], lang: "en" } }, res);
    expect(res.status).toHaveBeenCalledWith(500);
  });

  it("returns 500 when SUPABASE_SERVICE_KEY missing", async () => {
    process.env = { ...OLD_ENV, GEMINI_API_KEY: "key", SUPABASE_URL: "https://x.supabase.co" };
    delete process.env.SUPABASE_SERVICE_KEY;
    vi.resetModules();
    handler = require("../api/chat.js");
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { messages: [{ role: "user", content: "Hi" }], lang: "en" } }, res);
    expect(res.status).toHaveBeenCalledWith(500);
  });

  it("returns 400 when messages is not an array", async () => {
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { messages: "not-array", lang: "en" } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("returns 400 when messages is empty array", async () => {
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { messages: [], lang: "en" } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("returns 400 when no valid user message", async () => {
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { messages: [{ role: "assistant", content: "Hi" }], lang: "en" } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("returns 400 when last valid message is not from user", async () => {
    const res = mockRes();
    await handler({ method: "POST", headers: {}, body: { messages: [{ role: "user", content: "Hi" }, { role: "assistant", content: "Hello" }], lang: "en" } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it("truncates messages to MAX_MESSAGES", async () => {
    const res = mockRes();
    global.fetch = mockFetch({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: "Reply" }] } }] }) });
    supabaseStub.__setCreateClient(() => mockSupabaseClient({ data: [], error: null }));
    const manyMessages = Array.from({ length: 25 }, (_, i) => ({ role: i % 2 === 0 ? "user" : "assistant", content: `msg ${i}` }));
    manyMessages[24] = { role: "user", content: "final" };
    await handler({ method: "POST", headers: {}, body: { messages: manyMessages, lang: "en" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("truncates long message content to MAX_MESSAGE_LENGTH", async () => {
    const res = mockRes();
    let capturedBody = null;
    global.fetch = vi.fn().mockImplementation(async (url, opts) => {
      capturedBody = JSON.parse(opts.body);
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: "Reply" }] } }] }) };
    });
    supabaseStub.__setCreateClient(() => mockSupabaseClient({ data: [], error: null }));
    const longContent = "x".repeat(5000);
    await handler({ method: "POST", headers: {}, body: { messages: [{ role: "user", content: longContent }], lang: "en" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    const userContent = capturedBody.contents.find(c => c.role === "user").parts[0].text;
    expect(userContent.length).toBe(2000);
  });

  it("returns 502 when Gemini API returns non-ok", async () => {
    const res = mockRes();
    global.fetch = mockFetch({ ok: false, status: 500, text: async () => "Internal error" });
    supabaseStub.__setCreateClient(() => mockSupabaseClient({ data: [], error: null }));
    await handler({ method: "POST", headers: {}, body: { messages: [{ role: "user", content: "Hi" }], lang: "en" } }, res);
    expect(res.status).toHaveBeenCalledWith(502);
  });

  it("returns 502 when Gemini returns empty response", async () => {
    const res = mockRes();
    global.fetch = mockFetch({ ok: true, status: 200, json: async () => ({}) });
    supabaseStub.__setCreateClient(() => mockSupabaseClient({ data: [], error: null }));
    await handler({ method: "POST", headers: {}, body: { messages: [{ role: "user", content: "Hi" }], lang: "en" } }, res);
    expect(res.status).toHaveBeenCalledWith(502);
  });

  it("returns 200 with reply on success", async () => {
    const res = mockRes();
    global.fetch = mockFetch({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: "Здравей!" }] } }] }) });
    supabaseStub.__setCreateClient(() => mockSupabaseClient({ data: [], error: null }));
    await handler({ method: "POST", headers: {}, body: { messages: [{ role: "user", content: "Hi" }], lang: "bg" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.setHeader).toHaveBeenCalledWith("X-Chat-Provider", "gemini");
    expect(res.json.mock.calls[0][0].reply).toBe("Здравей!");
  });

  it("returns 200 with empty catalog when Supabase products error", async () => {
    const res = mockRes();
    global.fetch = mockFetch({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: "Reply" }] } }] }) });
    supabaseStub.__setCreateClient(() => mockSupabaseClient({ data: null, error: { message: "db down" } }));
    await handler({ method: "POST", headers: {}, body: { messages: [{ role: "user", content: "Hi" }], lang: "en" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].reply).toBe("Reply");
  });

  it("builds catalog block from products for system prompt", async () => {
    const res = mockRes();
    let capturedBody = null;
    global.fetch = vi.fn().mockImplementation(async (url, opts) => {
      capturedBody = JSON.parse(opts.body);
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: "Reply" }] } }] }) };
    });
    supabaseStub.__setCreateClient(() => mockSupabaseClient({ data: [{ name: "Чорт АМАС", name_bg: "Чорт АМАС", price: 2000, category: "кафе" }], error: null }));
    await handler({ method: "POST", headers: {}, body: { messages: [{ role: "user", content: "Hi" }], lang: "en" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    const systemInstruction = capturedBody.system_instruction.parts[0].text;
    expect(systemInstruction).toContain("Chort AMAS");
    expect(systemInstruction).toContain("€20.00 for 250 g");
  });

  it("converts BG product names to Latin for EN lang", async () => {
    const res = mockRes();
    let capturedBody = null;
    global.fetch = vi.fn().mockImplementation(async (url, opts) => {
      capturedBody = JSON.parse(opts.body);
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: "Reply" }] } }] }) };
    });
    supabaseStub.__setCreateClient(() => mockSupabaseClient({ data: [{ name: "Чорт АМАС", name_bg: "Чорт АМАС", price: 2000, category: "кафе" }], error: null }));
    await handler({ method: "POST", headers: {}, body: { messages: [{ role: "user", content: "Hi" }], lang: "en" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    const systemInstruction = capturedBody.system_instruction.parts[0].text;
    expect(systemInstruction).toContain("Chort AMAS");
  });

  it("passes system_instruction and contents to Gemini", async () => {
    const res = mockRes();
    let capturedUrl = null;
    let capturedBody = null;
    global.fetch = vi.fn().mockImplementation(async (url, opts) => {
      capturedUrl = url;
      capturedBody = JSON.parse(opts.body);
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: "Reply" }] } }] }) };
    });
    supabaseStub.__setCreateClient(() => mockSupabaseClient({ data: [], error: null }));
    await handler({ method: "POST", headers: {}, body: { messages: [{ role: "user", content: "How are you?" }], lang: "en" } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(capturedUrl).toContain("generativelanguage.googleapis.com");
    expect(capturedUrl).toContain("gemini-3.8-flash");
    expect(capturedUrl).toContain("generateContent");
    expect(capturedBody.system_instruction.parts[0].text).toContain("420 зърна");
    expect(capturedBody.contents[0].role).toBe("user");
    expect(capturedBody.contents[0].parts[0].text).toBe("How are you?");
    expect(capturedBody.generationConfig.maxOutputTokens).toBe(800);
    expect(capturedBody.generationConfig.temperature).toBe(0.5);
  });

  it("handles fetch throw gracefully", async () => {
    const res = mockRes();
    global.fetch = vi.fn().mockRejectedValue(new Error("network down"));
    supabaseStub.__setCreateClient(() => mockSupabaseClient({ data: [], error: null }));
    await handler({ method: "POST", headers: {}, body: { messages: [{ role: "user", content: "Hi" }], lang: "en" } }, res);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});
