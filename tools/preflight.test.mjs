// node --test: preflight.mjs, the check the backflow-sync skill runs before a capture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'preflight.mjs');
function tree(files) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pre-'));
  for (const [f, v] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), JSON.stringify(v)); }
  return d;
}
function run(dir, env = {}) {
  const clean = { ...process.env }; for (const k of ['BACKFLOW_TEST_PASSWORD', 'FIGMA_LIFT_TEST_PASSWORD', 'BACKFLOW_CONFIG', 'FIGMA_LIFT_CONFIG']) delete clean[k];
  const r = spawnSync(process.execPath, [script], { cwd: dir, encoding: 'utf8', env: { ...clean, BACKFLOW_WORKDIR: dir, ...env } });
  return { code: r.status, out: JSON.parse(r.stdout.trim().split('\n').pop()) };
}
const DEAD = 'http://localhost:9'; // nothing listens here
const BATCH = { screens: [{ name: 'A', path: '/' }, { name: 'B', path: '/b' }] };

test('finds the pre-1.0 config name and password variable in workDir', () => {
  const d = tree({ 'app/backflow.sync.json': { workDir: '../tool' }, 'tool/figma-lift.config.json': { baseUrl: DEAD }, 'tool/batches/x/a.json': BATCH });
  const { code, out } = run(path.join(d, 'app'), { FIGMA_LIFT_TEST_PASSWORD: 'x' });
  assert.equal(path.basename(out.configFile), 'figma-lift.config.json');
  assert.equal(out.baseUrl, DEAD); assert.equal(out.passwordSet, true); assert.equal(out.screens, 2);
  assert.equal(out.appReachable, false); assert.equal(out.figmaUrl, null);
  assert.equal(code, 1); assert.deepEqual(out.problems, [`the app does not answer at ${DEAD}`]);
});
test('no config file is not a problem: defaults apply; a missing password is', () => {
  const d = tree({ 'batches/a.json': BATCH });
  const { out } = run(d);
  assert.equal(out.configFile, null); assert.equal(out.baseUrl, 'http://localhost:3000'); assert.equal(out.passwordSet, false);
  assert.ok(out.problems.some((p) => /BACKFLOW_TEST_PASSWORD/.test(p)));
});
test('password in the config file counts, and its value is never printed', () => {
  const d = tree({ 'backflow.config.json': { baseUrl: DEAD, password: 'hunter2-secret' }, 'batches/a.json': BATCH });
  const r = spawnSync(process.execPath, [script], { cwd: d, encoding: 'utf8', env: { ...process.env, BACKFLOW_WORKDIR: d } });
  assert.equal(JSON.parse(r.stdout.trim().split('\n').pop()).passwordSet, true);
  assert.ok(!(r.stdout + r.stderr).includes('hunter2-secret'));
});
test('no batches is a problem', () => {
  const { out } = run(tree({ 'backflow.config.json': { baseUrl: DEAD } }), { BACKFLOW_TEST_PASSWORD: 'x' });
  assert.equal(out.screens, 0); assert.ok(out.problems.some((p) => /no batch files/.test(p)));
});
test('an app that listens on IPv4 only is reachable through "localhost"', async () => {
  const http = await import('node:http'); const { spawn } = await import('node:child_process');
  const server = http.createServer((q, s) => s.end('ok')); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const d = tree({ 'backflow.config.json': { baseUrl: `http://localhost:${server.address().port}` }, 'batches/a.json': BATCH });
  const out = await new Promise((resolve) => { let o = ''; const c = spawn(process.execPath, [script], { cwd: d, env: { ...process.env, BACKFLOW_WORKDIR: d, BACKFLOW_TEST_PASSWORD: 'x' } }); c.stdout.on('data', (b) => { o += b; }); c.on('close', () => resolve(JSON.parse(o.trim().split('\n').pop()))); });
  server.close();
  assert.equal(out.appReachable, true); assert.deepEqual(out.problems, []);
});
