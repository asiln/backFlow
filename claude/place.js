// Backflow sync: put re-captured screens where the old ones were. Sent through the Figma MCP (use_figma) by
// the backflow-sync skill, with one line in front:
//   const INPUT = { mode: 'plan' | 'apply', names: [...], syncSection: 'Backflow sync <id>', date: 'YYYY-MM-DD' };
// This file is a script body, not a module: `figma` and `INPUT` are in scope and the last line returns the result.
//
//   plan   needs names. Says what apply would do. Changes nothing.
//   apply  needs syncSection (the section the Backflow plugin just made). For each frame in it:
//          one old frame with the same name  -> the new frame takes its parent and position; the old frame
//                                               moves to the page "Backflow superseded"
//          no old frame                      -> stays; the section is renamed "New screens <date>"
//          several old or several new frames -> nothing moves for that name (ambiguous)
// Nothing is ever deleted except the sync section once it is empty.
// An old frame is a FRAME that sits directly on a page or in a section. Frames inside other frames, on the
// superseded page or in the sync section do not count.
async function place(figma, INPUT) {
  const PARK_PAGE = 'Backflow superseded';
  const GAP = 80;
  const out = { replaced: [], added: [], ambiguous: [], overlaps: [], notes: [], movedIds: [], parkedIds: [] };

  if (typeof figma.loadAllPagesAsync === 'function') await figma.loadAllPagesAsync();
  const pages = figma.root.children.filter((n) => n.type === 'PAGE');

  let sync = null;
  if (INPUT.syncSection) {
    for (const p of pages) { sync = p.children.find((n) => n.type === 'SECTION' && n.name === INPUT.syncSection) || null; if (sync) break; }
  }
  if (INPUT.mode === 'apply' && !sync) { out.notes.push('section not found: ' + INPUT.syncSection); return out; }

  // every candidate old frame, by name
  const old = new Map();
  const collect = (container) => {
    for (const n of container.children) {
      if (n === sync) continue;
      if (n.type === 'SECTION') collect(n);
      else if (n.type === 'FRAME') { if (!old.has(n.name)) old.set(n.name, []); old.get(n.name).push(n); }
    }
  };
  for (const p of pages) if (p.name !== PARK_PAGE) collect(p);

  if (INPUT.mode !== 'apply') {
    for (const name of INPUT.names || []) {
      const n = (old.get(name) || []).length;
      (n === 1 ? out.replaced : n === 0 ? out.added : out.ambiguous).push(name);
    }
    return out;
  }

  const fresh = new Map();
  for (const n of sync.children) if (n.type === 'FRAME') { if (!fresh.has(n.name)) fresh.set(n.name, []); fresh.get(n.name).push(n); }

  let parkSection = null;
  const park = (node) => {
    if (!parkSection) {
      let page = pages.find((p) => p.name === PARK_PAGE);
      if (!page) { page = figma.createPage(); page.name = PARK_PAGE; }
      const title = 'Superseded ' + INPUT.date;
      parkSection = page.children.find((n) => n.type === 'SECTION' && n.name === title) || null;
      if (!parkSection) {
        let left = 0;
        for (const c of page.children) left = Math.max(left, c.x + c.width);
        parkSection = figma.createSection();
        parkSection.name = title;
        page.appendChild(parkSection);
        parkSection.x = left ? left + 200 : 0; parkSection.y = 0;
      }
    }
    let right = 0;
    for (const c of parkSection.children) right = Math.max(right, c.x + c.width);
    parkSection.appendChild(node);
    node.x = right ? right + GAP : GAP; node.y = GAP;
    let w = 0; let h = 0;
    for (const c of parkSection.children) { w = Math.max(w, c.x + c.width); h = Math.max(h, c.y + c.height); }
    if (typeof parkSection.resizeWithoutConstraints === 'function') parkSection.resizeWithoutConstraints(w + GAP, h + GAP);
  };
  const hits = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

  for (const [name, list] of fresh) {
    const before = old.get(name) || [];
    if (list.length > 1 || before.length > 1) { out.ambiguous.push(name); continue; }
    if (!before.length) { out.added.push(name); continue; }
    const node = list[0]; const prev = before[0];
    const parent = prev.parent; const x = prev.x; const y = prev.y;
    park(prev);
    parent.appendChild(node);
    node.x = x; node.y = y;
    out.replaced.push(name); out.movedIds.push(node.id); out.parkedIds.push(prev.id);
    if (parent.children.some((c) => c !== node && hits(node, c))) out.overlaps.push(name);
  }

  if (!sync.children.length) sync.remove();
  else sync.name = 'New screens ' + INPUT.date;
  if (out.replaced.length) out.notes.push('Comments pinned to replaced frames stay on the old frames in "' + PARK_PAGE + '".');
  return out;
}
return await place(figma, INPUT);
