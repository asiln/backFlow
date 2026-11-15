// usage: node preflight.mjs   (backflow preflight)
// Can a capture run from here? Reads backflow.sync.json in the current project, then the Backflow config in
// its workDir the same way the extractor does, so the pre-1.0 names count too (figma-lift.config.json,
// $FIGMA_LIFT_TEST_PASSWORD). Prints one JSON line and exits 0 when "problems" is empty, 1 otherwise:
//   { configFile, baseUrl, appReachable, passwordSet, batchesDir, screens, figmaUrl, problems }
// The password itself is never printed. An empty figmaUrl is not a problem: the skill asks for it.
import fs from 'node:fs';
import path from 'node:path';
import { loadSyncConfig, listScreens } from './sync-lib.mjs';

const projectDir = path.resolve(process.env.BACKFLOW_WORKDIR || process.cwd());
const problems = [];
let sync;
try { sync = loadSyncConfig(projectDir); } catch (e) { console.log(JSON.stringify({ problems: ['backflow.sync.json is not valid JSON: ' + e.message] })); process.exit(1); }

process.env.BACKFLOW_WORKDIR = sync.workDirAbs;
const { loadConfig, configFile } = await import('./config.mjs');
let cfg = null; let file = configFile();
if (!fs.existsSync(file)) file = null;
try { cfg = loadConfig(); } catch (e) { problems.push(`${file} is not valid JSON: ${e.message}`); }

let appReachable = false;
if (cfg) {
  // "localhost" can resolve to ::1 first, and some machines block or do not serve IPv6 loopback. A browser
  // falls back to 127.0.0.1 by itself, so the extractor works there: try the same before calling it down.
  const urls = [cfg.baseUrl];
  try { const u = new URL(cfg.baseUrl); if (u.hostname === 'localhost') { u.hostname = '127.0.0.1'; urls.push(u.href); } } catch (e) { /* bad URL: fetch reports it */ }
  for (const url of urls) {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 5000);
    try { await fetch(url, { signal: ctl.signal, redirect: 'manual' }); appReachable = true; } catch (e) { /* not reachable */ }
    clearTimeout(timer);
    if (appReachable) break;
  }
  if (!appReachable) problems.push(`the app does not answer at ${cfg.baseUrl}`);
  if (!cfg.password) problems.push('no test password: set $BACKFLOW_TEST_PASSWORD, or "password" in the Backflow config file');
}

let screens = 0;
try { screens = listScreens(sync.batchesDirAbs).screens.length; } catch (e) { /* folder missing */ }
if (!screens) problems.push(`no batch files with screens in ${sync.batchesDirAbs}`);

console.log(JSON.stringify({ configFile: file, baseUrl: cfg ? cfg.baseUrl : null, appReachable, passwordSet: !!(cfg && cfg.password), batchesDir: sync.batchesDirAbs, screens, figmaUrl: sync.figmaUrl || null, problems }));
process.exit(problems.length ? 1 : 0);
