// usage: node claude-init.mjs   (backflow claude init)
// Sets up the Claude Code sync in the current project (docs/CLAUDE-SYNC.md): the hook script, the
// backflow-sync skill, the hooks in .claude/settings.json, a block in CLAUDE.md, backflow.sync.json and a
// .gitignore line. Safe to run again: copied files are refreshed, everything the project owns is kept.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const HOOK_CMD = (cmd) => `node "$CLAUDE_PROJECT_DIR/.claude/hooks/backflow-hook.mjs" ${cmd}`;
const START = '<!-- backflow-sync:start -->';
const END = '<!-- backflow-sync:end -->';

// which files count as visual, guessed from the folders that exist
function proposeWatch(projectDir) {
  const has = (p) => fs.existsSync(path.join(projectDir, p));
  const main = ['frontend/app', 'frontend/src', 'app', 'src'].find(has);
  if (!main) return ['src/**'];
  const watch = [`${main}/**`];
  const beside = path.posix.join(path.posix.dirname(main), 'components');
  if (has(beside)) watch.push(`${beside}/**`);
  const root = has('frontend') ? 'frontend/' : '';
  watch.push(`${root}**/*.css`, `${root}tailwind.config.*`);
  return watch;
}

export function claudeInit(projectDir, o = {}) {
  const pkgDir = o.pkgDir || here;
  const actions = [];
  const abs = (f) => path.join(projectDir, f);
  const read = (f) => (fs.existsSync(abs(f)) ? fs.readFileSync(abs(f), 'utf8') : null);
  // write only when the content differs; report what happened
  const put = (file, body) => {
    const cur = read(file);
    if (cur === body) { actions.push({ file, action: 'kept' }); return; }
    fs.mkdirSync(path.dirname(abs(file)), { recursive: true });
    fs.writeFileSync(abs(file), body);
    actions.push({ file, action: cur === null ? 'created' : 'updated' });
  };
  const shipped = (f) => fs.readFileSync(path.join(pkgDir, 'claude', f), 'utf8').replace(/\r\n/g, '\n');

  // 1. files this package owns: always the current version
  put('.claude/hooks/backflow-hook.mjs', shipped('hook.mjs'));
  put('.claude/skills/backflow-sync/SKILL.md', shipped('SKILL.md'));
  put('.claude/skills/backflow-sync/place.js', shipped('place.js'));

  // 2. hooks, merged into the project's settings
  (() => {
    const file = '.claude/settings.json';
    const cur = read(file);
    let settings = {};
    if (cur !== null) {
      try { settings = JSON.parse(cur); } catch (e) { actions.push({ file, action: 'refused', why: 'not valid JSON: ' + e.message }); return; }
      if (!settings || typeof settings !== 'object' || Array.isArray(settings)) { actions.push({ file, action: 'refused', why: 'not a JSON object' }); return; }
    }
    const hooks = settings.hooks && typeof settings.hooks === 'object' ? settings.hooks : {};
    const ours = (list) => (list || []).some((e) => (e.hooks || []).some((h) => String(h.command || '').includes('backflow-hook.mjs')));
    let changed = false;
    if (!ours(hooks.PostToolUse)) { hooks.PostToolUse = [...(hooks.PostToolUse || []), { matcher: 'Edit|Write|MultiEdit', hooks: [{ type: 'command', command: HOOK_CMD('record') }] }]; changed = true; }
    if (!ours(hooks.Stop)) { hooks.Stop = [...(hooks.Stop || []), { hooks: [{ type: 'command', command: HOOK_CMD('remind') }] }]; changed = true; }
    if (!changed) { actions.push({ file, action: 'kept' }); return; }
    settings.hooks = hooks;
    put(file, JSON.stringify(settings, null, 2) + '\n');
  })();

  // 3. CLAUDE.md block between markers
  (() => {
    const block = shipped('claude-md-block.md').trim();
    const cur = read('CLAUDE.md');
    if (cur === null) { put('CLAUDE.md', block + '\n'); return; }
    const a = cur.indexOf(START); const b = cur.indexOf(END);
    if (a >= 0 && b > a) put('CLAUDE.md', cur.slice(0, a) + block + cur.slice(b + END.length));
    else put('CLAUDE.md', cur + (cur.endsWith('\n') ? '' : '\n') + '\n' + block + '\n');
  })();

  // 4. project settings: the project's own file once it exists
  if (read('backflow.sync.json') === null) put('backflow.sync.json', JSON.stringify({ figmaUrl: null, workDir: '.', watch: proposeWatch(projectDir), batchesDir: 'batches', when: 'auto', sources: {} }, null, 2) + '\n');
  else actions.push({ file: 'backflow.sync.json', action: 'kept' });

  // 5. pending state stays out of git
  (() => {
    const cur = read('.gitignore');
    if (cur !== null && cur.split(/\r?\n/).includes('.backflow/')) { actions.push({ file: '.gitignore', action: 'kept' }); return; }
    put('.gitignore', (cur || '') + (cur && !cur.endsWith('\n') ? '\n' : '') + '# backflow: sync state stays local\n.backflow/\n');
  })();

  return { actions };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const projectDir = path.resolve(process.env.BACKFLOW_WORKDIR || process.cwd());
  const { actions } = claudeInit(projectDir);
  for (const a of actions) console.log(`${a.action.padEnd(9)} ${a.file}${a.why ? ' (' + a.why + ')' : ''}`);
  if (actions.some((a) => a.action === 'refused')) { console.error('\nFix the refused file and run this again.'); process.exit(1); }
  console.log(`
Next:
  1. Check "watch" in backflow.sync.json: these files count as visual changes.
  2. If your batches and backflow.config.json live in another folder, set "workDir" to it.
  3. Commit .claude/, CLAUDE.md and backflow.sync.json so your team gets the same setup.
  4. Restart Claude Code in this project so it loads the hooks.
Claude asks for the Figma file URL on the first sync. How it works: docs/CLAUDE-SYNC.md in the Backflow repo.`);
}
