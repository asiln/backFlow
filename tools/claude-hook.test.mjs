// node --test: the Claude Code hook script (claude/hook.mjs) against temp project folders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { globToRegExp, matchesAny, runHook } from '../claude/hook.mjs';

function proj(cfg) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-'));
  if (cfg) fs.writeFileSync(path.join(d, 'backflow.sync.json'), typeof cfg === 'string' ? cfg : JSON.stringify(cfg));
  return d;
}
const pending = (d) => JSON.parse(fs.readFileSync(path.join(d, '.backflow', 'pending.json'), 'utf8'));
const edit = (d, f) => runHook('record', { projectDir: d, stdin: JSON.stringify({ session_id: 's1', tool_input: { file_path: f } }), args: [] });
const CFG = { watch: ['frontend/app/**', 'frontend/**/*.css'], when: 'auto' };

test('globs', () => {
  assert.ok(matchesAny('frontend/app/page.tsx', ['frontend/app/**']));
  assert.ok(matchesAny('frontend/app/a/b/page.tsx', ['frontend/app/**']));
  assert.ok(matchesAny('frontend/styles/x.css', ['frontend/**/*.css']));
  assert.ok(matchesAny('frontend/x.css', ['frontend/**/*.css']));
  assert.ok(!matchesAny('frontend/lib/api.ts', CFG.watch));
  assert.ok(!matchesAny('frontend/application/x.ts', ['frontend/app/**']));
  assert.ok(globToRegExp('a/?.ts').test('a/b.ts'));
});
test('record: windows absolute path matches posix globs', () => {
  const d = proj(CFG);
  assert.equal(edit(d, path.join(d, 'frontend', 'app', 'page.tsx').replace(/\//g, '\\')).stdout, '');
  assert.deepEqual(Object.keys(pending(d).files), ['frontend/app/page.tsx']);
});
test('record: ignores unwatched files and files outside the project', () => {
  const d = proj(CFG);
  edit(d, path.join(d, 'backend', 'main.py')); edit(d, path.join(os.tmpdir(), 'frontend', 'app', 'x.tsx'));
  assert.ok(!fs.existsSync(path.join(d, '.backflow', 'pending.json')));
});
test('record: never throws on broken input or state', () => {
  for (const d of [proj(), proj('{not json'), proj(CFG)]) {
    assert.equal(runHook('record', { projectDir: d, stdin: '', args: [] }).stdout, '');
    assert.equal(runHook('record', { projectDir: d, stdin: '{bad', args: [] }).stdout, '');
  }
  const d = proj(CFG); fs.mkdirSync(path.join(d, '.backflow')); fs.writeFileSync(path.join(d, '.backflow', 'pending.json'), 'garbage');
  edit(d, path.join(d, 'frontend', 'app', 'page.tsx'));
  assert.deepEqual(Object.keys(pending(d).files), ['frontend/app/page.tsx']);
});
test('remind: blocks once per file set, per session', () => {
  const d = proj(CFG); edit(d, path.join(d, 'frontend/app/page.tsx'));
  const stop = (extra = {}) => runHook('remind', { projectDir: d, stdin: JSON.stringify({ session_id: 's1', ...extra }), args: [] }).stdout;
  const first = JSON.parse(stop());
  assert.equal(first.decision, 'block');
  assert.match(first.reason, /frontend\/app\/page\.tsx/); assert.match(first.reason, /Run the backflow-sync skill now/);
  assert.equal(stop(), '');
  edit(d, path.join(d, 'frontend/app/x.css'));
  assert.equal(stop({ stop_hook_active: true }), '');
  assert.equal(JSON.parse(stop()).decision, 'block');
});
test('remind: nothing pending prints nothing; ask mode asks', () => {
  assert.equal(runHook('remind', { projectDir: proj(CFG), stdin: '{"session_id":"s"}', args: [] }).stdout, '');
  const d = proj({ ...CFG, when: 'ask' }); edit(d, path.join(d, 'frontend/app/page.tsx'));
  assert.match(JSON.parse(runHook('remind', { projectDir: d, stdin: '{"session_id":"s"}', args: [] }).stdout).reason, /Ask the user whether to sync to Figma now/);
});
test('remind: lists at most 10 files', () => {
  const d = proj(CFG); for (let i = 0; i < 13; i++) edit(d, path.join(d, `frontend/app/p${i}.tsx`));
  assert.match(JSON.parse(runHook('remind', { projectDir: d, stdin: '{"session_id":"s"}', args: [] }).stdout).reason, /\+3 more/);
});
test('status and clear', () => {
  const d = proj(CFG); edit(d, path.join(d, 'frontend/app/a.tsx')); edit(d, path.join(d, 'frontend/app/b.tsx'));
  assert.equal(runHook('status', { projectDir: d, stdin: '', args: [] }).stdout.trim(), 'frontend/app/a.tsx\nfrontend/app/b.tsx');
  runHook('clear', { projectDir: d, stdin: '', args: ['frontend/app/a.tsx'] });
  assert.deepEqual(Object.keys(pending(d).files), ['frontend/app/b.tsx']);
  runHook('clear', { projectDir: d, stdin: '', args: ['--all'] });
  assert.deepEqual(pending(d).files, {});
});
