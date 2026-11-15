# Backflow Sync for Claude Code Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a Claude Code skill inside `backflow-cli` that, after any visual frontend change, re-captures only the affected screens and gets them into the team's Figma file in place of the old ones, set up by one command.

**Architecture:** `backflow claude init` copies a self-contained hook script, a skill and a Figma placement script into the project and writes `backflow.sync.json`. The hook records visual edits and nudges Claude once at the end of a turn. The skill finds affected screens (`backflow screens`), captures them into one file (`backflow capture`, built on the existing pipeline runner), asks the person to drop it on the plugin, then runs `place.js` through the Figma MCP to swap new frames into the old positions.

**Tech Stack:** Node >= 18 ESM, no new dependencies, `node:test` via `npm test` (`scripts/run-tests.mjs` collects `tools/**/*.test.mjs`), Claude Code hooks and skills, Figma MCP `use_figma`.

**Spec:** `docs/superpowers/specs/2026-11-15-claude-figma-sync-design.md`

## Global Constraints

- Work on branch `feat/claude-sync`, created with `git switch -c feat/claude-sync --no-track`. Conventional commit messages.
- No new npm dependencies. Node 18 must work (no `fs.globSync`, no `import.meta.dirname`).
- `extract`, `run`, `pipeline` CLI behaviour and the plugin do not change. `runPipeline` gains one optional field only.
- Nothing in Figma is deleted. Old frames move to the page `Backflow superseded`.
- The hook script never exits non-zero and never prints on the record path, whatever its input.
- Screen names and other non-ASCII text never go through shell arguments; they go through files.
- Localhost only (already enforced by `runBatch`); do not add a way round it.
- Every new shipped file is added to `files` in `package.json`. Tests stay out of the package (`!claude/**/*.test.mjs` is not needed: tests live in `tools/`).
- Names fixed by the spec: skill folder `.claude/skills/backflow-sync/`, config `backflow.sync.json`, state folder `.backflow/`, capture output `out/sync/<id>.figma.json` with `name` = `Backflow sync <id>`, new-screen section `New screens <date>`, superseded page `Backflow superseded`.

## Review Focus

1. Windows paths: the hook gets `C:\proj\frontend\app\page.tsx`; it must match the glob `frontend/app/**`. (Task 1 test)
2. Broken state: missing or corrupt `.backflow/pending.json` or `backflow.sync.json`, or empty stdin; the hook exits 0 and the edit goes through. (Task 1 test)
3. Asset id collision: two batch exports both use asset id `a0` for different images; the merged file must keep both images. (Task 3 test)
4. Same name twice: two old frames, or two captured screens, with one name; nothing is replaced and it is reported. (Task 2 and Task 4 tests)
5. Existing project settings: `.claude/settings.json` already has other hooks, or `init` runs twice, or the file is invalid JSON; other hooks stay, nothing is duplicated, invalid JSON is refused without writing. (Task 6 test)

## File Structure

| File | Responsibility |
|---|---|
| `claude/hook.mjs` | Self-contained hook: record, remind, status, clear. Copied into projects. Imports only `node:` modules. |
| `claude/place.js` | Script body for `use_figma`: plan or apply the frame swap. |
| `claude/SKILL.md` | The skill text. |
| `claude/claude-md-block.md` | The block for `CLAUDE.md`. |
| `sync-lib.mjs` | `loadSyncConfig`, `listScreens`, `routeMatches`, `filterBatch`, `mergeExports`. Pure, no browser. |
| `screens.mjs` | CLI: list screens. |
| `capture.mjs` | CLI: capture a selection into one file. |
| `claude-init.mjs` | CLI: project setup. |
| `tools/claude-hook.test.mjs`, `tools/sync.test.mjs`, `tools/place.test.mjs`, `tools/claude-init.test.mjs` | Tests. |
| Modify `pipeline-lib.mjs`, `bin/backflow.mjs`, `package.json`, `README.md`, `CHANGELOG.md` | Wiring. |

`backflow.sync.json` (in the project root):

```json
{ "figmaUrl": null, "workDir": ".", "watch": ["src/**"], "batchesDir": "batches", "when": "auto", "sources": {} }
```

`workDir` is the folder that holds `backflow.config.json`, the batches and `out/`, relative to the project root. `batchesDir` is relative to `workDir`.

---

### Task 1: Hook script

**Files:**
- Create: `claude/hook.mjs`
- Test: `tools/claude-hook.test.mjs`

**Interfaces:**
- Produces: `globToRegExp(glob: string): RegExp`; `matchesAny(relPath: string, globs: string[]): boolean`; `runHook(cmd: 'record'|'remind'|'status'|'clear', o: { projectDir: string, stdin: string, args: string[], now?: () => Date }): { stdout: string }`. The file also runs as a script: `node hook.mjs <cmd> [args]` reads stdin, uses `$CLAUDE_PROJECT_DIR` or cwd, prints `stdout`, always exits 0.
- State file `.backflow/pending.json`: `{ "files": { "<posix rel path>": "<ISO time>" }, "reminded": { "<session_id>": "<sorted file list joined by \n>" } }`.

Behaviour:
- Globs: `**` any depth including none, `*` within one segment, `?` one character. Paths compared as posix, relative to `projectDir`, case-sensitive.
- `record`: stdin is the PostToolUse JSON; reads `tool_input.file_path`. A file outside `projectDir` or not matching `watch` is ignored. Prints nothing.
- `remind`: stdin is the Stop JSON. Prints nothing when `stop_hook_active` is true, when no files are pending, or when `reminded[session_id]` equals the current file list. Otherwise stores the list and prints `{"decision":"block","reason":"..."}`. Reason for `when: "auto"`: `Visual files changed and Figma is behind: <files, max 10, then "+N more">. Run the backflow-sync skill now, or tell the user why it is deferred.` For `when: "ask"`: same first sentence, then `Ask the user whether to sync to Figma now.`
- `status`: prints the pending file paths, one per line.
- `clear --all` empties `files`; `clear <path>...` removes those. `reminded` is emptied either way.

- [ ] **Step 1: Write the failing tests**

```js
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
```

- [ ] **Step 2: Run** `node --test tools/claude-hook.test.mjs`. Expected: FAIL, cannot find `../claude/hook.mjs`.
- [ ] **Step 3: Implement `claude/hook.mjs`** with the interface above. `runHook` wraps everything in try/catch and returns `{ stdout: '' }` on any error. The script entry runs only when the file is the process entry point (same guard style as `extract.mjs:257`).
- [ ] **Step 4: Run** `node --test tools/claude-hook.test.mjs`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(claude): hook script that records visual edits and reminds once`

---

### Task 2: Screen listing and `backflow screens`

**Files:**
- Create: `sync-lib.mjs`, `screens.mjs`
- Modify: `bin/backflow.mjs` (add `screens` to `SCRIPTS`: usage `[--path <route>] [--json]`, description `List the screens in your batch files, by route`)
- Test: `tools/sync.test.mjs`

**Interfaces:**
- Produces:
  - `loadSyncConfig(projectDir: string): { figmaUrl, workDir, watch, batchesDir, when, sources, workDirAbs: string, batchesDirAbs: string }`. Missing file gives the defaults `{ figmaUrl: null, workDir: '.', watch: [], batchesDir: 'batches', when: 'auto', sources: {} }`.
  - `listScreens(batchesDirAbs: string): { screens: Array<{ name: string, path: string, batchFile: string, batch: string, dir: string, width: number }>, duplicates: string[] }`. Walks sub-folders; skips files and folders whose name starts with `_`, and JSON files without a `screens` array. `batch` is the file name without `.json`, `dir` the containing folder name. `name` falls back to `path` as `runBatch` does.
  - `routeMatches(route: string, screenPath: string): boolean`.
- `screens.mjs` reads `backflow.sync.json` from `process.cwd()`. Plain output: one line per screen `<name>\t<path>\t<dir>/<batch>`. `--json` prints the `screens` array. Duplicated names are printed to stderr as `duplicate screen name: <name>` and the exit code is 2.

`routeMatches` rules: query string and trailing slash are ignored on both sides; `[x]` and `:x` match exactly one segment; `[...x]` matches one or more; `[[...x]]` matches zero or more; Next.js route groups `(group)` in the route are dropped before matching.

- [ ] **Step 1: Write the failing tests**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { loadSyncConfig, listScreens, routeMatches } from '../sync-lib.mjs';

export function tree(files) {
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
```

- [ ] **Step 2: Run** `node --test tools/sync.test.mjs`. Expected: FAIL, cannot find `../sync-lib.mjs`.
- [ ] **Step 3: Implement** the three functions in `sync-lib.mjs`, then `screens.mjs`, then the `SCRIPTS` entry.
- [ ] **Step 4: Run** `node --test tools/sync.test.mjs` (pass), then `node screens.mjs --path /dashboard` in this repo. Expected: the athlete dashboard screens are listed.
- [ ] **Step 5: Commit** `feat(cli): backflow screens lists screens by route`

---

### Task 3: `backflow capture`

**Files:**
- Modify: `pipeline-lib.mjs` (one optional field), `sync-lib.mjs`, `bin/backflow.mjs` (add `capture`: usage `--selection <file> [--out <file>]`, description `Capture chosen screens across batches into one file`)
- Create: `capture.mjs`
- Test: `tools/sync.test.mjs`, `tools/pipeline.test.mjs`

**Interfaces:**
- Consumes: `listScreens`, `loadSyncConfig` (Task 2); `runPipeline`, `realExec`, `realExtract` (existing).
- Produces:
  - `runPipeline(o)` accepts `o.expectedScreens?: (stepName: string, batch: object) => number`. Where it now compares captured frames with `batch.screens.length`, it uses this when given. Default behaviour unchanged.
  - `filterBatch(batch: object, names: Set<string>): object`: same batch with only the screens whose name (or `path` when there is no name) is in `names`.
  - `mergeExports(files: string[], name: string): { figmaLift: 1, name: string, frames: object[], assets?: object }`: frames in file order. Asset ids from file index `i` are renamed `f<i>_<id>` in the table and in every `asset` field on nodes and on `layers` entries, at any depth.
- Selection file: `{ "screens": ["<exact name>", ...] }`.
- `capture.mjs` result, printed as the last stdout line as JSON: `{ id, file, captured: string[], broken: string[], missing: string[], unknown: string[] }`. `unknown` = selected names not in any batch; `broken` = screens whose report entry has `broken: true` (their frames are removed from the merged file); `missing` = selected, not broken, no frame came back. Exit 0 when `captured` is non-empty and the other three are empty, 2 when some were captured and some were not, 1 when nothing was captured.

How `capture.mjs` runs:
1. `id` = local time `YYYYMMDD-HHmmss`. Group selected screens by batch folder.
2. Per folder: read `_pipeline.json` if present, otherwise use `{ steps: [] }`. Keep only steps whose batch has selected screens, drop `onlyIfMissing` from them, and append `{ batch }` for selected batches the manifest does not list. `preflight`, `finally` and the timeouts are kept.
3. Call `runPipeline` with `toolDir` = `workDirAbs`, `outRoot` = `<workDirAbs>/.backflow/capture/<id>`, `exec: realExec`, `expectedScreens` = number of selected screens in that batch, and an `extract` that writes `filterBatch(...)` to `<outRoot>/_batches/<dir>/<batch>.json` (same base name, so the saved session and export name do not change) and calls `realExtract` with that file.
4. `mergeExports` over the outputs, drop broken frames by name, write `<workDirAbs>/out/sync/<id>.figma.json` (or `--out`) with `name` = `Backflow sync <id>`.

The child processes need `BACKFLOW_WORKDIR=<workDirAbs>`; `capture.mjs` sets it on `process.env` before importing `pipeline.mjs` helpers.

- [ ] **Step 1: Write the failing tests** (append to `tools/sync.test.mjs`, import `filterBatch`, `mergeExports`)

```js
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
```

In `tools/pipeline.test.mjs`, using its existing `setup` and `fakeExtractor` helpers:

```js
test('expectedScreens overrides the frame count check', async () => {
  const s = setup([['a', 5, 'p1']]); const calls = [];
  const run = (extra) => runPipeline({ batchDir: s.batchDir, manifest: { steps: [{ batch: 'a.json' }] }, toolDir: s.toolDir, outRoot: s.outRoot, extract: fakeExtractor({ a: [{ frames: 2 }] }, calls), exec: async () => ({ code: 0, output: '' }), ...extra });
  assert.equal((await run({})).steps[0].status === 'ok', false);
  assert.equal((await run({ expectedScreens: () => 2 })).steps[0].status, 'ok');
});
```

- [ ] **Step 2: Run** `npm test`. Expected: the four new tests fail, everything else passes.
- [ ] **Step 3: Implement** `expectedScreens` in `pipeline-lib.mjs`, then `filterBatch` and `mergeExports`.
- [ ] **Step 4: Run** `npm test`. Expected: all pass.
- [ ] **Step 5: Implement `capture.mjs`** as described and add the `SCRIPTS` entry.
- [ ] **Step 6: Verify against a running app.** Write `.backflow/selection.json` with two screen names from two different batch folders (take them from `node screens.mjs`), plus one name that does not exist. Run `node capture.mjs --selection .backflow/selection.json`. Expected: exit code 2, last line lists two names in `captured` and one in `unknown`, and `out/sync/<id>.figma.json` holds exactly two frames. If the app is not running, say so and leave this step unchecked; do not mark the task done.
- [ ] **Step 7: Commit** `feat(cli): backflow capture writes one file for a chosen set of screens`

---

### Task 4: Figma placement script

**Files:**
- Create: `claude/place.js`
- Test: `tools/place.test.mjs`

**Interfaces:**
- Produces: a script body (not a module). It expects `figma` and `INPUT` in scope and ends with `return await place(figma, INPUT);`. The skill sends it through `use_figma` with a `const INPUT = {...};` line put in front. Before writing the file, load the `figma:figma-use` skill and confirm this wrapper form is what `use_figma` runs; if it differs, change only the last line and the test loader.
- `INPUT`: `{ mode: 'plan' | 'apply', names?: string[], syncSection?: string, date: 'YYYY-MM-DD' }`. `plan` needs `names`; `apply` needs `syncSection`.
- Result: `{ replaced: string[], added: string[], ambiguous: string[], overlaps: string[], notes: string[] }`. In `plan` mode `replaced` and `added` say what would happen and nothing is changed.

Rules:
- Call `figma.loadAllPagesAsync()` first.
- An old frame is a node of type `FRAME` with exactly the name, whose parent is a page or a section, not on the page `Backflow superseded`, and not inside the sync section. Search every page.
- One old frame: move the new frame into the old frame's parent at the old `x`, `y`. Move the old frame to the page `Backflow superseded` (created if missing), into the section `Superseded <date>` (created if missing), laid out left to right with a gap of 80. Name goes in `replaced`.
- No old frame: the new frame stays. Name goes in `added`.
- More than one old frame, or two new frames with one name: nothing moves for that name. Name goes in `ambiguous`.
- After a replace, if the new frame's box intersects any other child of the same parent, the name goes in `overlaps`. Nothing else is moved.
- At the end of `apply`: if the sync section has no children, remove it; otherwise rename it `New screens <date>`.
- `apply` with no section called `syncSection`: return empty lists and `notes: ['section not found: <name>']`.
- `notes` always includes `Comments pinned to replaced frames stay on the old frames in "Backflow superseded".` when `replaced` is not empty.

- [ ] **Step 1: Write the failing tests.** The test builds a small fake of the Plugin API in the test file: nodes with `type`, `name`, `x`, `y`, `width`, `height`, `parent`, `children`, `appendChild` (which detaches from the old parent), `remove`, `findAll`; `figma.root.children` as pages; `figma.createPage()`, `figma.createSection()`, `figma.loadAllPagesAsync()`, `figma.currentPage`. It loads the script with `new (Object.getPrototypeOf(async function () {}).constructor)('figma', 'INPUT', src)`. Test names and assertions:

```js
test('apply: replaces at the old position and parks the old frame', async () => {
  // page P: section "Athlete" holds old frame "A / Home" at (100, 200); sync section "Backflow sync T" holds new "A / Home" at (80, 120)
  const r = await run({ mode: 'apply', syncSection: 'Backflow sync T', date: '2026-11-15' });
  assert.deepEqual(r.replaced, ['A / Home']);
  assert.equal(newFrame.parent, athleteSection); assert.deepEqual([newFrame.x, newFrame.y], [100, 200]);
  assert.equal(oldFrame.parent.name, 'Superseded 2026-11-15'); assert.equal(oldFrame.parent.parent.name, 'Backflow superseded');
  assert.ok(!page.children.some((n) => n.name === 'Backflow sync T'));
  assert.match(r.notes.join(' '), /Comments pinned/);
});
test('apply: a screen with no old frame stays and the section is renamed', async () => { /* r.added = ['B / New']; section name 'New screens 2026-11-15' */ });
test('apply: two old frames with one name are left alone', async () => { /* r.ambiguous = ['A / Home']; all three frames keep parent and position */ });
test('apply: old frame on another page is found', async () => { /* replaced; new frame parent is on page 2 */ });
test('apply: frames already on Backflow superseded are not treated as old', async () => { /* r.added = ['A / Home'] */ });
test('apply: larger new frame over a neighbour is reported', async () => { /* r.overlaps = ['A / Home']; neighbour x unchanged */ });
test('apply: missing sync section', async () => { /* notes = ['section not found: Backflow sync T']; no page created */ });
test('plan: reports and changes nothing', async () => { /* replaced ['A / Home'], added ['B / New']; snapshot of every node parent/x/y equal before and after; no superseded page */ });
test('second sync on the same day reuses the superseded section', async () => { /* one 'Superseded 2026-11-15' section holding two frames, 80 apart */ });
```

Each commented test is written out in full with the fixtures its comment names.

- [ ] **Step 2: Run** `node --test tools/place.test.mjs`. Expected: FAIL, cannot read `claude/place.js`.
- [ ] **Step 3: Implement `claude/place.js`.** Plain ES2020, no imports, no `figma.ui`, no `figma.notify`, no `figma.closePlugin`.
- [ ] **Step 4: Run** `node --test tools/place.test.mjs`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(claude): placement script swaps re-captured screens into place`

---

### Task 5: Skill text and CLAUDE.md block

**Files:**
- Create: `claude/SKILL.md`, `claude/claude-md-block.md`
- Test: `tools/claude-init.test.mjs` (first tests in this file)

**Interfaces:**
- Consumes: hook commands `status`, `clear` (Task 1); `backflow screens --path <route> --json` (Task 2); `backflow capture --selection <file>` and its result line (Task 3); `place.js` `INPUT` and result (Task 4).
- Produces: `claude/SKILL.md` with frontmatter `name: backflow-sync` and a `description` that starts `Use when` and names the triggers: frontend visual files were changed, the Stop hook says Figma is behind, or the user asks to sync or update Figma. `claude/claude-md-block.md` wrapped in the markers `<!-- backflow-sync:start -->` and `<!-- backflow-sync:end -->`.

Load the `superpowers:writing-skills` skill before writing `SKILL.md`. The skill text must cover, in this order, the eight steps in the spec section "The skill, step by step", with these fixed details:

- Commands are written as `npx backflow-cli <command>`, run from the project root. The hook is `node .claude/hooks/backflow-hook.mjs status` and `... clear <files>`.
- Preflight failures leave the pending list untouched and end with one sentence to the user naming what is missing.
- Affected screens: `sources` in `backflow.sync.json` wins; otherwise trace imports up to route files and call `screens --path`. A file that reaches no screen is cleared and mentioned. An app-wide file (global stylesheet, theme or token source, root layout) means: ask the user whether to sync everything or a named group; never capture everything silently. A changed token or theme source also gets the line `Tokens or theme changed: a design-system refresh (backflow tokens, backflow components) is due.`
- The selection is written to `.backflow/selection.json` with the Write tool, never passed on the command line.
- If `figmaUrl` is null, ask for the Figma file URL and save it in `backflow.sync.json`.
- Before the drop: run `place.js` in `plan` mode and tell the user the counts.
- The hand-off sentence: `Open Backflow in Figma and drop <absolute path> on it, then tell me when it is done.` The skill then ends the turn and continues when the user answers.
- After the drop: `place.js` in `apply` mode, report `replaced`, `added`, `ambiguous`, `overlaps`, `notes`, plus `broken` and `missing` from capture.
- Clear only the pending files whose screens were all captured. The rest stay pending.
- Deferred by the user: leave pending, do not ask again in this session.

The CLAUDE.md block is at most six lines: what the sync is, that hooks trigger it, that the skill `backflow-sync` does the work, and that settings are in `backflow.sync.json`.

- [ ] **Step 1: Write the failing tests**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('skill has frontmatter and names every command it relies on', () => {
  const s = read('claude/SKILL.md');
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
```

- [ ] **Step 2: Run** `node --test tools/claude-init.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Write** both files and add `claude/`, `sync-lib.mjs`, `screens.mjs`, `capture.mjs`, `claude-init.mjs` to `files` in `package.json`.
- [ ] **Step 4: Run** the same command. Expected: pass.
- [ ] **Step 5: Commit** `feat(claude): backflow-sync skill text`

---

### Task 6: `backflow claude init`, docs, version

**Files:**
- Create: `claude-init.mjs`
- Modify: `bin/backflow.mjs` (command `claude init`; help text line `claude init  Set up the Claude Code skill and hooks that keep Figma in step with your code`), `package.json` (version `1.1.0`), `README.md`, `CHANGELOG.md`
- Test: `tools/claude-init.test.mjs`

**Interfaces:**
- Consumes: the four files in `claude/` (Tasks 1, 4, 5).
- Produces: `claudeInit(projectDir: string, o?: { pkgDir?: string }): { actions: Array<{ file: string, action: 'created' | 'updated' | 'kept' | 'refused', why?: string }> }`. The CLI prints one line per action and exits 1 if any is `refused`.

What it writes:

| Target | Rule |
|---|---|
| `.claude/hooks/backflow-hook.mjs` | Copy of `claude/hook.mjs`. Always overwritten (`updated` when the content changed, `kept` when equal). |
| `.claude/skills/backflow-sync/SKILL.md`, `place.js` | Same rule. |
| `.claude/settings.json` | Created or merged. Adds to `hooks.PostToolUse` an entry `{ "matcher": "Edit|Write|MultiEdit", "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/backflow-hook.mjs\" record" }] }` and to `hooks.Stop` an entry `{ "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/backflow-hook.mjs\" remind" }] }`. An entry whose command contains `backflow-hook.mjs` already present is left alone. Everything else in the file is kept, with 2-space JSON. Invalid JSON: `refused`, file untouched. |
| `CLAUDE.md` | No file: created with the block. File without markers: block appended after a blank line. File with markers: text between them replaced. |
| `backflow.sync.json` | Created only when missing. `watch` proposal: the first that exists of `frontend/app`, `frontend/src`, `app`, `src` gives `["<dir>/**"]`; plus `components/**` beside it when that folder exists; plus `<root>/**/*.css` and `<root>/tailwind.config.*` where `<root>` is `frontend` if it exists, otherwise `.` written without the prefix. None exist: `["src/**"]`. |
| `.gitignore` | Adds `.backflow/` if the line is missing (same style as `init()` in `bin/backflow.mjs`). |

- [ ] **Step 1: Write the failing tests** (append; reuse a `tree` helper like the one in `tools/sync.test.mjs`)

```js
test('fresh project: everything is created and the hook file runs', () => {
  const d = tree({ 'frontend/app/page.tsx': '', 'frontend/components/x.tsx': '' });
  const r = claudeInit(d);
  assert.ok(r.actions.every((a) => a.action === 'created'));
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
  assert.ok(r.actions.every((a) => a.action === 'kept'));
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
```

- [ ] **Step 2: Run** `node --test tools/claude-init.test.mjs`. Expected: the six new tests fail.
- [ ] **Step 3: Implement `claude-init.mjs`** and the `claude init` branch in `bin/backflow.mjs` (handled before the `SCRIPTS` lookup, like `init` and `plugin`; `backflow claude` with any other word prints the help and exits 2).
- [ ] **Step 4: Run** `npm test` and `npm run check`. Expected: all pass.
- [ ] **Step 5: Docs and version.** `README.md`: a section `## Keep Figma in step with Claude Code` after "Built for review, not for redrawing", with the setup command, what it writes, the one manual action, and the `backflow.sync.json` fields; add `screens` and `capture` to the Reference block. `CHANGELOG.md`: a `1.1.0` entry in the file's existing style. `package.json` version `1.1.0`.
- [ ] **Step 6: Check the package.** Run `npm pack --dry-run`. Expected: the list includes `claude/hook.mjs`, `claude/place.js`, `claude/SKILL.md`, `claude/claude-md-block.md`, `sync-lib.mjs`, `screens.mjs`, `capture.mjs`, `claude-init.mjs` and no `*.test.mjs`.
- [ ] **Step 7: Commit** `feat(cli): backflow claude init sets up the sync in a project`

---

### Task 7: Trial on a real project (needs the owner)

Not code. Run from the app repo with the local app up.

- [ ] **Step 1:** `node ../backflow/bin/backflow.mjs claude init`. Set `workDir` to `../backflow` in `backflow.sync.json`. Check `watch` against the frontend layout. Show the owner the diff of `.claude/settings.json` and `CLAUDE.md` before anything is committed in the app repo.
- [ ] **Step 2:** Make a small visible change to one athlete screen in a scratch branch. Expected: the Stop hook names the file once.
- [ ] **Step 3:** Run the skill. Expected: it picks only the screens on that route, writes one file under `../backflow/out/sync/`, asks for the Figma URL, and reports the plan.
- [ ] **Step 4:** The owner drops the file on the plugin. Expected after placement: new frames sit where the old ones were, old frames are on `Backflow superseded`, pending is empty.
- [ ] **Step 5:** Write down what went wrong or felt slow, fix it in the branch, and hand the branch to the owner. Publishing 1.1.0 to npm and pushing are the owner's call.
