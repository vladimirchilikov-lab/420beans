// TEST-ONLY admin-auth stub (CommonJS Module._load). No production use. No vitest import (CJS).
let __valid = true;
let __calls = [];

let __verifyTokenFn = null;
function verifyToken(token) { __calls.push(token); if (__verifyTokenFn) return __verifyTokenFn(token); return __valid; }

module.exports = {
  isConfigured() { return !!process.env.ADMIN_PASSWORD; },
  checkPassword() { return true; },
  createToken() { return "test-token"; },
  verifyToken,
  __setVerifyToken(fn) { __verifyTokenFn = fn; },
  bearer(req) { return (req && req.headers && req.headers.authorization || "").replace(/^Bearer\s+/i, ""); },
  parseBody(req) { return (req && req.body) || {}; },
  __setValid(v) { __valid = v; },
  __getCalls() { return __calls; },
  __reset() { __valid = true; __calls = []; __verifyTokenFn = null; },
};
