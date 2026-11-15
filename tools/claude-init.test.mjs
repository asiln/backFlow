// node --test: the files `backflow claude init` ships (claude/) and what it writes into a project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
function tree(files) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cinit-'));
  for (const [f, v] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), typeof v === 'string' ? v : JSON.stringify(v)); }
  return d;
}

test('skill has frontmatter and names every command it relies on', () => {
  const s = read('claude/SKILL.md').replace(/\r\n/g, '\n');
  assert.match(s, /^---\nname: backflow-sync\ndescription: Use when /);
  for (const needle of ['backflow-hook.mjs status', 'backflow-hook.mjs clear', 'backflow-cli screens --path', 'backflow-cli capture --selection', '.backflow/selection.json', 'place.js', "mode: 'plan'", "mode: 'apply'", 'figmaUrl', 'Backflow superseded']) assert.ok(s.includes(needle), needle);
});
test('CLAUDE.md block is short and marked', () => {
  const b = read('claude/claude-md-block.md').trim();
  assert.ok(b.startsWith('<!-- backflow-sync:start -->') && b.endsWith('<!-- backflow-sync:end -->'));
  assert.ok(b.split('\n').length <= 8);
});
test('every shipped claude file is in package.json files', () => {
  const files = JSON.parse(read('package.json')).files;
  assert.ok(files.includes('claude/'));
  for (const f of ['sync-lib.mjs', 'screens.mjs', 'capture.mjs', 'claude-init.mjs']) assert.ok(files.includes(f), f);
});
