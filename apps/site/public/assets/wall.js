// Home: the crowd (the hero), "Say a name" in its clearing, the live demo row, the face row, the owned print.
import { hrefFor, Tile, stage, nextBlink, prng, resolve, resolveName, g, traitLine, no, TESTNET, reduced, render, put, nthName, nicknameForId, hashFromName, normalizeName } from './buddies.js';
import { createWall } from '../vendor/toy.js';
import { guard } from './csp.js';
import { scheme } from './site.js';
import { single, feed } from './toys.js';
import { captionMark } from './caption-mark.js';
import { track } from './gaze.js';

/* ================================================================ the crowd */

const box = document.querySelector('.bb-crowd__grid');
const grid = document.querySelector('.bb-wall__grid');
const tag = document.querySelector('.bb-wall__tag');
const R = prng(20261021);
const phone = matchMedia('(max-width: 559px)');

// The crowd is named buddies (frozen names v1: a name is its seed), with testnet v2 tokens #0–16
// scattered through it at fixed, seeded spots. On a phone the crowd is a band, not a scroll marathon.
const SEEDED = phone.matches ? 78 : 279;
const entries = Array.from({ length: SEEDED }, (_, i) => { const name = nthName(i); return { hash: hashFromName(name), token: null, name }; });
for (const t of TESTNET.tokens) entries.splice(Math.floor(R() * (entries.length + 1)), 0, { hash: t.hash, token: t.token, name: t.name });
document.querySelector('[data-bb-count]').textContent = entries.length;

const SIZE = 64;
const cells = [];
const frag = document.createDocumentFragment();
entries.forEach((e, i) => {
  const li = document.createElement('li');
  const a = document.createElement('a');
  a.className = 'bb-wall__cell';
  a.href = hrefFor(e.name, e.token);
  a.tabIndex = i === 0 ? 0 : -1;
  a.dataset.bbGazeTarget = '';   // keyboard: the focused buddy is what everyone looks at
  const span = document.createElement('span');
  span.className = 'bb-buddy';
  a.append(span); li.append(a); frag.append(li);
  guard(span);   // toy.js paints this element itself; keep that markup CSP-clean
  const gen = g(e.hash);
  a.setAttribute('aria-label', `${e.name}, ${e.token != null ? 'owned, ' + no(e.token) + ', testnet, ' : ''}${traitLine(gen)}`);
  const c = { a, span, e, i, gen, shown: 'idle', toy: null, hov: false };
  cells.push(c);
  // v1.3.2: the eyes follow the pointer anywhere on the page (gaze.js); while it's on this buddy, the toy's own hover drives them
  track({ el: span, toy: () => c.toy, hover: () => c.hov });
});
grid.append(frag);

// The page's edges follow the crowd: the header, the clearing and the sections below line up with
// the first and last column, at every width. (A custom property set through CSSOM: CSP-safe.)
function edges() {
  const edge = Math.max(16, Math.round(cells[0].a.getBoundingClientRect().left));
  document.documentElement.style.setProperty('--bb-edge', `${edge}px`);
}
// Full rows: hide crowd buddies from the end (never a testnet token) so the last row is complete.
const clearEl = document.querySelector('.bb-clear');
function fill() {
  cells.forEach(c => { c.a.parentElement.hidden = false; });
  const cs = getComputedStyle(box), cols = cs.gridTemplateColumns.split(' ').length;
  const cell = cells[0].a.offsetWidth, gap = parseFloat(cs.columnGap), r = clearEl.getBoundingClientRect();
  const held = Math.round((r.width + gap) / (cell + gap)) * Math.round((r.height + gap) / (cell + gap));
  let extra = (cells.length + held) % cols;
  for (let i = cells.length - 1; i >= 0 && extra > 0; i--) if (cells[i].e.token == null) { cells[i].a.parentElement.hidden = true; extra--; }
  document.querySelector('[data-bb-count]').textContent = cells.filter(c => !c.a.parentElement.hidden).length;
}
const layout = () => { fill(); edges(); };
layout();
let rz = 0; addEventListener('resize', () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(layout); });

/* -------- the wall's life: renderer 1.7.3's createWall is the only scheduler (the site's stand-in is gone).
   Only on-screen tiles run, at most 8 show a state at once, about 80% stay idle, one error at most, every
   tile on its own seeded day; a tile someone plays with always runs. */
let wall = null;
function mountWall() {
  wall?.destroy();
  wall = createWall({ items: cells.map(c => ({ el: c.span, genome: c.gen, name: c.e.name, size: SIZE })), maxMoving: 8, scheme: scheme() });
  wall.toys.forEach((t, i) => {
    const c = cells[i]; c.toy = t; c.shown = 'idle';
    // the link is the tab stop, the name and the way in; the toy element is only the drawing
    c.span.tabIndex = -1; c.span.removeAttribute('role'); c.span.setAttribute('aria-hidden', 'true');
    t.on('expression', x => { c.shown = x; if (tag.__c === c && tag.dataset.on != null) showTag(c); });
  });
}
mountWall();
document.addEventListener('bb:scheme', mountWall);
window.__bbWall = () => wall.stats();

/* -------- hover / focus: the name tag and its current state */
function showTag(c) {
  const shown = c.shown;
  tag.replaceChildren(
    Object.assign(document.createElement('b'), { textContent: c.e.name }),
    Object.assign(document.createElement('span'), { textContent: `${c.e.token != null ? 'owned · ' + no(c.e.token) + ' · ' : ''}${traitLine(c.gen)}${shown !== 'idle' ? ' · ' + shown : ''}` }));
  const r = c.a.getBoundingClientRect(), w = tag.offsetParent.getBoundingClientRect(), half = tag.offsetWidth / 2 + 8;
  tag.style.left = `${Math.min(Math.max(r.left - w.left + r.width / 2, half), w.width - half)}px`;
  tag.style.top = `${r.bottom - w.top + 8}px`;
  tag.dataset.on = ''; tag.__c = c;
}
const hideTag = () => delete tag.dataset.on;

// The link is the steady hit surface (toy.js repaints its node, so a finger would land on a detached one);
// it feeds the toy mouse-like events. Hover: the eyes follow. Press: a boop. A quick click or tap
// (under 200ms, under 6px) opens the buddy; a press that lasted or travelled was play. Keyboard: Tab
// focuses, Enter opens, Space boops. Touch: a vertical swipe scrolls; press and hold to play.
const QUICK_MS = 200, QUICK_PX = 6;
cells.forEach(c => {
  const a = c.a;
  let down = null;
  c.feed = feed(a, { el: () => (c.toy?.mounted ? c.span : null) });
  a.addEventListener('pointerenter', ev => { if (ev.pointerType === 'mouse') c.hov = true; showTag(c); });
  a.addEventListener('pointerleave', () => { c.hov = false; hideTag(); });
  a.addEventListener('focus', () => showTag(c));
  a.addEventListener('blur', () => hideTag());
  a.addEventListener('pointerdown', ev => { if (!ev.isTrusted) return; down = { t: performance.now(), x: ev.clientX, y: ev.clientY, moved: false }; });
  a.addEventListener('pointermove', ev => { if (!ev.isTrusted) return; if (down && Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > QUICK_PX) down.moved = true; });
  a.addEventListener('click', ev => {
    if (ev.detail === 0) return;                       // Enter on the focused link
    const quick = down && !down.moved && performance.now() - down.t < QUICK_MS && !c.feed.held;
    if (!quick) ev.preventDefault();
    down = null;
  });
  a.addEventListener('keydown', ev => {
    if (ev.key !== ' ') return;
    ev.preventDefault();                               // Space boops, never scrolls
    if (c.toy?.mounted) c.span.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
  });
  a.addEventListener('keyup', ev => { if (ev.key === ' ' && c.toy?.mounted) c.span.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true })); });
});

/* -------- keyboard: one tab stop, arrows move (roving tabindex) */
grid.addEventListener('keydown', ev => {
  const i = cells.findIndex(c => c.a === document.activeElement);
  if (i < 0) return;
  const cols = Math.max(1, Math.round(grid.clientWidth / (cells[0].a.offsetWidth + parseFloat(getComputedStyle(box).columnGap))));
  // the clearing holds cells out of the reading order, so move by position, not by index
  const here = cells[i].a.getBoundingClientRect();
  const near = (dx, dy) => {
    let best = null, bd = Infinity;
    for (const c of cells) {
      const r = c.a.getBoundingClientRect(), x = r.left - here.left, y = r.top - here.top;
      if (dx && (Math.sign(x) !== dx || Math.abs(y) > 2)) continue;
      if (dy && (Math.sign(y) !== dy || Math.abs(x) > 2)) continue;
      const d = Math.abs(x) + Math.abs(y);
      if (d > 0 && d < bd) { bd = d; best = c; }
    }
    return best;
  };
  const j = { ArrowRight: () => cells[i + 1], ArrowLeft: () => cells[i - 1], ArrowDown: () => near(0, 1), ArrowUp: () => near(0, -1), Home: () => cells[0], End: () => cells[cells.length - 1] }[ev.key];
  if (!j) return;
  ev.preventDefault();
  const to = j(); if (!to || cols < 1) return;
  cells[i].a.tabIndex = -1; to.a.tabIndex = 0; to.a.focus();
});


/* ================================================================ say a name: its buddy, and its kin in the crowd */

const say = document.querySelector('#bb-say'), sayEl = document.querySelector('[data-bb-say]'), sayOut = document.querySelector('#bb-say-out');
if (say) {
  const SAY = () => (matchMedia('(max-width: 559px)').matches ? 72 : 96);
  const example = say.placeholder || 'Brass Otto';
  let toy = null, tile = null, shownHash = null, timer = 0;
  track({ el: sayEl, toy: () => toy?.toy, full: true });   // v1.3.2: the name-card preview looks at the pointer, full strength
  const hitFor = () => resolveName(say.value.trim()) || resolveName(example);
  // The preview: a toy you can play with. Each new name snaps in and blinks once (the renderer's own
  // blink, found by scanning its pose); under reduced motion it just snaps.
  const draw = (hit, force = false) => {
    if (hit.hash === shownHash && !force) return;
    shownHash = hit.hash;
    toy?.destroy(); toy = null;
    const size = SAY(), gen = g(hit.hash);
    sayEl.setAttribute('aria-label', `${hit.name}'s buddy`);
    const mount = () => { if (shownHash !== hit.hash) return; tile = null; toy = single(sayEl, gen, { size, name: hit.name }); if (!toy.toy.mounted) { toy.destroy(); toy = null; put(sayEl, render(gen, { size, scheme: scheme() })); } };
    if (reduced()) return mount();
    tile = new Tile(sayEl, hit.hash, { size });
    const at = nextBlink(gen, size, 0);
    if (at == null || !stage.play(tile, { opts: {}, t0: at, dur: 220, end: {}, priority: true, done: mount })) mount();
  };
  const kin = () => {
    // crowd names that share a word starting with what you typed (3+ letters); everyone else steps back
    const q = normalizeName(say.value.trim());
    const hits = q.length >= 3 ? cells.filter(c => normalizeName(c.e.name).split(' ').some(w => q.split(' ').some(p => p.length >= 3 && w.startsWith(p)))) : [];
    const on = new Set(hits);
    for (const c of cells) c.a.parentElement.toggleAttribute('data-dim', hits.length > 0 && !on.has(c));
    sayOut.textContent = hits.length ? `${hits.length} in the crowd share a word with that name.` : '';
  };
  say.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { draw(hitFor()); kin(); }, 120); });
  say.closest('form').addEventListener('submit', ev => {
    ev.preventDefault();
    const hit = hitFor();
    location.href = hrefFor(hit.name, hit.token);
  });
  matchMedia('(max-width: 559px)').addEventListener('change', () => draw(hitFor(), true));
  draw(hitFor());
}

/* ================================================================ Live: the demo row */

const DEMO = [
  { name: 'scout', id: 'demo/scout' }, { name: 'atlas', id: 'demo/atlas' }, { name: 'ledger', id: 'demo/ledger' },
  { name: 'quill', id: 'demo/quill' }, { name: 'harbor', id: 'demo/harbor' },
];
// A runtime script: [ms, agent, state]. needs-you holds until somebody says "seen".
const SCRIPT = [
  [0, 0, 'thinking'], [600, 2, 'working'], [1800, 0, 'working'], [2600, 3, 'speaking'], [4200, 3, 'idle'],
  [5200, 1, 'thinking'], [6400, 2, 'idle'], [7000, 1, 'needs-you'], [8400, 4, 'working'], [9600, 0, 'speaking'],
  [11000, 0, 'idle'], [12200, 4, 'idle'], [13000, 3, 'thinking'], [14800, 3, 'idle'],
];
const LOOP = 16000;
const row = document.querySelector('.bb-demo__row');
const agents = DEMO.map(d => {
  const wrap = document.createElement('div'); wrap.className = 'bb-agent';
  const span = document.createElement('span');
  const name = Object.assign(document.createElement('span'), { className: 'bb-agent__name', textContent: d.name });
  const state = Object.assign(document.createElement('span'), { className: 'bb-agent__state', textContent: 'idle' });
  const seen = Object.assign(document.createElement('button'), { className: 'bb-btn', textContent: 'Seen', hidden: true, type: 'button' });
  wrap.append(span, name, state, seen); row.append(wrap);
  // an agent's face: its id gives a nickname, and the nickname is the seed
  const tile = new Tile(span, hashFromName(nicknameForId(d.id)), { size: 48, list: true, label: `${d.name}, idle` });
  const a = { ...d, tile, state, seen, cur: 'idle' };
  seen.addEventListener('click', () => set(a, 'idle', true));
  return a;
});
function set(a, s, force = false) {
  if (a.cur === s) return;
  if (a.cur === 'needs-you' && !force) return;   // held until seen
  const from = { state: a.cur };
  a.cur = s; a.tile.rest = { state: s };
  a.tile.label = `${a.name}, ${s}`;
  a.state.textContent = s;
  if (s === 'needs-you') a.state.dataset.loud = ''; else delete a.state.dataset.loud;
  a.seen.hidden = s !== 'needs-you';
  stage.play(a.tile, { opts: { state: s, from }, dur: 1100, end: { state: s }, priority: true })
    || a.tile.paint();
}
const demoBox = document.querySelector('.bb-demo');
let demoOn = false, demoStart = 0, demoIdx = 0;
new IntersectionObserver(([x]) => { demoOn = x.isIntersecting; if (demoOn) stage.wake(); }, { threshold: .3 }).observe(demoBox);
if (reduced()) {
  // still: show a frozen moment of the script, poses kept
  set(agents[0], 'working'); set(agents[1], 'needs-you'); set(agents[3], 'speaking'); set(agents[4], 'thinking');
} else {
  stage.tickers.add(now => {
    if (!demoOn || reduced()) return;
    if (!demoStart) demoStart = now;
    let el = now - demoStart;
    if (el >= LOOP) { demoStart = now; demoIdx = 0; el = 0; }
    while (demoIdx < SCRIPT.length && SCRIPT[demoIdx][0] <= el) { const [, i, s] = SCRIPT[demoIdx++]; set(agents[i], s); }
  });
}
// needs-you re-nudges every 12s while it waits (the renderer's own rule, played here on a slow clock)
setInterval(() => {
  if (reduced()) return;
  for (const a of agents) if (a.cur === 'needs-you' && !stage.active.has(a.tile)) stage.play(a.tile, { opts: { state: 'needs-you' }, t0: 12000, dur: 720, end: { state: 'needs-you' } });
}, 12000);

/* ================================================================ Face row, Owned print */

const sampleName = nicknameForId('support-bot-7');
document.querySelectorAll('[data-bb-sample-name]').forEach(el => { el.textContent = sampleName; });
document.querySelectorAll('[data-bb-sample]').forEach(el => new Tile(el, hashFromName(sampleName), { size: +el.dataset.size, list: +el.dataset.size <= 32 }));

const printEl = document.querySelector('[data-bb-print]');
if (printEl) {
  const t = resolve(printEl.dataset.bbPrint);
  // at this size the caption's x-height is far under 14px, so the wordmark's o is the plain letter
  const mark = captionMark(168);
  const subline = `${no(t.token)} · ${traitLine(g(t.hash))}`;
  // v1.3.2 final: the print is the link's artwork (aria-hidden); the link's own name starts with the caption it shows
  // (title, then subline), so voice control's "Trench Trawler" finds it, and it goes straight to the page
  const paint = () => { put(printEl, render(g(t.hash), { art: true, size: 168, token: t.token, scheme: scheme(), caption: { title: t.name, subline, mark } })); printEl.querySelector('svg')?.setAttribute('aria-hidden', 'true'); };
  printEl.setAttribute('aria-label', `${t.name} ${subline}, the print. Open the portrait`);
  printEl.href = hrefFor(t.name, t.token);
  paint(); document.addEventListener('bb:scheme', paint);
}
