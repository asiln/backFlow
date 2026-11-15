// Shared pieces of the Claude Code sync (docs/CLAUDE-SYNC.md): project settings, screen listing, route matching.
// Pure file and data work, no browser, so it is all covered by tools/sync.test.mjs.
import fs from 'node:fs';
import path from 'node:path';

export const SYNC_DEFAULTS = { figmaUrl: null, workDir: '.', watch: [], batchesDir: 'batches', when: 'auto', sources: {} };

// backflow.sync.json lives in the project root (where Claude Code runs). workDir points at the folder that
// holds backflow.config.json, the batches and out/ when that is somewhere else.
export function loadSyncConfig(projectDir) {
  const file = path.join(projectDir, 'backflow.sync.json');
  let user = {};
  if (fs.existsSync(file)) user = JSON.parse(fs.readFileSync(file, 'utf8'));
  const cfg = { ...SYNC_DEFAULTS, ...user };
  cfg.workDirAbs = path.resolve(projectDir, cfg.workDir || '.');
  cfg.batchesDirAbs = path.resolve(cfg.workDirAbs, cfg.batchesDir || 'batches');
  return cfg;
}

// Every screen in every batch file under batchesDirAbs. Files and folders starting with "_" are helpers
// (_pipeline.json, _setup/), and JSON without a "screens" array is not a batch.
export function listScreens(batchesDirAbs) {
  const screens = [];
  (function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith('_')).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!e.name.endsWith('.json')) continue;
      let batch;
      try { batch = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (err) { continue; }
      if (!batch || !Array.isArray(batch.screens)) continue;
      for (const s of batch.screens) {
        screens.push({ name: s.name || s.path, path: s.path, batchFile: p, batch: path.basename(e.name, '.json'), dir: path.basename(dir), width: s.width || batch.width });
      }
    }
  })(batchesDirAbs);
  const seen = new Set(); const dup = new Set();
  for (const s of screens) { if (seen.has(s.name)) dup.add(s.name); seen.add(s.name); }
  return { screens, duplicates: [...dup] };
}

const segments = (p) => String(p || '').split(/[?#]/)[0].split('/').filter(Boolean);

// Does a route pattern from the code ("/coach/clients/[id]") cover a concrete path from a batch ("/coach/clients/42")?
export function routeMatches(route, screenPath) {
  const pat = segments(route).filter((s) => !/^\(.*\)$/.test(s));
  const got = segments(screenPath);
  const walk = (i, j) => {
    if (i === pat.length) return j === got.length;
    const s = pat[i];
    if (/^\[\[\.\.\..+\]\]$/.test(s)) return true;
    if (/^\[\.\.\..+\]$/.test(s)) return j < got.length;
    if (j >= got.length) return false;
    if (/^\[.+\]$/.test(s) || s.startsWith(':')) return walk(i + 1, j + 1);
    return s === got[j] && walk(i + 1, j + 1);
  };
  return walk(0, 0);
}

// A copy of a batch that holds only the named screens. A screen without a name goes by its path, as in runBatch.
export function filterBatch(batch, names) {
  return { ...batch, screens: (batch.screens || []).filter((s) => names.has(s.name || s.path)) };
}

// Several exports as one import file. Each export numbers its shared images from a0, so the ids are
// prefixed per file (f0_a0, f1_a0) in the table and wherever a node or one of its layers points at them.
export function mergeExports(files, name) {
  const frames = []; const assets = {};
  files.forEach((file, i) => {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const rename = (id) => `f${i}_${id}`;
    for (const [id, v] of Object.entries(data.assets || {})) assets[rename(id)] = v;
    (function walk(n) {
      if (n.asset) n.asset = rename(n.asset);
      for (const l of n.layers || []) if (l.asset) l.asset = rename(l.asset);
      (n.children || []).forEach(walk);
    })({ children: data.frames || [] });
    frames.push(...(data.frames || []));
  });
  const out = { figmaLift: 1, name, frames };
  if (Object.keys(assets).length) out.assets = assets;
  return out;
}

// Which pipeline run captures which batch. A batch runs under the _pipeline.json that lists it, also when that
// manifest sits in another folder ("../auth/otp.json"), so its before/after hooks are kept. A batch no
// manifest lists runs plainly from its own folder. Steps keep everything but onlyIfMissing.
export function planCapture(batchesDirAbs, batchFiles) {
  const want = new Set(batchFiles.map((f) => path.resolve(f)));
  const groups = new Map();           // batchDir -> { batchDir, manifest }
  const taken = new Set();
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) { if (!e.name.startsWith('_')) walk(path.join(dir, e.name)); continue; }
      if (e.name !== '_pipeline.json') continue;
      let manifest;
      try { manifest = JSON.parse(fs.readFileSync(path.join(dir, e.name), 'utf8')); } catch (err) { continue; }
      if (!manifest || !Array.isArray(manifest.steps)) continue;
      const steps = [];
      for (const s of manifest.steps) {
        const file = path.resolve(dir, String(s.batch));
        if (!want.has(file) || taken.has(file)) continue;
        taken.add(file);
        const step = { ...s }; delete step.onlyIfMissing;
        steps.push(step);
      }
      if (steps.length) groups.set(dir, { batchDir: dir, manifest: { ...manifest, steps } });
    }
  })(batchesDirAbs);
  for (const file of want) {
    if (taken.has(file)) continue;
    const dir = path.dirname(file);
    if (!groups.has(dir)) groups.set(dir, { batchDir: dir, manifest: { steps: [] } });
    groups.get(dir).manifest.steps.push({ batch: path.basename(file) });
  }
  return [...groups.values()];
}
