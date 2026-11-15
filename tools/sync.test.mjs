// node --test: sync-lib.mjs (screen listing, route matching, batch filtering, export merging). No browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { loadSyncConfig, listScreens, routeMatches, filterBatch, mergeExports, planCapture } from '../sync-lib.mjs';

function tree(files) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-'));
  for (const [f, v] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), typeof v === 'string' ? v : JSON.stringify(v)); }
  return d;
}
test('routeMatches', () => {
  assert.ok(routeMatches('/dashboard', '/dashboard/'));
  assert.ok(routeMatches('/dashboard', '/dashboard?tab=x'));
  assert.ok(routeMatches('/coach/clients/[id]', '/coach/clients/42'));
  assert.ok(routeMatches('/coach/clients/:id', '/coach/clients/42'));
  assert.ok(!routeMatches('/coach/clients/[id]', '/coach/clients/42/plan'));
  assert.ok(routeMatches('/docs/[...slug]', '/docs/a/b'));
  assert.ok(!routeMatches('/docs/[...slug]', '/docs'));
  assert.ok(routeMatches('/docs/[[...slug]]', '/docs'));
  assert.ok(routeMatches('/(app)/dashboard', '/dashboard'));
  assert.ok(routeMatches('/', '/'));
  assert.ok(!routeMatches('/dash', '/dashboard'));
});
test('listScreens walks folders, skips underscore files, reports duplicates', () => {
  const d = tree({
    'batches/athlete/a.json': { width: 390, height: 844, screens: [{ name: 'A / Home', path: '/dashboard' }, { path: '/profile' }] },
    'batches/athlete/_pipeline.json': { steps: [{ batch: 'a.json' }] },
    'batches/athlete/_setup/x.json': { screens: [{ name: 'no', path: '/' }] },
    'batches/coach/b.json': { width: 1280, height: 800, screens: [{ name: 'A / Home', path: '/coach' }] },
    'batches/notes.json': { hello: 1 },
  });
  const r = listScreens(path.join(d, 'batches'));
  assert.deepEqual(r.screens.map((s) => [s.name, s.path, s.dir, s.batch, s.width]), [['A / Home', '/dashboard', 'athlete', 'a', 390], ['/profile', '/profile', 'athlete', 'a', 390], ['A / Home', '/coach', 'coach', 'b', 1280]]);
  assert.deepEqual(r.duplicates, ['A / Home']);
});
test('loadSyncConfig: defaults and workDir', () => {
  const d = tree({ 'backflow.sync.json': { workDir: '../tool', watch: ['src/**'] } });
  const c = loadSyncConfig(d);
  assert.equal(c.workDirAbs, path.resolve(d, '../tool'));
  assert.equal(c.batchesDirAbs, path.resolve(d, '../tool', 'batches'));
  assert.equal(c.when, 'auto');
  assert.deepEqual(loadSyncConfig(tree({})).watch, []);
});
test('filterBatch keeps batch fields and only the named screens', () => {
  const b = { phone: 'p', width: 390, screens: [{ name: 'A', path: '/a' }, { name: 'B', path: '/b' }, { path: '/c' }] };
  const f = filterBatch(b, new Set(['B', '/c']));
  assert.deepEqual(f.screens.map((s) => s.name || s.path), ['B', '/c']);
  assert.equal(f.phone, 'p'); assert.equal(b.screens.length, 3);
});
test('mergeExports renames colliding asset ids everywhere they are used', () => {
  const d = tree({
    'x.figma.json': { figmaLift: 1, name: 'x', frames: [{ name: 'X', asset: 'a0', children: [{ layers: [{ asset: 'a0' }] }] }], assets: { a0: 'IMG-X' } },
    'y.figma.json': { figmaLift: 1, name: 'y', frames: [{ name: 'Y', children: [{ asset: 'a0' }] }], assets: { a0: 'IMG-Y' } },
    'z.figma.json': { figmaLift: 1, name: 'z', frames: [{ name: 'Z' }] },
  });
  const m = mergeExports(['x', 'y', 'z'].map((n) => path.join(d, n + '.figma.json')), 'Backflow sync T');
  assert.equal(m.name, 'Backflow sync T'); assert.equal(m.figmaLift, 1);
  assert.deepEqual(m.frames.map((f) => f.name), ['X', 'Y', 'Z']);
  assert.equal(m.assets[m.frames[0].asset], 'IMG-X');
  assert.equal(m.assets[m.frames[0].children[0].layers[0].asset], 'IMG-X');
  assert.equal(m.assets[m.frames[1].children[0].asset], 'IMG-Y');
  assert.equal(Object.keys(m.assets).length, 2);
});
test('mergeExports without assets leaves the key out', () => {
  const d = tree({ 'z.figma.json': { figmaLift: 1, frames: [{ name: 'Z' }] } });
  assert.ok(!('assets' in mergeExports([path.join(d, 'z.figma.json')], 'n')));
});
test('planCapture runs a batch under the manifest that lists it, even from another folder', () => {
  const d = tree({
    'batches/athlete/_pipeline.json': { preflight: ['pre'], finally: ['fin'], steps: [
      { batch: 'a.json', retries: 1, onlyIfMissing: true },
      { batch: 'b.json' },
      { batch: '../auth/otp.json', before: ['otp on'], after: ['otp off'] }] },
    'batches/athlete/a.json': { screens: [] }, 'batches/athlete/b.json': { screens: [] },
    'batches/auth/otp.json': { screens: [] }, 'batches/auth/login.json': { screens: [] },
    'batches/coach/c.json': { screens: [] },
  });
  const B = path.join(d, 'batches'); const f = (p) => path.join(B, p);
  const groups = planCapture(B, [f('auth/otp.json'), f('athlete/a.json'), f('auth/login.json'), f('coach/c.json')]);
  const byDir = Object.fromEntries(groups.map((g) => [path.basename(g.batchDir), g.manifest]));
  assert.deepEqual(Object.keys(byDir).sort(), ['athlete', 'auth', 'coach']);
  assert.deepEqual(byDir.athlete.steps, [{ batch: 'a.json', retries: 1 }, { batch: '../auth/otp.json', before: ['otp on'], after: ['otp off'] }]);
  assert.deepEqual(byDir.athlete.preflight, ['pre']); assert.deepEqual(byDir.athlete.finally, ['fin']);
  assert.deepEqual(byDir.auth, { steps: [{ batch: 'login.json' }] });
  assert.deepEqual(byDir.coach, { steps: [{ batch: 'c.json' }] });
});
test('planCapture ignores a broken manifest', () => {
  const d = tree({ 'batches/x/_pipeline.json': '{ nope', 'batches/x/a.json': { screens: [] } });
  assert.deepEqual(planCapture(path.join(d, 'batches'), [path.join(d, 'batches/x/a.json')]).map((g) => g.manifest), [{ steps: [{ batch: 'a.json' }] }]);
});
