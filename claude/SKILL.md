---
name: backflow-sync
description: Use when frontend files that change how the app looks were edited in this session, when the Stop hook says "Visual files changed and Figma is behind", or when the user asks to sync, update or refresh the Figma file from the code. Re-captures only the affected screens with backflow-cli and puts them in the team's Figma file in place of the old frames.
---

# Backflow sync

Keeps the Figma file in step with the code. A hook records every edit to a visual file in `.backflow/pending.json`. This skill turns that list into updated frames in Figma: it captures only the screens the edits touch, the user drops one file on the Backflow plugin, and you put each new frame where the old one was.

Settings are in `backflow.sync.json` in the project root. Run every command from the project root.

## Rules

- **Never hold up coding work.** If the app is not running, the password is missing or Figma is not connected, say which one in a single sentence, leave the pending list as it is, and stop.
- **Never delete anything in Figma.** `place.js` moves old frames to the page `Backflow superseded`. Do not write your own Figma edits for this.
- **Never capture the whole app silently.** Ask first (step 2).
- **Screen names go through files, not the command line.** Non-ASCII text in shell arguments turns into `???`.
- **Routes are written without the leading slash** (`--path dashboard/billing`). Git Bash rewrites `/dashboard` into a Windows path. The root route is `--path ""`.
- If `when` is `"ask"` in `backflow.sync.json`, ask the user before step 3. If the user defers, leave the list pending and do not ask again in this session.

## Steps

### 1. Preflight

1. `node .claude/hooks/backflow-hook.mjs status` lists the pending files. Nothing pending and the user did not ask for a sync: stop.
2. Read `backflow.sync.json`, and `backflow.config.json` in its `workDir`, for `baseUrl`.
3. Check: the app answers at `baseUrl`; `$BACKFLOW_TEST_PASSWORD` is set (or `password` is in the config); the Figma MCP tools are available (`use_figma`).

### 2. Find the affected screens

For each pending file:

- If a glob in `sources` matches it, use the screen-name patterns listed there.
- Otherwise find the routes that render it. A route file (a page) is its own route. For a shared component, follow its imports up until you reach route files.
- For each route: `npx backflow-cli screens --path <route> --json`. Dynamic segments are written as in the code: `coach/clients/[id]`.

Then decide:

- **A file that reaches no screen** (no batch covers that route): leave it out, clear it in step 8, and tell the user that no batch covers it.
- **An app-wide file** (global stylesheet, theme or token source, root layout): ask the user whether to sync every screen or a named group. If it is a token or theme source, also say: `Tokens or theme changed: a design-system refresh (backflow tokens, backflow components) is due.`
- **More than about 10 screens:** one route can have many captured states. Keep the states your change can alter. If you cannot tell, give the user the count and ask: all of them, or a subset.
- `screens` exits with code 2 and prints `duplicate screen name` when two batches share a name. It still works; capture takes the first batch.

### 3. Capture

Write the exact screen names with the Write tool to `.backflow/selection.json`:

```json
{ "screens": ["Athlete / Dashboard / Home / 390", "Athlete / Dashboard / Notifications panel / 390"] }
```

Run `npx backflow-cli capture --selection .backflow/selection.json`. It can take minutes: a batch listed in a `_pipeline.json` runs that pipeline's setup and cleanup scripts, which may reset test accounts. If the progress output says `preflight failed`, report its message; the screens of that pipeline come back as `missing`. The last output line is JSON:

```json
{ "id": "20261115-130021", "file": "/abs/out/sync/20261115-130021.figma.json", "captured": [], "broken": [], "missing": [], "unknown": [], "duplicates": [] }
```

- `captured`: in the file. `broken`: the page showed an error, a spinner or `???`, so it was left out. `missing`: the capture failed. `unknown`: no batch has that name.
- Nothing captured: report why and stop. The files stay pending.

### 4. The Figma file

If `figmaUrl` in `backflow.sync.json` is `null`, ask the user for the URL of the Figma design file and save it there. It is committed, so the team shares it.

### 5. Plan

Follow your Figma MCP's own rules first (load its `figma-use` skill, open a session if it asks for one). Then send through `use_figma` one line of input followed by the full contents of `.claude/skills/backflow-sync/place.js`:

```js
const INPUT = { mode: 'plan', names: [/* captured names */], date: '2026-11-15' };
```

Tell the user the counts: how many will be replaced, how many are new, and any `ambiguous` names (more than one frame has that name, so it will not be replaced).

### 6. Hand off

Say exactly this, with the absolute path from the capture result, then end your turn:

> Open Backflow in Figma and drop `<absolute path>` on it, then tell me when it is done.

### 7. Place

When the user says it is done, send `place.js` again with:

```js
const INPUT = { mode: 'apply', syncSection: 'Backflow sync <id>', date: '2026-11-15' };
```

`section not found` in `notes` means the import is not in the file yet, or the section was renamed. Ask the user; do not guess.

### 8. Report and clear

Report in a few lines: `replaced`, `added` (left in the section `New screens <date>` for a designer to place), `ambiguous`, `overlaps` (a new frame is larger and now covers a neighbour; nothing else was moved), the `notes`, and `broken`, `missing`, `unknown`, `duplicates` from the capture.

Then clear only the pending files whose screens were all captured and placed:

```
node .claude/hooks/backflow-hook.mjs clear frontend/app/dashboard/page.tsx frontend/components/Card.tsx
```

Files with a broken, missing or ambiguous screen stay pending, so the next sync picks them up. `clear --all` is for when the user says to drop the list.
