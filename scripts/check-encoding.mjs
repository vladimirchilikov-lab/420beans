#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const EXTS = new Set(['.html','.js','.mjs','.cjs','.css','.json','.yml','.yaml','.xml','.md','.txt','.sql','.svg','.ts','.tsx']);
const SKIP = new Set(['.git','node_modules','.vercel','dist','build','.next']);
const SELF = 'scripts/check-encoding.mjs';
const MOJIBAKE = [
  /\u00C3[\u0080-\u00BF]/g, // Ãx
  /\u00C2[\u00A0-\u00BF]/g, // Âx
  /\u00E2\u20AC[\u0098-\u009D\u2122\u0153\u201C\u201D\u2018\u2019]/g, // â€...
  /\u00E2\u201A\u00AC/g, // â‚¬
  /ï»¿/g,
  /\u0393[\u00F2\u00F6\u00E5][\u00C9\u00C7\u00C6]/g, // ΓòÉ ΓöÇ ΓåÆ style mojibake
  /\u251C./g, /\u2524/g,      // CP437/CP850 mojibake
  /\u0393[\u00F6\u00F2\u00E5\u00F3\u00F8]/g, // Greek-gamma mojibake
  /Ð[\u0080-\u00BF]/g, /Ñ[\u0080-\u00BF]/g, // common Cyrillic mojibake
];

const problems = [];
function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(ent.name)) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p);
    else if (EXTS.has(path.extname(ent.name).toLowerCase())) check(p);
  }
}
function check(p) {
  const b = fs.readFileSync(p);
  const rel = path.relative(root, p).replace(/\\/g, '/');
  if (rel === SELF) return;
  if (b[0]===0xEF && b[1]===0xBB && b[2]===0xBF) problems.push({file:rel,kind:'BOM'});
  let t;
  try { t = new TextDecoder('utf-8', { fatal: true }).decode(b); }
  catch { problems.push({file:rel,kind:'INVALID_UTF8'}); return; }
  if (t.includes('\uFFFD')) problems.push({file:rel,kind:'REPLACEMENT_CHAR'});
  for (const rx of MOJIBAKE) {
    rx.lastIndex = 0;
    const m = t.match(rx);
    if (m) problems.push({file:rel,kind:'MOJIBAKE',sample:m.slice(0,3).join(' ')});
  }
}
walk(root);
if (problems.length) {
  console.error('Encoding check FAILED:');
  for (const p of problems) console.error(` - ${p.kind}: ${p.file}${p.sample?` [${p.sample}]`:''}`);
  process.exit(1);
}
console.log('Encoding check OK');
