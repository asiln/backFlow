// node --test: the files `backflow claude init` ships (claude/) and what it writes into a project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { claudeInit } from '../claude-init.mjs';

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
  for (const needle of ['backflow-hook.mjs status', 'backflow-hook.mjs clear', 'backflow-cli preflight', '`cli` field', 'backflow-cli screens --path', 'backflow-cli capture --selection', '.backflow/selection.json', 'place.js', "mode: 'plan'", "mode: 'apply'", 'figmaUrl', 'Backflow superseded']) assert.ok(s.includes(needle), needle);
});
test('CLAUDE.md block is short and marked', () => {
  const b = read('claude/claude-md-block.md').trim();
  assert.ok(b.startsWith('<!-- backflow-sync:start -->') && b.endsWith('<!-- backflow-sync:end -->'));
  assert.ok(b.split('\n').length <= 8);
});
test('every shipped claude file is in package.json files', () => {
  const files = JSON.parse(read('package.json')).files;
  assert.ok(files.includes('claude/'));
  for (const f of ['sync-lib.mjs', 'screens.mjs', 'capture.mjs', 'preflight.mjs', 'claude-init.mjs']) assert.ok(files.includes(f), f);
});

test('fresh project: everything is created and the hook file runs', () => {
  const d = tree({ 'frontend/app/page.tsx': '', 'frontend/components/x.tsx': '' });
  const r = claudeInit(d);
  assert.ok(r.actions.every((a) => a.action === 'created'), JSON.stringify(r.actions));
  const s = JSON.parse(fs.readFileSync(path.join(d, '.claude/settings.json'), 'utf8'));
  assert.equal(s.hooks.PostToolUse[0].matcher, 'Edit|Write|MultiEdit');
  assert.match(s.hooks.PostToolUse[0].hooks[0].command, /backflow-hook\.mjs" record$/);
  assert.match(s.hooks.Stop[0].hooks[0].command, /backflow-hook\.mjs" remind$/);
  const c = JSON.parse(fs.readFileSync(path.join(d, 'backflow.sync.json'), 'utf8'));
  assert.deepEqual(c, { figmaUrl: null, workDir: '.', watch: ['frontend/app/**', 'frontend/components/**', 'frontend/**/*.css', 'frontend/tailwind.config.*'], batchesDir: 'batches', when: 'auto', sources: {} });
  assert.match(fs.readFileSync(path.join(d, '.gitignore'), 'utf8'), /^\.backflow\/$/m);
  assert.match(fs.readFileSync(path.join(d, 'CLAUDE.md'), 'utf8'), /backflow-sync:start/);
  for (const f of ['.claude/hooks/backflow-hook.mjs', '.claude/skills/backflow-sync/SKILL.md', '.claude/skills/backflow-sync/place.js']) assert.ok(fs.existsSync(path.join(d, f)), f);
  const out = spawnSync(process.execPath, [path.join(d, '.claude/hooks/backflow-hook.mjs'), 'record'], { input: JSON.stringify({ session_id: 's', tool_input: { file_path: path.join(d, 'frontend/app/page.tsx') } }), env: { ...process.env, CLAUDE_PROJECT_DIR: d } });
  assert.equal(out.status, 0);
  assert.ok(JSON.parse(fs.readFileSync(path.join(d, '.backflow/pending.json'), 'utf8')).files['frontend/app/page.tsx']);
});
test('second run changes nothing', () => {
  const d = tree({ 'src/a.ts': '' }); claudeInit(d);
  const snap = () => ['.claude/settings.json', 'CLAUDE.md', 'backflow.sync.json', '.gitignore'].map((f) => fs.readFileSync(path.join(d, f), 'utf8'));
  const before = snap(); const r = claudeInit(d);
  assert.deepEqual(snap(), before);
  assert.ok(r.actions.every((a) => a.action === 'kept'), JSON.stringify(r.actions));
});
test('existing settings, CLAUDE.md and sync config are respected', () => {
  const d = tree({
    '.claude/settings.json': { permissions: { allow: ['Bash(ls:*)'] }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo bye' }] }] } },
    'CLAUDE.md': '# Mine\n\ntext\n',
    'backflow.sync.json': { figmaUrl: 'https://www.figma.com/design/abc/x', watch: ['web/**'] },
  });
  claudeInit(d);
  const s = JSON.parse(fs.readFileSync(path.join(d, '.claude/settings.json'), 'utf8'));
  assert.deepEqual(s.permissions, { allow: ['Bash(ls:*)'] });
  assert.equal(s.hooks.Stop.length, 2); assert.equal(s.hooks.Stop[0].hooks[0].command, 'echo bye');
  const md = fs.readFileSync(path.join(d, 'CLAUDE.md'), 'utf8');
  assert.ok(md.startsWith('# Mine\n\ntext\n')); assert.equal(md.match(/backflow-sync:start/g).length, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(d, 'backflow.sync.json'), 'utf8')).figmaUrl, 'https://www.figma.com/design/abc/x');
});
test('CLAUDE.md block is replaced between markers, not appended again', () => {
  const d = tree({ 'CLAUDE.md': 'top\n<!-- backflow-sync:start -->\nold\n<!-- backflow-sync:end -->\nbottom\n' });
  claudeInit(d);
  const md = fs.readFileSync(path.join(d, 'CLAUDE.md'), 'utf8');
  assert.ok(md.startsWith('top\n') && md.endsWith('bottom\n') && !md.includes('\nold\n'));
});
test('invalid settings.json is refused and left untouched', () => {
  const d = tree({ '.claude/settings.json': '{ broken' });
  const r = claudeInit(d);
  assert.equal(r.actions.find((a) => a.file === '.claude/settings.json').action, 'refused');
  assert.equal(fs.readFileSync(path.join(d, '.claude/settings.json'), 'utf8'), '{ broken');
});
test('watch falls back to src/** when no known folder exists', () => {
  const d = tree({ 'README.md': '' }); claudeInit(d);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, 'backflow.sync.json'), 'utf8')).watch, ['src/**']);
});
