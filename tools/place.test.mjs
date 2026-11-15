// node --test: claude/place.js (the script the backflow-sync skill sends through the Figma MCP) against a
// small fake of the Plugin API: pages, sections and frames with positions and parents.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';

const src = () => fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'claude', 'place.js'), 'utf8');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

class Node {
  constructor(type, name, box = {}) { this.type = type; this.name = name; this.x = box.x || 0; this.y = box.y || 0; this.width = box.w || 100; this.height = box.h || 100; this.parent = null; this.children = []; this.removed = false; }
  appendChild(c) { if (c.parent) c.parent.children = c.parent.children.filter((n) => n !== c); c.parent = this; this.children.push(c); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((n) => n !== this); this.parent = null; this.removed = true; }
  resizeWithoutConstraints(w, h) { this.width = w; this.height = h; }
}
function fakeFigma() {
  const root = new Node('DOCUMENT', 'doc');
  const figma = {
    root, currentPage: null,
    loadAllPagesAsync: async () => {},
    createPage: () => { const p = new Node('PAGE', 'Page'); root.appendChild(p); return p; },
    createSection: () => { const s = new Node('SECTION', 'Section'); figma.currentPage.appendChild(s); return s; },
  };
  const page = (name) => { const p = new Node('PAGE', name); root.appendChild(p); if (!figma.currentPage) figma.currentPage = p; return p; };
  const add = (parent, type, name, box) => { const n = new Node(type, name, box); parent.appendChild(n); return n; };
  return { figma, page, add };
}
const SYNC = 'Backflow sync T'; const DATE = '2026-11-15';
const run = (figma, input) => new AsyncFunction('figma', 'INPUT', src())(figma, { date: DATE, ...input });
const apply = (figma) => run(figma, { mode: 'apply', syncSection: SYNC });
const pageNamed = (figma, name) => figma.root.children.find((p) => p.name === name);

// page P: section "Athlete" with the old "A / Home" at (100, 200); the sync section with the new one at (80, 120)
function basic() {
  const f = fakeFigma(); const P = f.page('P');
  const athlete = f.add(P, 'SECTION', 'Athlete', { w: 3000, h: 2000 });
  const oldFrame = f.add(athlete, 'FRAME', 'A / Home', { x: 100, y: 200, w: 390, h: 844 });
  const sync = f.add(P, 'SECTION', SYNC, { x: 5000, w: 800, h: 1200 });
  const newFrame = f.add(sync, 'FRAME', 'A / Home', { x: 80, y: 120, w: 390, h: 844 });
  return { ...f, P, athlete, oldFrame, sync, newFrame };
}

test('apply: replaces at the old position and parks the old frame', async () => {
  const s = basic();
  const r = await apply(s.figma);
  assert.deepEqual(r.replaced, ['A / Home']);
  assert.equal(s.newFrame.parent, s.athlete); assert.deepEqual([s.newFrame.x, s.newFrame.y], [100, 200]);
  assert.equal(s.oldFrame.parent.name, 'Superseded 2026-11-15'); assert.equal(s.oldFrame.parent.parent.name, 'Backflow superseded');
  assert.ok(!s.P.children.some((n) => n.name === SYNC));
  assert.match(r.notes.join(' '), /Comments pinned/);
  assert.deepEqual(r.added, []); assert.deepEqual(r.ambiguous, []); assert.deepEqual(r.overlaps, []);
});
test('apply: a screen with no old frame stays and the section is renamed', async () => {
  const s = basic(); const fresh = s.add(s.sync, 'FRAME', 'B / New', { x: 600, y: 120 });
  const r = await apply(s.figma);
  assert.deepEqual(r.added, ['B / New']); assert.deepEqual(r.replaced, ['A / Home']);
  assert.equal(fresh.parent, s.sync); assert.equal(s.sync.name, 'New screens 2026-11-15'); assert.equal(s.sync.parent, s.P);
});
test('apply: two old frames with one name are left alone', async () => {
  const s = basic(); const twin = s.add(s.P, 'FRAME', 'A / Home', { x: 9000, y: 50 });
  const r = await apply(s.figma);
  assert.deepEqual(r.ambiguous, ['A / Home']); assert.deepEqual(r.replaced, []);
  assert.equal(s.oldFrame.parent, s.athlete); assert.deepEqual([s.oldFrame.x, s.oldFrame.y], [100, 200]);
  assert.equal(twin.parent, s.P); assert.equal(s.newFrame.parent, s.sync); assert.deepEqual([s.newFrame.x, s.newFrame.y], [80, 120]);
  assert.ok(!pageNamed(s.figma, 'Backflow superseded'));
});
test('apply: two new frames with one name are left alone', async () => {
  const s = basic(); s.add(s.sync, 'FRAME', 'A / Home', { x: 600, y: 120 });
  const r = await apply(s.figma);
  assert.deepEqual(r.ambiguous, ['A / Home']); assert.equal(s.oldFrame.parent, s.athlete);
});
test('apply: old frame on another page is found', async () => {
  const f = fakeFigma(); const P1 = f.page('Imports'); const P2 = f.page('Coach');
  const oldFrame = f.add(P2, 'FRAME', 'C / Home', { x: 40, y: 60 });
  const sync = f.add(P1, 'SECTION', SYNC); const newFrame = f.add(sync, 'FRAME', 'C / Home', { x: 80, y: 120 });
  const r = await apply(f.figma);
  assert.deepEqual(r.replaced, ['C / Home']);
  assert.equal(newFrame.parent, P2); assert.deepEqual([newFrame.x, newFrame.y], [40, 60]);
  assert.equal(oldFrame.parent.parent.name, 'Backflow superseded');
});
test('apply: frames already on Backflow superseded are not treated as old', async () => {
  const f = fakeFigma(); const P = f.page('P'); const park = f.page('Backflow superseded');
  const sec = f.add(park, 'SECTION', 'Superseded 2026-11-01'); const parked = f.add(sec, 'FRAME', 'A / Home');
  const sync = f.add(P, 'SECTION', SYNC); f.add(sync, 'FRAME', 'A / Home');
  const r = await apply(f.figma);
  assert.deepEqual(r.added, ['A / Home']); assert.deepEqual(r.replaced, []); assert.equal(parked.parent, sec);
});
test('apply: frames nested inside another frame are not treated as old', async () => {
  const f = fakeFigma(); const P = f.page('P');
  const board = f.add(P, 'FRAME', 'Moodboard'); const inner = f.add(board, 'FRAME', 'A / Home');
  const sync = f.add(P, 'SECTION', SYNC); f.add(sync, 'FRAME', 'A / Home');
  const r = await apply(f.figma);
  assert.deepEqual(r.added, ['A / Home']); assert.equal(inner.parent, board);
});
test('apply: larger new frame over a neighbour is reported', async () => {
  const s = basic(); const neighbour = s.add(s.athlete, 'FRAME', 'A / Profile', { x: 570, y: 200, w: 390, h: 844 });
  s.newFrame.width = 600;
  const r = await apply(s.figma);
  assert.deepEqual(r.replaced, ['A / Home']); assert.deepEqual(r.overlaps, ['A / Home']);
  assert.equal(neighbour.x, 570);
});
test('apply: missing sync section', async () => {
  const f = fakeFigma(); const P = f.page('P'); f.add(P, 'FRAME', 'A / Home');
  const r = await apply(f.figma);
  assert.deepEqual(r.notes, ['section not found: Backflow sync T']);
  assert.deepEqual([r.replaced, r.added, r.ambiguous, r.overlaps], [[], [], [], []]);
  assert.equal(f.figma.root.children.length, 1);
});
test('plan: reports and changes nothing', async () => {
  const s = basic();
  const snap = () => { const out = []; (function w(n) { out.push([n.name, n.parent && n.parent.name, n.x, n.y]); n.children.forEach(w); })(s.figma.root); return out; };
  const before = snap();
  const r = await run(s.figma, { mode: 'plan', syncSection: SYNC, names: ['A / Home', 'B / New'] });
  assert.deepEqual(r.replaced, ['A / Home']); assert.deepEqual(r.added, ['B / New']);
  assert.deepEqual(snap(), before);
});
test('plan: before the drop, with no sync section yet', async () => {
  const f = fakeFigma(); const P = f.page('P'); f.add(P, 'FRAME', 'A / Home'); f.add(P, 'FRAME', 'D / Twice'); f.add(P, 'FRAME', 'D / Twice');
  const r = await run(f.figma, { mode: 'plan', names: ['A / Home', 'B / New', 'D / Twice'] });
  assert.deepEqual([r.replaced, r.added, r.ambiguous], [['A / Home'], ['B / New'], ['D / Twice']]);
});
test('second sync on the same day reuses the superseded section', async () => {
  const s = basic(); await apply(s.figma);
  const sync2 = s.add(s.P, 'SECTION', SYNC); s.add(sync2, 'FRAME', 'A / Home', { w: 390, h: 844 });
  const firstNew = s.newFrame;
  const r = await apply(s.figma);
  assert.deepEqual(r.replaced, ['A / Home']);
  const park = pageNamed(s.figma, 'Backflow superseded');
  assert.equal(park.children.length, 1); assert.equal(park.children[0].name, 'Superseded 2026-11-15');
  const [a, b] = park.children[0].children;
  assert.deepEqual([a, b], [s.oldFrame, firstNew]);
  assert.equal(b.x - (a.x + a.width), 80);
});
