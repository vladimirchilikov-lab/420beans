// TEST-ONLY: patch Node CommonJS module loader to isolate @supabase/supabase-js
// and ../lib/admin-auth. Installed before api/posts.js is loaded. Restores on exit.
const Module = require("module");
const path = require("path");

const SUPABASE_STUB = require(path.join(__dirname, "supabase-js.js"));
const ADMIN_AUTH_STUB = require(path.join(__dirname, "admin-auth.js"));
const STRIPE_STUB = require(path.join(__dirname, "stripe.js"));

const SUPABASE_TARGET = "@supabase/supabase-js";
const originalLoad = Module._load;

let __interceptCount = 0;

function isAdminAuthRequest(request) {
  if (typeof request !== "string") return false;
  const r = request.replace(/\\/g, "/");
  return r === "../lib/admin-auth" || r.endsWith("/lib/admin-auth") || r.endsWith("lib/admin-auth") || r.endsWith("/admin-auth") || r === "admin-auth";
}

function isRateLimitRequest(request) {
  if (typeof request !== "string") return false;
  const r = request.replace(/\\/g, "/");
  return r === "../lib/rate-limit" || r.endsWith("/lib/rate-limit") || r.endsWith("lib/rate-limit");
}

let __rateLimitFn = () => ({ allowed: true, remaining: 100, retryAfterSec: 0 });
const RATE_LIMIT_STUB = {
  rateLimit(...args) { return __rateLimitFn(...args); },
  __setRateLimit(fn) { __rateLimitFn = fn; },
  __resetRateLimit() { __rateLimitFn = () => ({ allowed: true, remaining: 100, retryAfterSec: 0 }); },
};

function patchedLoad(request, parent, isMain) {
  if (request === SUPABASE_TARGET) { __interceptCount += 1; return SUPABASE_STUB; }
  if (request === 'stripe') { return STRIPE_STUB; }
  if (isAdminAuthRequest(request)) { return ADMIN_AUTH_STUB; }
  if (isRateLimitRequest(request)) { return RATE_LIMIT_STUB; }
  return originalLoad.apply(this, arguments);
}

if (!Module._load.__sprint12bPatched) {
  Module._load = patchedLoad;
  Module._load.__sprint12bPatched = true;
}

module.exports = {
  __getInterceptCount() { return __interceptCount; },
  __resetInterceptCount() { __interceptCount = 0; },
  __restore() { Module._load = originalLoad; },
  __originalLoad: originalLoad,
  __stub: SUPABASE_STUB,
  __adminAuth: ADMIN_AUTH_STUB,
  __rateLimit: RATE_LIMIT_STUB,
  __stripe: STRIPE_STUB,
  __pid: process.pid,
};

process.on("exit", () => { Module._load = originalLoad; });
