#!/usr/bin/env node
// Backflow sync hook for Claude Code. `backflow claude init` copies this file to .claude/hooks/backflow-hook.mjs,
// so it must stay self-contained: node: imports only, no package code.
//   record   PostToolUse: note an edited file that matches "watch" in backflow.sync.json
//   remind   Stop: tell Claude once per set of pending files that Figma is behind
//   status   print the pending files, one per line
//   clear    --all, or the paths to remove from the pending list
// It never exits non-zero and `record` never prints: a broken hook must not get in the way of an edit.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function globToRegExp(glob) {
  let re = '';
  const g = String(glob).replace(/\\/g, '/');
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') {
      i++;
      if (g[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}

export const matchesAny = (relPath, globs) => (globs || []).some((g) => globToRegExp(g).test(relPath));

const readJson = (file, fallback) => { try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); return v && typeof v === 'object' ? v : fallback; } catch (e) { return fallback; } };

function loadState(projectDir) {
  const s = readJson(path.join(projectDir, '.backflow', 'pending.json'), {});
  return { files: s.files && typeof s.files === 'object' ? s.files : {}, reminded: s.reminded && typeof s.reminded === 'object' ? s.reminded : {} };
}
function saveState(projectDir, state) {
  const dir = path.join(projectDir, '.backflow');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'pending.json'), JSON.stringify(state, null, 1) + '\n');
}
// posix path relative to the project, or null when the file is outside it
function relOf(projectDir, file) {
  const rel = path.relative(projectDir, path.resolve(projectDir, String(file)));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/');
}

export function runHook(cmd, o) {
  try {
    const projectDir = path.resolve(o.projectDir);
    const cfg = readJson(path.join(projectDir, 'backflow.sync.json'), {});
    const input = parseInput(o.stdin);
    const now = o.now || (() => new Date());

    if (cmd === 'record') {
      const file = input.tool_input && input.tool_input.file_path;
      const rel = file ? relOf(projectDir, file) : null;
      if (!rel || !matchesAny(rel, Array.isArray(cfg.watch) ? cfg.watch : [])) return { stdout: '' };
      const state = loadState(projectDir);
      state.files[rel] = now().toISOString();
      saveState(projectDir, state);
      return { stdout: '' };
    }

    if (cmd === 'remind') {
      if (input.stop_hook_active) return { stdout: '' };
      const state = loadState(projectDir);
      const files = Object.keys(state.files).sort();
      if (!files.length) return { stdout: '' };
      const session = String(input.session_id || 'default');
      const key = files.join('\n');
      if (state.reminded[session] === key) return { stdout: '' };
      state.reminded[session] = key;
      saveState(projectDir, state);
      const shown = files.slice(0, 10).join(', ') + (files.length > 10 ? `, +${files.length - 10} more` : '');
      const next = cfg.when === 'ask' ? 'Ask the user whether to sync to Figma now.' : 'Run the backflow-sync skill now, or tell the user why it is deferred.';
      return { stdout: JSON.stringify({ decision: 'block', reason: `Visual files changed and Figma is behind: ${shown}. ${next}` }) };
    }

    if (cmd === 'status') {
      const files = Object.keys(loadState(projectDir).files).sort();
      return { stdout: files.length ? files.join('\n') + '\n' : '' };
    }

    if (cmd === 'clear') {
      const state = loadState(projectDir);
      const args = o.args || [];
      if (args.includes('--all')) state.files = {};
      else for (const a of args) { const rel = relOf(projectDir, a); if (rel) delete state.files[rel]; }
      state.reminded = {};
      saveState(projectDir, state);
      return { stdout: '' };
    }
    return { stdout: '' };
  } catch (e) {
    return { stdout: '' };
  }
}

function parseInput(text) { try { const v = JSON.parse(text || '{}'); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; } }

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const [cmd, ...args] = process.argv.slice(2);
  let stdin = '';
  const finish = () => {
    const out = runHook(cmd, { projectDir: process.env.CLAUDE_PROJECT_DIR || process.cwd(), stdin, args }).stdout;
    if (out) process.stdout.write(out);
    process.exit(0);
  };
  if (cmd === 'record' || cmd === 'remind') {
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (d) => { stdin += d; });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
  } else finish();
}
