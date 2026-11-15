// Syntax-checks every script and the plugin code. Run with: npm run check
import { spawnSync } from 'child_process';
import fs from 'fs'; import path from 'path';

const skip = new Set(['node_modules', 'out', 'batches', 'private', '.git', '.backflow', '.superpowers']);
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skip.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(mjs|js)$/.test(e.name)) files.push(p);
  }
})('.');

// script bodies sent through the Figma MCP: top-level await and return, so they are compiled as a function body
const bodies = new Set([path.join('claude', 'place.js')]);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

let bad = 0;
for (const f of files) {
  if (bodies.has(f)) {
    try { new AsyncFunction('figma', 'INPUT', fs.readFileSync(f, 'utf8')); } catch (e) { bad++; console.error('FAIL', f, e.message); }
    continue;
  }
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) { bad++; console.error('FAIL', f, '\n' + r.stderr); }
}
for (const f of ['plugin/manifest.json', 'plugin/verify/manifest.json', 'plugin-lift/manifest.json', 'plugin-tokens/manifest.json', 'plugin-components/manifest.json', 'package.json', 'backflow.config.example.json', 'batches.example/example.json']) {
  try { JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { bad++; console.error('BAD JSON', f, e.message); }
}
{ // the merged plugin bundle must match its sources
  const r = spawnSync(process.execPath, ['scripts/build-lift.mjs', '--check'], { encoding: 'utf8' });
  if (r.status !== 0) { bad++; console.error(r.stderr || r.stdout); }
}
console.log(`${files.length} scripts checked, ${bad} problem(s)`);
process.exit(bad ? 1 : 0);
