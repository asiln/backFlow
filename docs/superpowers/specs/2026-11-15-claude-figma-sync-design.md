# Backflow sync for Claude Code: design

Date: 2026-11-15. Status: waiting for owner approval. Target release: backflow-cli 1.1.0.

## Intent

Code changes every day and the Figma file falls behind. Today a person has to remember to re-run Backflow, pick the right batches, and tidy the Figma file afterwards. This adds a Claude Code skill, shipped inside `backflow-cli`, that does it without being asked: when Claude changes how a frontend looks, it re-captures only the affected screens and gets them into the team's Figma file in place of the old ones. One command sets it up in any project so the whole team gets the same behaviour.

## Goals

- One setup command per project. After it, nobody has to ask for a sync.
- Only changed screens are captured and imported, not the whole app.
- Updated screens end up where the old ones were in Figma. New screens are added.
- One manual action per sync: dropping one file on the Backflow plugin.
- Works for any project that uses Backflow, not only the project it was first built for.

## Non-goals (v1)

- A fully hands-off import (running the import engine through the Figma MCP). Possible later.
- Refreshing tokens and components. v1 syncs screens only; the skill says when a token or theme source changed and a design-system refresh is due.
- Sync from CI or without Claude Code.
- Removing screens from Figma when a route is deleted. They are reported, not removed.

## Anti-goals

- Deleting, renaming or overwriting anything a designer made. Old frames are moved aside, never deleted.
- Blocking or slowing coding work when the app is not running or Figma is not connected. The sync stays pending instead.
- Capturing anything but localhost, or writing secrets to any file.

## Constraints found in the code

- The plugin puts every screen import in a new Section to the right of existing content (`plugin/code.js`, "one named section per import"). It does not match screens to existing frames.
- The Figma MCP can read and edit a file (`use_figma`, `get_metadata`) but cannot start a Community plugin or drop a file on it.
- `backflow extract` takes one batch and a `--only` substring. There is no way to capture a chosen set of screens across batches into one file.
- Some batches need state prepared first (`_pipeline.json` `before` / `after` / `deleteState`).
- Batch files list routes (`path`), not source files. Nothing maps a changed file to screens.
- Persian must not pass through shell arguments. Screen selections go through files.

## Approaches

1. **Human drop, Claude places (chosen).** Claude captures the changed screens into one file. The person drops it on the plugin. Claude then uses the Figma MCP to move each new frame to the old frame's position and move the old frame aside. Uses the plugin as published. One manual action.
2. **Fully hands-off.** Claude runs the import engine through `use_figma`. No manual action, but it means sending about 160 KB of engine code and large screen JSON through the MCP, which may hit size limits. Needs a test first. Left for later.
3. **Teach the plugin to replace in place.** The cleanest end state, but it needs a plugin release through Figma Community review and still needs the manual drop. Can replace the MCP placement step later without changing the rest.

The owner picked 1 on 2026-11-15.

## How it works

### Setup: `backflow claude init`

Run once in the project root. Safe to run again (existing files are kept, marked blocks are updated). It writes:

| File | Content | Committed |
|---|---|---|
| `.claude/skills/backflow-sync/SKILL.md` and `place.js` | The skill and the Figma placement script | yes |
| `.claude/settings.json` | Two hooks, merged into what is there | yes |
| `CLAUDE.md` | A short marked block: what the sync is and when it runs | yes |
| `backflow.sync.json` | Project settings (below) | yes |
| `.gitignore` | adds `.backflow/` | yes |

`backflow.sync.json`:

```json
{
  "figmaUrl": null,
  "workDir": ".",
  "watch": ["frontend/app/**", "frontend/components/**", "frontend/**/*.css", "frontend/tailwind.config.*"],
  "batchesDir": "batches",
  "when": "auto",
  "sources": {}
}
```

- `figmaUrl`: empty at first. The skill asks for it on the first sync and saves it here, so the team shares one answer.
- `workDir`: the folder that holds `backflow.config.json`, the batches and `out/`, when that is not the project root (some projects keep them in a separate repo).
- `watch`: which files count as visual. `init` proposes globs from the project layout; the person edits them.
- `when`: `auto` (sync when the work is done) or `ask` (ask first).
- `sources`: optional. Maps a glob to screen-name patterns for files where tracing fails, for example `"frontend/components/workout/**": ["Athlete / Training"]`.

### Trigger: hooks, not memory

Both hooks run one small script that `init` copies into the project (`.claude/hooks/backflow-hook.mjs`), so teammates need nothing installed and an edit is not slowed by `npx`.

- **PostToolUse** on `Edit|Write|MultiEdit`: `backflow-hook.mjs record` reads the hook input, and if the file matches `watch`, adds it to `.backflow/pending.json`. Fast, silent, never fails the edit.
- **Stop**: `backflow-hook.mjs remind`. If there are pending files that Claude has not been told about in this session, it stops the turn from ending once, with: "Visual files changed: … Run the backflow-sync skill, or say why it is deferred." It reminds once per set of pending files, so it cannot loop.

Pending files survive across sessions, so a deferred sync is picked up next time.

### The skill, step by step

1. **Preflight.** App reachable at `baseUrl`, `$BACKFLOW_TEST_PASSWORD` set, Figma MCP connected. If something is missing, say what, leave the pending list, and stop. Coding work is never held up.
2. **Find affected screens.** For each pending file: use `sources` if it matches. Otherwise trace which routes render it (a page file is its own route; for a shared component, follow imports up to page files). Then `backflow screens --path <route>` lists the screens on that route. For app-wide files (global CSS, theme, root layout) do not capture everything silently: ask whether to sync all screens or a chosen group.
3. **Capture.** Write the chosen screen names to `.backflow/selection.json`, run `backflow capture --selection .backflow/selection.json`. It runs each needed batch with its pipeline `before` / `after` hooks, keeps only the selected screens, and writes one file: `out/sync/<id>.figma.json`, named `Backflow sync <id>`. Broken screens (the existing `ERROR` warnings) are left out and reported.
4. **Ask for the Figma file** if `figmaUrl` is empty; save it.
5. **Find the old frames** through the Figma MCP, by exact frame name across all pages. Tell the person what will happen: "5 screens will be replaced, 1 is new."
6. **Hand off.** "Open Backflow in Figma and drop `out/sync/<id>.figma.json` on it. Tell me when it is done."
7. **Place.** Run `place.js` through `use_figma`. For each frame in the `Backflow sync <id>` section:
   - Old frame with the same name exists: put the new frame in the old one's parent at the old position. Move the old frame to a page called `Backflow superseded`, into a section named with the date.
   - No old frame: leave it in a section renamed `New screens <date>`.
   - New frame is larger and would overlap a neighbour: place it anyway and list it in the report. Other frames are not moved.
   - Remove the sync section if it is empty.
8. **Report and clear.** What was replaced, added, skipped, overlapping. Clear the synced files from the pending list; files whose screens failed stay pending.

### New CLI pieces

| Command | Does |
|---|---|
| `backflow claude init` | Setup above |
| `backflow screens [--path <route>] [--json]` | Lists screens in `batchesDir`, filtered by route |
| `backflow capture --selection <file>` | Captures chosen screens across batches into one file |

`extract`, `run`, `pipeline` and the plugin are not changed. The pipeline runner gains one optional setting so a partial capture is not refused as incomplete.

## Calls I made (not decided by the owner)

- Frames are matched by exact name. Screen names must be unique across batches; `backflow screens` warns on duplicates.
- Old frames go to a `Backflow superseded` page instead of being deleted. Figma comments pinned to an old frame stay with it; the report says so.
- `when` defaults to `auto`.
- The Figma URL and settings are committed so the team shares them. Pending state is not.
- Hooks go in the project `.claude/settings.json`, not the user's, so teammates get them from git.
- Claude traces imports to find affected routes; there is no static import-graph tool in v1. `sources` covers the cases where tracing is wrong.
- A screen whose capture is broken is never placed over a good frame.

## Left to the builder

- The exact wording of the skill and the CLAUDE.md block.
- How `init` proposes `watch` globs for different project layouts.
- How `capture` reuses `pipeline-lib.mjs` for the hooks.
- Tests with the existing runner (`scripts/run-tests.mjs`) for: hook record and remind, glob matching, `screens`, selection and merge in `capture`, settings merge in `init`, and `place.js` against a small fake of the Figma API. The real Figma run is the trial on a real project.

## First user

After release, run `backflow claude init` in a real app repo with `batchesDir` pointing at this repo's `batches/`, and do one real sync.
