// node --test: sync-lib.mjs (screen listing, route matching, batch filtering, export merging). No browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { loadSyncConfig, listScreens, routeMatches } from '../sync-lib.mjs';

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
