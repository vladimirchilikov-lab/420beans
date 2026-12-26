// Node-only hardening tests for api/posts.js (no Cloudflare workers pool).
const test = require('node:test');
const assert = require('node:assert/strict');
const setup = require('./__stubs/setup-module-load.cjs');
const supabaseStub = require('./__stubs/supabase-js.js');
const adminAuthStub = require('./__stubs/admin-auth.js');

const postsHandler = require('../api/posts.js');

// TEST-ONLY fake values; @supabase/supabase-js is stubbed during this run.
process.env.SUPABASE_URL = 'https://test.supabase.co';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
process.env.SUPABASE_SERVICE_KEY = 'test-service-key';

function res() {
  return {
    statusCode: 200, headers: {}, body: null,
    setHeader(k,v) { this.headers[k.toLowerCase()] = String(v); return this; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    end() { return this; },
  };
}
function chain(singleData = {id:'11111111-1111-1111-1111-111111111111',status:'draft',published_at:null,locale:'bg',translation_group_id:null}) {
  const queue = Array.isArray(singleData) ? singleData : [singleData, singleData];
  let singleCount = 0;
  const c = {
    __updated: null,
    select(){return c}, eq(){return c}, order(){return c}, limit(){return c}, range: async()=>({data:[],error:null,count:0}),
    insert(v){c.insertValue=v;return c}, update(v){c.updateValue=v; c.__updated=v; return c}, delete(){return c}, is(){return c}, not(){return c},
    maybeSingle: async()=> (c.__updated ? { data: { id: queue[0] && queue[0].id || '11111111-1111-1111-1111-111111111111' }, error: null } : { data: null, error: null }),
    single: async()=>({data:queue[Math.min(singleCount++, queue.length - 1)],error:null}),
  };
  return c;
}
function setClient(c) {
  // Verified Supabase Auth owner (TEST stub only; no network/real user).
  const adminUsers = {
    select(){ return this; }, eq(){ return this; },
    maybeSingle: async () => ({ data: { user_id: 'owner-1', role: 'owner', active: true }, error: null }),
  };
  supabaseStub.__setCreateClient(() => ({
    from(table) { return table === 'admin_users' ? adminUsers : c; },
    auth: { getUser: async () => ({ data: { user: { id: 'owner-1' } }, error: null }) },
  }));
  adminAuthStub.__setVerifyToken(() => false);
}
function auth(valid=true) { adminAuthStub.__setVerifyToken(()=>valid); }

test('public GET sets UTF-8 JSON and applies rate limit', async () => {
  const c = chain(); setClient(c); auth(false);
  setup.__rateLimit.__setRateLimit(()=>({allowed:false,retryAfterSec:15,remaining:0}));
  const r = res();
  await postsHandler({method:'GET',headers:{},query:{},body:undefined},r);
  assert.equal(r.statusCode,429);
  assert.equal(r.headers['retry-after'],'15');
  assert.equal(r.headers['content-type'],'application/json; charset=utf-8');
  setup.__rateLimit.__resetRateLimit();
});

test('POST rejects XSS payloads and unsafe image URLs', async () => {
  const c = chain(); setClient(c); auth(true);
  const r = res();
  await postsHandler({method:'POST',headers:{authorization:'Bearer t'},query:{},body:{
    title:'<script>alert(1)</script>Bad',slug:'bad-slug',locale:'bg',content:'ok',
    cover_image_url:'javascript:alert(1)',
  }},r);
  assert.equal(r.statusCode,400);
  assert.match(r.body.error,/unsafe|invalid/i);
});

test('POST sanitizes rich content', async () => {
  const c = chain([null, {id:'11111111-1111-1111-1111-111111111111',status:'draft',locale:'bg',translation_group_id:null}]); setClient(c); auth(true);
  const r = res();
  await postsHandler({method:'POST',headers:{authorization:'Bearer t'},query:{},body:{
    title:'Good title',slug:'good-slug',locale:'bg',content:'<p onclick="x()">Hello</p><script>alert(1)</script>',
  }},r);
  assert.equal(r.statusCode,201);
  assert.ok(!String(c.insertValue.content).includes('<script'));
  assert.ok(!String(c.insertValue.content).includes('onclick'));
});

test('PUT returns 409 when conditional update detects concurrent state change (A1-05)', async () => {
  const c = chain();
  c.maybeSingle = async () => ({ data: null, error: null }); // no row matched
  c.update = (v) => { c.updateValue = v; c.__updated = v; return c; };
  setClient(c); auth(true);
  const r = res();
  await postsHandler({method:'PUT',headers:{authorization:'Bearer t'},query:{id:'11111111-1111-1111-1111-111111111111'},body:{
    title:'Good title',content:'ok',
  }},r);
  assert.equal(r.statusCode, 409);
});

test('PUT rejects dangerous title and sanitizes rich content', async () => {
  const c = chain(); setClient(c); auth(true);
  const r1 = res();
  await postsHandler({method:'PUT',headers:{authorization:'Bearer t'},query:{id:'11111111-1111-1111-1111-111111111111'},body:{
    title:'<iframe>evil</iframe>Good',content:'ok',
  }},r1);
  assert.equal(r1.statusCode,400);

  const c2 = chain(); setClient(c2); auth(true);
  const r2 = res();
  await postsHandler({method:'PUT',headers:{authorization:'Bearer t'},query:{id:'11111111-1111-1111-1111-111111111111'},body:{
    title:'Good title',content:'<p onclick="x()">Body</p><script>alert(1)</script>',
  }},r2);
  assert.equal(r2.statusCode,200);
  assert.ok(!String(c2.updateValue.content).includes('<script'));
  assert.ok(!String(c2.updateValue.content).includes('onclick'));
});
