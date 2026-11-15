# Claude Code sync

Added in 1.1.0. Keeps a team's Figma file in step with the code without anyone asking for it: when Claude Code edits a file that changes how the app looks, it re-captures only the affected screens and puts them in Figma in place of the old frames.

This page is for people using the sync and for contributors changing it. The decisions behind it are in [`superpowers/specs/2026-11-15-claude-figma-sync-design.md`](superpowers/specs/2026-11-15-claude-figma-sync-design.md).

## Status

| Part | State |
|---|---|
| Hook, `screens`, `capture`, `claude init`, placement logic | Built, covered by `npm test` |
| `capture` against a real app | Checked on one project (two screens from two batch folders) |
| Placement in a real Figma file through the Figma MCP | **Not checked yet.** `claude/place.js` is tested against a fake of the Plugin API only. If you run it for real, please report what happened. |

## Set it up in a project

```sh
npx backflow-cli claude init
```

Run it in the project root (where Claude Code runs). It is safe to run again.

| It writes | What it is | Commit it? |
|---|---|---|
| `.claude/hooks/backflow-hook.mjs` | The hook script, a copy of `claude/hook.mjs` | yes |
| `.claude/skills/backflow-sync/SKILL.md`, `place.js` | The skill and the Figma placement script | yes |
| `.claude/settings.json` | Two hooks, merged into what is there | yes |
| `CLAUDE.md` | A short block between `<!-- backflow-sync:start -->` and `<!-- backflow-sync:end -->` | yes |
| `backflow.sync.json` | Project settings, created once and then yours | yes |
| `.gitignore` | Adds `.backflow/` | yes |

Then check `watch` in `backflow.sync.json`, commit, and restart Claude Code so it loads the hooks. Running `init` again after upgrading `backflow-cli` refreshes the copied files.

You also need what Backflow always needs (batch files, `backflow.config.json`, a test account, the app on localhost), the Backflow plugin in Figma, and a Figma MCP server connected to Claude Code.

### `backflow.sync.json`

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

| Field | Meaning |
|---|---|
| `figmaUrl` | The Figma design file. Claude asks for it on the first sync and saves it here. |
| `workDir` | Folder that holds `backflow.config.json`, the batches and `out/`, relative to the project root. Change it when they live outside the app repo. |
| `watch` | Globs for files that count as visual changes. `**` any depth, `*` within one folder, `?` one character. Forward slashes, relative to the project root. |
| `batchesDir` | The batches folder, relative to `workDir`. |
| `when` | `auto`: sync when the work is done. `ask`: ask the user first. |
| `cli` | Optional. The command the skill runs instead of `npx backflow-cli`, for a pinned or local copy: `"node ../backflow/bin/backflow.mjs"`. |
| `sources` | Optional. Glob → screen-name patterns, for files where tracing imports gives the wrong screens. |

## What happens on a sync

1. **Record.** After every `Edit`, `Write` or `MultiEdit`, the hook checks the file against `watch` and adds it to `.backflow/pending.json`.
2. **Remind.** When Claude is about to end its turn with files pending, the hook stops it once and says Figma is behind. It reminds once per set of pending files per session, so it cannot loop. Pending files survive across sessions.
3. **Find screens.** The skill traces each file to the routes that render it and runs `backflow screens --path <route>`. For app-wide files (global CSS, theme, root layout) it asks instead of capturing everything.
4. **Capture.** `backflow capture --selection .backflow/selection.json` writes one file, `out/sync/<id>.figma.json`.
5. **Drop.** The person drops that file on the Backflow plugin. This is the one manual step: nothing outside Figma can start a plugin.
6. **Place.** Claude runs `place.js` through the Figma MCP. Each new frame takes the parent and position of the old frame with the same name. The old frame moves to the page `Backflow superseded`. Screens with no old frame stay in a section renamed `New screens <date>`.
7. **Clear.** Files whose screens all landed are removed from the pending list. The rest stay for the next sync.

If the app is not running, the test password is missing or Figma is not connected, the sync is skipped and the list stays pending. It never blocks coding work.

## Commands

```
backflow claude init                          # set up or refresh the sync in this project
backflow preflight                            # can a capture run here? one JSON line with a "problems" list
backflow screens                              # every screen: name, path, folder/batch
backflow screens --path dashboard/billing     # the screens on one route
backflow screens --path "coach/clients/[id]" --json
backflow capture --selection .backflow/selection.json [--out <file>]
```

- **`preflight`** reads the Backflow config the way the extractor does, so `figma-lift.config.json` and `$FIGMA_LIFT_TEST_PASSWORD` count. No config file is fine (defaults apply). It never prints the password. The skill runs it instead of checking files itself.
- **Routes have no leading slash.** Git Bash on Windows rewrites `/dashboard` into a file path; `screens` refuses a value that was rewritten. The root route is `--path ""`. `[id]`, `:id`, `[...slug]`, `[[...slug]]` and `(group)` are understood.
- **`screens` exits with 2** when two screens share a name (it prints `duplicate screen name: …` on stderr and still lists everything). Frames are matched by name, so names should be unique.
- **The selection file** is `{ "screens": ["<exact name>", ...] }`. Names go through a file because non-ASCII text in shell arguments turns into `???`.
- **`capture`** runs each batch folder through the pipeline runner, so `_pipeline.json` still applies: `preflight`, the step's `before` / `after`, `retries`, `deleteState`, `finally`. Only steps that hold a chosen screen run. A batch runs under the manifest that lists it, also when that manifest is in another folder (`"batch": "../auth/otp.json"`); a batch no manifest lists runs plainly. Mind what your `preflight` and `finally` do: they run for every capture that touches that manifest, and `finally` runs even when `preflight` fails. Progress goes to stderr. The last stdout line is the result:

  ```json
  { "id": "20261115-130021", "file": "/abs/out/sync/20261115-130021.figma.json",
    "captured": [], "broken": [], "missing": [], "unknown": [], "duplicates": [] }
  ```

  `broken`: the report flagged the screen with an `ERROR`, so its frame is left out. `missing`: the capture failed. `unknown`: no batch has that name. `duplicates`: the name is in more than one batch; the first one was used. Exit code 0 when everything was captured, 2 when some were not, 1 when nothing was.

## What it will not do

- Delete, rename or overwrite anything in Figma. The only thing removed is the import section once it is empty.
- Replace a frame when the name is ambiguous (two old frames, or two new ones). It reports the name.
- Move other frames when a new one is larger and overlaps a neighbour. It reports the name.
- Refresh tokens and components. It syncs screens only, and says when a token or theme source changed.
- Remove frames for routes that were deleted.
- Carry Figma comments over. Comments pinned to a replaced frame stay with the old frame on `Backflow superseded`.

## For contributors

| Path | What |
|---|---|
| `claude/hook.mjs` | The hook: `record`, `remind`, `status`, `clear`. **Self-contained**: `node:` imports only, because `init` copies this one file into projects. It never exits non-zero and `record` never prints. |
| `claude/place.js` | The placement script. A **script body**, not a module: `figma` and `INPUT` are in scope and the last line is a top-level `return`. `scripts/check.mjs` compiles it as a function body. |
| `claude/SKILL.md` | The skill text Claude follows. |
| `claude/claude-md-block.md` | The block `init` puts in `CLAUDE.md`. |
| `claude-init.mjs` | `backflow claude init`. |
| `sync-lib.mjs` | Settings, screen listing, route matching, batch filtering, export merging. No browser. |
| `preflight.mjs`, `screens.mjs`, `capture.mjs` | The CLI commands the skill runs. |
| `pipeline-lib.mjs` | `runPipeline` takes an optional `expectedScreens(stepName, batch)` so a partial capture is not refused as incomplete. |

State and formats:

- `.backflow/pending.json`: `{ "files": { "<posix path>": "<ISO time>" }, "reminded": { "<session id>": "<file list>" } }`.
- `place.js` input: `{ mode: 'plan' | 'apply', names?, syncSection?, date }`. Result: `{ replaced, added, ambiguous, overlaps, notes, movedIds, parkedIds }`.
- An old frame, for matching, is a `FRAME` that sits directly on a page or in a section. Frames inside other frames, on `Backflow superseded`, or in the import section do not count.
- Merging exports renames shared image ids per file (`f0_a0`, `f1_a0`), because every export numbers them from `a0`.

Tests (`npm test`): `tools/claude-hook.test.mjs`, `tools/sync.test.mjs`, `tools/place.test.mjs`, `tools/claude-init.test.mjs`, plus one case in `tools/pipeline.test.mjs`. None of them needs a browser or Figma. If you change `place.js`, say in the pull request what you saw in a real Figma file, as with any plugin change.

Things worth doing next:

- Verify `place.js` in real Figma and record the result here.
- Teach the plugin to replace screens in place, which would remove step 6.
- A static file-to-route map, so finding affected screens does not rely on Claude tracing imports.
- A token and component refresh as part of the sync.
