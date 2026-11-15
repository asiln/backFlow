# Changelog

## v1.1.0 (unreleased)

Claude Code sync: the Figma file follows the code without anyone asking. Guide: `docs/CLAUDE-SYNC.md`.

- `backflow claude init` sets up a project: the `backflow-sync` skill, two hooks in `.claude/settings.json`, a block in `CLAUDE.md` and `backflow.sync.json`. Safe to run again; it keeps your other hooks and settings.
- A hook records edits to visual files and reminds Claude once when Figma is behind. Pending files survive across sessions.
- `backflow preflight` checks that a capture can run (config, app, test password, batches) and prints the problems as JSON. It accepts the pre-1.0 config and variable names.
- `backflow.sync.json` takes an optional `cli` field: the command the skill runs instead of `npx backflow-cli`.
- `backflow screens [--path <route>] [--json]` lists the screens in your batch files, by route. Dynamic routes (`[id]`, `:id`, `[...slug]`) are understood. Exit code 2 when two screens share a name.
- `backflow capture --selection <file>` captures chosen screens from any number of batches into one import file, running each batch's `_pipeline.json` hooks. Shared image ids are renamed so exports merge safely.
- A placement script for Figma MCP servers moves each re-captured frame to the old frame's position and parks the old one on a `Backflow superseded` page. Nothing is deleted. Tested against a fake of the Plugin API; not yet verified in a real Figma file.
- `runPipeline` accepts an optional `expectedScreens` so a partial capture is not refused as incomplete. `pipeline.mjs` can be imported without running.
- `npm run check` understands script bodies (`claude/place.js`).

`extract`, `run`, `pipeline`, the plugin and the export format are unchanged.

## v1.0.1 (2026-11-08)

- Backflow is on Figma Community: https://www.figma.com/community/plugin/1701263956497261578
- The plugin manifest carries its registered Figma ID, so local copies (`npx backflow-cli plugin`, the release zip) match the published plugin.
- README, site and CLI help link to the Community plugin; site at https://backflow-site.vercel.app.

## v1.0.0 (2026-11)

First release as **Backflow** (formerly Figma Lift).

- New name, mark and visual identity (blueline / blueprint). Brand assets and tokens in `brand/`.
- `backflow` CLI, published on npm as `backflow-cli`: `init`, `extract`, `run`, `pipeline`, `tokens`, `components`, `diff`, `plugin`. Through the CLI, `out/`, sessions and `backflow.config.json` live in the folder you run it from.
- One Figma plugin, **Backflow**: Fonts → Tokens → Components → Screens checklist, preview before apply, results as numbers. Full Backflow skin, following Figma's light and dark theme.
- Design system: token harvest, component detection with variants, icon sets, instances with tokens bound.
- Landing site in `site/`.

Compatibility: `figma-lift.config.json`, `$FIGMA_LIFT_TEST_PASSWORD`, `$FIGMA_LIFT_CHROME` and `$FIGMA_LIFT_CONFIG` still work. Exports keep the `figmaLift` format key and the `figmalift` plugin-data namespace, so files and Figma documents made before 1.0 import and re-run as before. A `Lift Components` page from an earlier run is reused.
