// TEST-ONLY Supabase stub. NOT used by production. No real client, no network, no credentials.
let __calls = [];
let __client = null;

function defaultChain() {
  const chain = {
    select() { return chain; }, eq() { return chain; }, neq() { return chain; }, in() { return chain; },
    order() { return chain; }, range() { return Promise.resolve({ data: [], error: null, count: 0 }); },
    limit() { return chain; }, insert() { return chain; }, update() { return chain; }, delete() { return chain; },
    is() { return chain; }, or() { return chain; }, not() { return chain; },
    single() { return Promise.resolve({ data: null, error: null }); },
    maybeSingle() { return Promise.resolve({ data: null, error: null }); },
  };
  return chain;
}

let __overrideCreateClient = null;
function classifyKey(key) {
  if (!key) return "<missing>";
  const anon = process.env.SUPABASE_ANON_KEY || "";
  const service = process.env.SUPABASE_SERVICE_KEY || "";
  if (anon && service && key === anon && key === service) return "<anon+service>";
  if (anon && key === anon) return "<anon>";
  if (service && key === service) return "<service>";
  return "<other>";
}
function createClient(url, key, options) {
  __calls.push({ url, key: classifyKey(key), options });
  if (__overrideCreateClient) return __overrideCreateClient(url, key, options);
  if (__client) return __client;
  return { from: () => defaultChain() };
}

module.exports = {
  createClient,
  __calls,
  __getCalls() { return __calls; },
  __setMockClient(c) { __client = c; },
  __setCreateClient(fn) { __overrideCreateClient = fn; },
  __reset() { __calls = []; __client = null; __overrideCreateClient = null; },
  __defaultChain: defaultChain,
};
