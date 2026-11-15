// usage: node screens.mjs [--path <route>] [--json]
// Lists the screens in your batch files. --path keeps the screens on one route; the route may use
// [id], :id, [...slug] and (group) the way the code spells it. Exit code 2 when two screens share a name.
// Git Bash on Windows rewrites an argument that starts with "/" into a Windows path, so the leading slash is
// optional: --path dashboard/billing works everywhere, and --path "" is the root route.
import path from 'node:path';
import { loadSyncConfig, listScreens, routeMatches } from './sync-lib.mjs';

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const route = flag('--path');
const json = args.includes('--json');
if (route && /^[A-Za-z]:[\/]/.test(route)) { console.error(`--path got "${route}": the shell turned the route into a file path. Write it without the leading slash (--path dashboard/billing).`); process.exit(1); }

const projectDir = path.resolve(process.env.BACKFLOW_WORKDIR || process.cwd());
const cfg = loadSyncConfig(projectDir);
let found;
try { found = listScreens(cfg.batchesDirAbs); } catch (e) { console.error(`cannot read batches in ${cfg.batchesDirAbs}: ${e.message}`); process.exit(1); }
const screens = route !== null ? found.screens.filter((s) => routeMatches(route, s.path)) : found.screens;

if (json) console.log(JSON.stringify(screens, null, 1));
else for (const s of screens) console.log(`${s.name}\t${s.path}\t${s.dir}/${s.batch}`);
for (const d of found.duplicates) console.error(`duplicate screen name: ${d}`);
process.exit(found.duplicates.length ? 2 : 0);
