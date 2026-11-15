// usage: node capture.mjs --selection <file> [--out <file>]
// Captures a chosen set of screens, from any number of batches, into one import file.
// The selection file is { "screens": ["<exact screen name>", ...] }: names go through a file because
// non-ASCII text in shell arguments turns into "???".
//
// Each batch folder runs through the pipeline runner, so _pipeline.json still applies: preflight, the
// step's before/after hooks, retries, deleteState and finally. Only the steps that hold a chosen screen run.
// Progress goes to stderr. The last stdout line is the result as JSON:
//   { id, file, captured, broken, missing, unknown, duplicates }
// Exit code 0: every chosen screen captured. 2: some captured, some not. 1: nothing captured.
import fs from 'node:fs';
import path from 'node:path';
import { loadSyncConfig, listScreens, filterBatch, mergeExports, planCapture } from './sync-lib.mjs';
import { runPipeline } from './pipeline-lib.mjs';

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const selectionFile = flag('--selection');
const outArg = flag('--out');
if (!selectionFile) { console.error('usage: node capture.mjs --selection <file> [--out <file>]'); process.exit(1); }

const projectDir = path.resolve(process.env.BACKFLOW_WORKDIR || process.cwd());
const cfg = loadSyncConfig(projectDir);
// config.mjs, saved sessions and the extractor children all work in the Backflow work dir
process.env.BACKFLOW_WORKDIR = cfg.workDirAbs;
const { realExec, realExtract } = await import('./pipeline.mjs');

const log = (m) => console.error(m);
const pad = (n) => String(n).padStart(2, '0');
const d = new Date();
const id = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

let wanted;
try { wanted = JSON.parse(fs.readFileSync(path.resolve(projectDir, selectionFile), 'utf8')).screens; } catch (e) { console.error(`cannot read ${selectionFile}: ${e.message}`); process.exit(1); }
if (!Array.isArray(wanted) || !wanted.length) { console.error('the selection file needs a non-empty "screens" array'); process.exit(1); }
wanted = [...new Set(wanted.map(String))];

const all = listScreens(cfg.batchesDirAbs);
const byName = new Map();           // name -> first screen with that name
const duplicates = [];
for (const s of all.screens) {
  if (!byName.has(s.name)) byName.set(s.name, s);
  else if (wanted.includes(s.name) && !duplicates.includes(s.name)) duplicates.push(s.name);
}
const unknown = wanted.filter((n) => !byName.has(n));

// batch file -> Set of chosen names
const chosen = new Map();
for (const n of wanted) {
  const s = byName.get(n); if (!s) continue;
  const file = path.resolve(s.batchFile);
  if (!chosen.has(file)) chosen.set(file, new Set());
  chosen.get(file).add(n);
}
const namesOf = (batchFile) => chosen.get(path.resolve(batchFile));

const outRoot = path.join(cfg.workDirAbs, '.backflow', 'capture', id);
const outputs = []; const broken = [];

for (const { batchDir, manifest } of planCapture(cfg.batchesDirAbs, [...chosen.keys()])) {
  let summary;
  try {
    summary = await runPipeline({
      batchDir, manifest, toolDir: cfg.workDirAbs, outRoot, exec: realExec, log,
      expectedScreens: (stepName) => { for (const s of manifest.steps) if (path.basename(s.batch, '.json') === stepName) return namesOf(path.resolve(batchDir, s.batch)).size; return 0; },
      extract: async (o) => {
        const names = namesOf(o.batchFile);
        const part = path.join(outRoot, '_batches', path.basename(path.dirname(o.batchFile)), path.basename(o.batchFile));
        fs.mkdirSync(path.dirname(part), { recursive: true });
        fs.writeFileSync(part, JSON.stringify(filterBatch(JSON.parse(fs.readFileSync(o.batchFile, 'utf8')), names)));
        return realExtract({ ...o, batchFile: part });
      },
    });
  } catch (e) { log(`capture failed in ${batchDir}: ${e.message}`); continue; }
  for (const row of summary.steps) {
    if (row.status !== 'ok' || row.keptPrevious || !row.file) continue;
    outputs.push(row.file);
    for (const b of row.broken || []) broken.push(b.name);
  }
}

const merged = mergeExports(outputs, `Backflow sync ${id}`);
const isBroken = new Set(broken);
const seen = new Set();
merged.frames = merged.frames.filter((f) => { if (isBroken.has(f.name) || seen.has(f.name) || !wanted.includes(f.name)) return false; seen.add(f.name); return true; });
const captured = merged.frames.map((f) => f.name);
const missing = wanted.filter((n) => byName.has(n) && !seen.has(n) && !isBroken.has(n));

let file = null;
if (captured.length) {
  file = outArg ? path.resolve(projectDir, outArg) : path.join(cfg.workDirAbs, 'out', 'sync', `${id}.figma.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(merged));
  log(`wrote ${file} (${captured.length} screen(s), ${(fs.statSync(file).size / 1024).toFixed(0)} KB)`);
}
fs.rmSync(outRoot, { recursive: true, force: true });

console.log(JSON.stringify({ id, file, captured, broken: wanted.filter((n) => isBroken.has(n)), missing, unknown, duplicates }));
process.exit(!captured.length ? 1 : (isBroken.size || missing.length || unknown.length) ? 2 : 0);
