#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
function read(rel) { return fs.readFileSync(path.join(root, rel), 'utf8'); }
const checks = [];
const ok = (name, cond) => checks.push({name, cond:Boolean(cond)});

const index = read('index.html');
const script = read('script.js');
const i18n = read('i18n.js');
const texts = read('_data/texts.json');
const apiAdmin = read('api/admin.js');
const apiContent = read('api/content.js');

ok('index.html charset UTF-8', /charset=["']?utf-8/i.test(index));
ok('storefront has BG label', index.includes('БГ'));
ok('storefront has corrected BG eyebrow text', index.includes('Специално Кафе') || texts.includes('Специално Кафе') || i18n.includes('Специално Кафе'));
ok('frontend loads _data/texts.json', script.includes('./_data/texts.json'));
ok('frontend loads /api/content overrides', script.includes('/api/content'));
ok('admin writes site_content via content.save', apiAdmin.includes("case 'content.save'") && apiAdmin.includes('site_content'));
ok('public content endpoint reads site_content', apiContent.includes("from('site_content')"));
ok('api/content declares UTF-8 JSON', apiContent.includes('application/json; charset=utf-8'));
ok('api/admin declares UTF-8 JSON', apiAdmin.includes('application/json; charset=utf-8'));
ok('api/posts declares UTF-8 JSON', read('api/posts.js').includes('application/json; charset=utf-8'));

const failed = checks.filter(c=>!c.cond);
for (const c of checks) console.log(`${c.cond?'PASS':'FAIL'} ${c.name}`);
if (failed.length) process.exit(1);
console.log('Publish-flow smoke checks OK');
