# Contributing to Backflow

Thanks for helping. Backflow turns a running web app into real Figma auto-layout, so most contributions fall into one of: extractor fixes (`walker.js`), layout inference (`normalize.mjs`, `layout-sim.mjs`), the Figma plugin (`plugin/`), the Claude Code sync (`claude/`), or docs.

## Ground rules

- **Never commit private data.** No real app URLs, accounts, phone numbers, IDs, passwords, tokens, exports (`out/`), sessions (`state-*.json`), or your own `batches/` and config. They are gitignored; keep it that way. Use `batches.example/` for examples.
- **Test accounts and local or staging apps only.** The extractor refuses non-localhost origins by design. Do not weaken that.
- Keep changes **backward compatible**: new JSON fields are optional, old exports must still import.
- One topic per pull request, small and reviewable.

## Setup

```
git clone https://github.com/asiln/backflow.git
cd backflow
npm install
cp backflow.config.example.json backflow.config.json   # then edit it for your app
```

You need Node 18 or newer and a Chromium that Playwright can drive.

## Checks before opening a PR

```
npm run check      # syntax-checks every script and the plugin code
npm test           # unit tests (node --test), no browser or Figma needed
```

If you touch the extractor or layout engine, also run it on the bundled fixture page and on a page of your own, and compare with `diff.mjs` (see the README). Include the numbers (coverage per layout level, pixel difference) in the PR description.

The Figma plugin cannot run outside Figma. `plugin-mock.mjs` exercises the plugin code against a mock of the API, which is useful but is not Figma: say in the PR what you verified in the real app.

## Where things live

| Path | What |
|---|---|
| `walker.js` | runs inside the page, reads computed styles, geometry, text, SVG, images |
| `extract.mjs` | Playwright driver, batch files in, `.figma.json` out |
| `normalize.mjs`, `layout-sim.mjs` | infer auto-layout, verify it, fallback ladder |
| `plugin/` | Figma plugin that builds the layers |
| `plugin/verify/` | test plugin that settles open questions in real Figma |
| `diff.mjs` | pixel comparison between the page and a re-render from the JSON |
| `claude/` | what `backflow claude init` copies into a project: the hook script, the `backflow-sync` skill, the Figma placement script |
| `claude-init.mjs`, `screens.mjs`, `capture.mjs`, `sync-lib.mjs` | the Claude Code sync commands and their shared code, see `docs/CLAUDE-SYNC.md` |
| `tools/` | tests (`*.test.mjs`) and the design-system tools |
| `docs/` | specs and design notes |

## Working on the Claude Code sync

Read `docs/CLAUDE-SYNC.md` first. Three rules are easy to break:

- `claude/hook.mjs` is copied into user projects as a single file. It may import `node:` modules only, must never exit non-zero, and must print nothing when recording an edit.
- `claude/place.js` is a script body sent through the Figma MCP, not a module. It ends with a top-level `return`, and it must never delete a designer's work: old frames are moved to `Backflow superseded`.
- When you change what `init` writes, running it twice in a row must still change nothing the second time (there is a test for it).

After changing the skill text or `place.js`, say in the pull request what you saw in a real Claude Code session and a real Figma file.

## Reporting bugs

Open an issue with: the page or a minimal HTML reproduction, the batch entry, the report from `extract.mjs`, what you expected, and what Figma showed (a screenshot helps). Remove anything private first.

## Code of conduct

Be kind and constructive. See `CODE_OF_CONDUCT.md`.
