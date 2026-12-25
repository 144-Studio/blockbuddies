// Gaze (v1.3.2): every buddy in view looks at the pointer, from wherever it is on the page.
// The eyes only: no state, mood, pull or body move ever starts here, so the wall's ≤8 moving cap is untouched,
// blinks and the life sim keep running underneath, and nothing here pauses them.
//
//   track({ el, toy: () => toy, full, hover, look }) -> untrack()
//     el: the toy's own element; full: no falloff, never sly; hover(): the toy is fed by its own hover now;
//     look(on): called when it starts and stops looking away from centre
//
// The look is toy.js's own gaze input, clamped by its clampLook, and toy.js's pose() narrows the eyes near
// the edge as for any look. toy.js has no public look call yet: snap() is the one seam (see the site README, v1.3.2).
//
// Ripple: a buddy follows the pointer as it was min(250, d/10) ms ago (d in px) plus a seeded 0-60ms, a
// delay line, so a moving pointer sends a wave out and every look retargets mid-flight, never queued.
// Falloff: full strength within 240px, easing to 40% at the far edge of the viewport.
// Sly buddies (the renderer's temperament, about 1 in 7) break rank once per approach: about 1s late, or
// a glance away and back. Release: 3s with no movement (2s after a tap), or the pointer leaving the
// window: back to centre, staggered over 1.2s. Keyboard: the focused wall buddy is the target.
// Reduced motion: no tracking at all. Perf: passive listeners, one rAF, only buddies in view, a repaint
// budget that follows the frame time, and no work once the pointer has been still for ~1.6s.
import { clampLook, pose, MS } from '../vendor/toy.js';
import { eyeBoxes, behaviour, render } from '../vendor/render.js';
import { stream } from '../vendor/genome.js';

export const GAZE = { near: 240, far: 0.4, rippleMax: 250, ripplePer100: 10, jitter: 60, idle: 3000, tapHold: 2000, stagger: 1200, late: 1000, glance: 520, max: 0.05, tau: 36, tauBack: 120, step: 0.5, slow: 18, up: 0.25, down: 0.6, minBudget: 0.25, maxBudget: 48, ms: 1.2 };
const mq = matchMedia('(prefers-reduced-motion: reduce)');
const items = new Set();

let hist = [], session = 0, since = 0, lastMove = -1e9, idleMs = GAZE.idle, releaseAt = null, raf = 0, timer = 0, off = false, ptr = null, lastFrame = 0, lastWork = 0, budget = 12, credit = 0, paints = 0, patched = 0;
let vw = innerWidth, vh = innerHeight, sx = scrollX, sy = scrollY;   // cached: reading scrollX in a frame forces a layout
const live = () => releaseAt == null && ptr != null;

/**
 * Show look v (toy units, 0.05 = the toy's full reach) on one toy now. The look is the toy's own gaze
 * state, clamped by toy.js's clampLook (inside the face, per direction); the drawing is toy.js's pose()
 * through render.js's render(), so the eyes narrow near the edge exactly as for any look. gaze.js does
 * its own smoothing in steps of ~0.35px on screen. A resting toy is patched in place: only the eye group's
 * transform and the eyes' attributes change, when the rest of the markup is the same as what's on screen
 * (else, and whenever the toy is animating, toy.js repaints it itself). toy.js has no public look call yet:
 * snap() is the one seam (see the site README, v1.3.2).
 */
const EYE = /<(\w+)([^>]*?)\sdata-eye="([lr])"([^>]*?)\/>/g, EYEG = /<g transform="([^"]*)">(?=<\w+[^>]*data-eye)/;
const skel = h => h.replace(EYE, '<$1 data-eye="$3"/>').replace(EYEG, '<g EYEG>');
const ATTR = /([\w:-]+)="([^"]*)"/g;
const schemeOf = el => (el.classList.contains('bb-dark') ? 'dark' : 'light');
function snap(it, v, t) {
  const toy = it.toy();
  if (!toy?.mounted) return;
  const s = toy.state, L = clampLook(s.g, s.size, v), was = !!it.shown;
  const before = !toy.animating && it.node !== it.el.firstElementChild ? skel(render(s.g, { ...pose(s, t), scheme: schemeOf(it.el) })) : null;
  s.gz = { a: L, b: L, at: t, d: 0, n: null, len: 0 };
  it.shown = v[0] || v[1] ? v : null; it.cur = it.shown ? it.cur || v : null;
  if (it.look && was !== !!it.shown) it.look(!!it.shown);   // the print lifts its toy while it looks
  if (toy.animating) { it.node = null; return; }   // toy.js is painting every frame: the new look shows on its next one
  const html = render(s.g, { ...pose(s, t), scheme: schemeOf(it.el) }), sk = skel(html), svg = it.el.firstElementChild;
  if (svg && before != null) { it.node = svg; it.sk = before; }   // adopt what toy.js last painted
  if (svg && svg === it.node && sk === it.sk && patch(svg, html)) { patched++; return; }
  it.node = null;
  it.el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Unidentified' }));   // a no-op input: toy.js repaints on its next frame
}
/** Move the eyes in place: the eye group's transform and each eye's attributes, from toy.js's own markup. */
function patch(svg, html) {
  const els = svg.querySelectorAll('[data-eye]'), tags = [...html.matchAll(EYE)];
  if (!els.length || els.length !== tags.length || tags.some((m, i) => els[i].tagName !== m[1] || els[i].getAttribute('data-eye') !== m[3])) return false;
  const g = els[0].parentNode, m = EYEG.exec(html);
  if (!!m !== g.hasAttribute('transform')) return false;
  if (m && g.getAttribute('transform') !== m[1]) g.setAttribute('transform', m[1]);
  tags.forEach((t, i) => {
    const el = els[i], want = new Map([...(t[2] + ' ' + t[4]).matchAll(ATTR)].map(a => [a[1], a[2]]));
    for (const a of [...el.attributes]) if (a.name !== 'data-eye' && !want.has(a.name)) el.removeAttribute(a.name);
    for (const [k, v] of want) if (el.getAttribute(k) !== v) el.setAttribute(k, v);
  });
  return true;
}
const eyeAt = s => { const { eyes } = eyeBoxes(s.g, s.size); return [(eyes[0].cx + eyes[1].cx) / 2, eyes[0].cy]; };

/** The eyes' midpoint in page coordinates (cached; invalidated by resize and a new approach). */
function posOf(it) {
  if (it.pos) return it.pos;
  const toy = it.toy(); if (!toy?.mounted) return null;
  const r = (it.el.firstElementChild || it.el).getBoundingClientRect(), E = it.eye || (it.eye = eyeAt(toy.state));
  return (it.pos = { x: r.left + sx + E[0] * r.width, y: r.top + sy + E[1] * r.height, px: r.width || 1 });
}
function seed(it) {
  const toy = it.toy(); if (!toy?.mounted) return false;
  const h = toy.state.g.hash;
  if (it.hash !== h) { it.hash = h; it.jit = stream(h, 'site.gaze.jitter')() * GAZE.jitter; it.sly = behaviour(toy.state.g).temperament === 'sly'; it.eye = null; it.pos = null; }
  if (it.sess !== session) {
    it.sess = session;
    it.mode = it.sly && !it.full ? (stream(h, `site.gaze.sly.${session}`)() < 0.5 ? 'late' : 'glance') : null;
    it.turn = (stream(h, `site.gaze.turn.${session}`)() < 0.5 ? 1 : -1) * (0.6 + 0.3 * stream(h, `site.gaze.amt.${session}`)());
    it.back = stream(h, `site.gaze.back.${session}`)() * GAZE.stagger;
  }
  return true;
}
/**
 * The buddies in view, from the cached page positions (no IntersectionObserver of our own: the wall's
 * createWall already runs one over the same 296 tiles, and a second one doubled that per-frame cost).
 */
let viewList = null;   // cached; dropped on scroll, resize and a new approach
function inView() {
  if (viewList) return viewList;
  const out = (viewList = []), top = sy - 80, bot = sy + vh + 80;
  for (const it of items) { const P = posOf(it); if (P && P.y + P.px > top && P.y - P.px < bot && P.x + P.px > sx - 80 && P.x - P.px < sx + vw + 80) out.push(it); }
  return out;
}
/** The pointer (page coords) as it was at time T: the delay line. */
function at(T) {
  let lo = 0, hi = hist.length - 1;
  if (hi < 0 || hist[0].t > T) return null;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (hist[m].t <= T) lo = m; else hi = m - 1; }
  return hist[lo];
}
const ZERO = [0, 0];
const smooth = u => { u = Math.max(0, Math.min(1, u)); return u * u * (3 - 2 * u); };

/** Where this buddy wants to look now (null: hold where it is). */
function goalOf(it, now, here, far) {
  const P = posOf(it); if (!P) return null;
  if (releaseAt != null) return now >= releaseAt + it.back ? ZERO : null;
  const d0 = Math.hypot(here.x - P.x, here.y - P.y);
  const delay = (it.mode === 'late' ? GAZE.late : Math.min(GAZE.rippleMax, (GAZE.ripplePer100 * d0) / 100)) + it.jit;
  if (now - delay < since) return null;   // the wave hasn't reached it yet
  const p = at(now - delay); if (!p) return null;
  if (p === it.sample && it.goal && !(it.mode === 'glance' && now < since + delay + GAZE.glance + 20)) return it.goal;   // same pointer sample: same goal
  it.sample = p;
  const vx = p.x - P.x, vy = p.y - P.y, d = Math.hypot(vx, vy) || 1;
  const k = it.full ? 1 : 1 - (1 - GAZE.far) * smooth((d - GAZE.near) / (far - GAZE.near));
  let m = GAZE.max * Math.min(1, d / (0.45 * P.px)) * k, ux = vx / d, uy = vy / d;
  // sly, glance: once per approach the first look goes the other way, then comes back
  if (it.mode === 'glance' && now < since + delay + GAZE.glance) { const a = Math.atan2(uy, ux) + Math.PI * it.turn; ux = Math.cos(a); uy = Math.sin(a); m = GAZE.max * 0.8; }
  return (it.goal = [ux * m, uy * m]);
}

function frame() {
  raf = 0;
  if (off || mq.matches || document.hidden) return;
  const now = performance.now(), dt = Math.min(50, now - (lastWork || now - 16.7)), here = hist[hist.length - 1];
  // the budget follows the frame time: a slow device repaints fewer buddies per frame, biggest error first
  if (lastFrame && now - lastFrame < 100) budget = now - lastFrame > GAZE.slow ? Math.max(GAZE.minBudget, budget * GAZE.down) : Math.min(GAZE.maxBudget, budget + GAZE.up);
  lastFrame = now;
  if (!here) return;
  // spend at most GAZE.ms of this frame and `budget` repaints (credit carries over, so a slow device still moves);
  // a frame that can't afford one repaint does no gaze work at all
  credit = Math.min(credit + budget, Math.max(1, budget));
  if (credit < 1) { raf = requestAnimationFrame(frame); return; }
  lastWork = now;
  const far = Math.max(GAZE.near + 1, ...[[0, 0], [vw, 0], [0, vh], [vw, vh]].map(([x, y]) => Math.hypot(here.x - sx - x, here.y - sy - y)));
  const want = [];
  let pending = releaseAt == null && (now - lastMove < GAZE.late + GAZE.jitter + GAZE.glance || now < since + GAZE.late + GAZE.jitter + GAZE.glance);
  const view = inView(), seen = releaseAt == null ? null : new Set(view);
  for (const it of releaseAt == null ? view : items) {
    if (!seed(it)) continue;
    if (releaseAt != null && !seen.has(it)) { if (it.shown) snap(it, [0, 0], now); continue; }
    if (it.hover?.()) { it.hv = true; continue; }
    // just left the pointer's own hover: pick up from the centre, and again once toy.js's leave drift has played (1.5s)
    if (it.hv) { it.hv = false; it.cur = it.shown = null; it.redo = now + MS.drift + 60; setTimeout(wake, MS.drift + 80); }
    if (it.redo && now >= it.redo) { it.redo = 0; it.cur = it.shown = null; }
    const goal = goalOf(it, now, here, far);
    if (!goal) { if (releaseAt != null && it.shown) pending = true; continue; }
    if (goal === it.done) continue;   // settled on this goal already
    const cur = it.cur || [0, 0], a = 1 - Math.exp(-dt / (releaseAt != null ? GAZE.tauBack : GAZE.tau));
    let nx = cur[0] + (goal[0] - cur[0]) * a, ny = cur[1] + (goal[1] - cur[1]) * a;
    const px = it.pos.px, left = Math.hypot(goal[0] - nx, goal[1] - ny) * px;
    if (left < 0.05) { nx = goal[0]; ny = goal[1]; } else { pending = true; it.done = null; }
    it.cur = [nx, ny];
    const S = it.shown || [0, 0], err = Math.hypot(nx - S[0], ny - S[1]) * px;
    if (err >= GAZE.step || (err > 0.01 && left < 0.05)) want.push([err, it, goal]);
    else if (left < 0.05) it.done = goal;
  }
  want.sort((x, y) => y[0] - x[0]);
  const t0 = performance.now();
  for (let i = 0; i < want.length; i++) {
    const it = want[i][1];
    if (credit < 1 || performance.now() - t0 > GAZE.ms) { pending = true; break; }
    const v = it.cur, g = want[i][2];
    credit--; snap(it, v, now); paints++;
    if (v[0] === g[0] && v[1] === g[1]) it.done = g;
  }
  if (pending) raf = requestAnimationFrame(frame);
  else if (releaseAt != null) { ptr = null; hist = []; releaseAt = null; lastFrame = lastWork = 0; }
  else { lastFrame = lastWork = 0; armRelease(); }
}
function armRelease() { clearTimeout(timer); timer = setTimeout(() => { if (ptr) { releaseAt = performance.now(); wake(); } }, Math.max(0, lastMove + idleMs - performance.now())); }
const wake = () => { if (!raf && !off && !mq.matches) raf = requestAnimationFrame(frame); };

/** A new pointer position (client coords). hold: how long it stays engaged with no movement. */
function point(x, y, hold = GAZE.idle) {
  if (off || mq.matches) return;
  const now = performance.now();
  if (!live()) { session++; since = now; hist = []; viewList = null; for (const it of items) { it.pos = null; it.goal = it.done = it.sample = null; } }
  releaseAt = null; clearTimeout(timer);
  ptr = { x, y }; lastMove = now; idleMs = hold;
  hist.push({ t: now, x: x + sx, y: y + sy });
  if (hist.length > 240) hist = hist.filter(h => now - h.t < GAZE.late + GAZE.jitter + 200);
  wake();
}
function leave() { if (!live()) return; clearTimeout(timer); releaseAt = performance.now(); wake(); }
const resetAll = () => { cancelAnimationFrame(raf); raf = 0; clearTimeout(timer); const now = performance.now(); for (const it of items) if (it.shown) snap(it, [0, 0], now); for (const it of items) it.cur = null; ptr = null; hist = []; releaseAt = null; lastFrame = 0; };

// One passive pointer handler; the work is coalesced into the one rAF (each event only adds a sample to the delay line).
let tap = null;
const onPointer = e => {
  if (!e.isTrusted) return;   // toys.js feeds toys synthetic mouse events: never gaze on those
  if (e.type === 'pointermove') { if (e.pointerType === 'touch') { if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 10) tap = null; return; } point(e.clientX, e.clientY); return; }
  if (e.type === 'pointerdown') { if (e.pointerType === 'touch') tap = { x: e.clientX, y: e.clientY, t: performance.now() }; else point(e.clientX, e.clientY); return; }
  if (e.type === 'pointerup') { if (e.pointerType === 'touch' && tap && performance.now() - tap.t < 600) point(tap.x, tap.y, GAZE.tapHold); tap = null; return; }
  if (e.type === 'pointercancel') tap = null;
};
for (const t of ['pointermove', 'pointerdown', 'pointerup', 'pointercancel']) addEventListener(t, onPointer, { passive: true });
// leaving the window: the pointer has gone (relatedTarget null on the document)
document.addEventListener('pointerout', e => { if (e.isTrusted && !e.relatedTarget && e.pointerType !== 'touch') leave(); }, { passive: true });
addEventListener('blur', leave);
// a scroll under a resting pointer moves the buddies, not the pointer: the pointer's page position moves
addEventListener('scroll', () => { sx = scrollX; sy = scrollY; viewList = null; if (live() && ptr && performance.now() - lastMove < idleMs) { const now = performance.now(); hist.push({ t: now, x: ptr.x + sx, y: ptr.y + sy }); wake(); } }, { passive: true });
addEventListener('resize', () => { vw = innerWidth; vh = innerHeight; sx = scrollX; sy = scrollY; viewList = null; for (const it of items) { it.pos = null; it.eye = null; } }, { passive: true });
// keyboard: the focused buddy is the target
document.addEventListener('focusin', e => {
  const t = e.target.closest?.('[data-bb-gaze-target]'); if (!t) return;
  const r = t.getBoundingClientRect(); point(r.left + r.width / 2, r.top + r.height / 2);
});
mq.addEventListener('change', () => { if (mq.matches) resetAll(); });

/** Follow the pointer with this toy. Returns untrack(). */
export function track(it) {
  items.add(it); viewList = null; if (live()) wake();
  return () => { items.delete(it); viewList = null; };
}
/** For the checks: what gaze is doing, and a switch (off: no tracking, eyes back to centre). */
window.__bbGaze = {
  stats: () => ({ items: items.size, inView: inView().length, looking: [...items].filter(i => i.shown).length, live: live(), releasing: releaseAt != null, session, raf: !!raf, budget: +budget.toFixed(1), paints, patched }),
  off(v = true) { off = !!v; if (off) resetAll(); },
};
