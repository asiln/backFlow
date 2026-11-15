<!-- backflow-sync:start -->
## Figma sync (Backflow)

The Figma file follows the code. A hook records edits to visual frontend files (`watch` in `backflow.sync.json`) and reminds you once when Figma is behind.
When that happens, or when asked to sync Figma, use the `backflow-sync` skill: it re-captures only the affected screens and puts them in Figma in place of the old frames.
Settings, including the Figma file URL, are in `backflow.sync.json`. Pending files are in `.backflow/pending.json` (not committed).
<!-- backflow-sync:end -->
