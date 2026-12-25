// Block Buddies toy mode v1 (spec 2026-10-17). Zero dependencies.
//
//   createToy(el, genome, { size, scheme, name, wall, host }) -> { destroy, setState, on, mounted }
//
// Five verbs (look, boop, grab, too much, keys) and four unlisted eggs (fix it, block party,
// nickname, x-ray). The core is pure and runs in node:
//   initToy(g, opts) -> toyState;  react(toyState, inputEvent, t) -> toyState
//   pose(toyState, t) -> render opts;  status(toyState, t) -> { anim, wake }
// Randomness: sfc32 seeded from the hash plus an event counter (genome.js `stream`); temperament
// (calm / bright / sly, the renderer's behaviour stream) scales every amplitude. No Math.random, no clock.
// One reaction at a time, plus gaze: new input retargets mid-flight and never queues.

import { stream, css, deltaE, isSignalOrange } from './genome.js';
import { render, behaviour, eyeBoxes, blockAt, SHOWN_LABEL, STATES, MOODS, ERROR_RED, GAZE_BOW, blinkOpen, BLINK_MS, speechLength } from './render.js';
import { lifeAt, lifeName, soloLife } from './life.js';

export const TOY_VERSION = 'bb-toy 1.4.1 (2026-10-22)';
const LOOPS = new Set(['thinking', 'working', 'speaking']);
const WALL_OK = new Set(['open', 'poke']);
const AMP = { calm: 0.7, bright: 1.15, sly: 1 };
const PULL_MAX = 0.2, TEMPER_PULL = { calm: 0.9, bright: 1.1, sly: 1 };
/** 1.7.3 (audit P1-6): a release is a swipe only when it is fast (tiles/s along its axis) and long enough. */
export const SWIPE = { speed: 0.8, dist: 0.15, window: 100 };
const KONAMI = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];
/** Timings (ms) and thresholds, from the spec. */
export const MS = { blink: BLINK_MS, slowBlink: 420, reducedBlink: 120, wink: 240, squashIn: 90, startleIn: 80, pupils: 300, spring: 470, release: 600, hop: 520, glad: 700, slide: 760, mood: 1500, state: 3000, error: 1200, shake: 600, reassemble: 400, dizzy: 1200, scribble: 1200, partyStagger: 90, confetti: 900, drift: 1500, gaze: 110, back: 450, rest: 4000, fixWindow: 1500, puzzleSnap: 160, xIn: 200, xOut: 150, note: 2000, reduced: 600, double: 300 };
/** The keys `?` lists (the eggs stay unlisted). */
export const KEY_LIST = [['Space', 'boop'], ['Arrows', 'look'], ['Shift + arrows', 'slide'], ['Enter', 'speak'], ['Esc', 'rest'], ['1–7', 'states'], ['8–0', 'moods'], ['C', 'celebrate'], ['H', 'hop'], ['W', 'wink'], ['P', 'pull'], ['S', 'startle'], ['D', 'dizzy'], ['?', 'close']];
/** Every pointer reaction and the key that does the same (keyboard parity; tested). */
export const KEY_FOR = { look: 'Arrows', boop: 'Space', hop: 'H', wink: 'W', pull: 'P', slide: 'Shift+arrows', celebrate: 'C', sheepish: '0', break: 'Space x5 in 2s', dizzy: 'D', startle: 'S', puzzle: 'arrows within 1.5s of a break', move: 'arrows (in the puzzle)', open: 'Enter or Space (wall)' };
const IDLE = { state: 'idle' };
/** 1.4.0: say(text) keeps speaking this long past its sequence (the settle in, and a beat on the closed line). */
export const SAY_TAIL = 500;
/** 1.4.0: the longest text say() lip-syncs. */
export const SAY_MAX = 280;

/* ---------------------------------------------------------------- maths */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** A size option as a finite number (a numeric string counts), else the default. */
const sizeOr = (v, d) => { const n = typeof v === 'string' && v.trim() ? +v : v; return Number.isFinite(n) ? n : d; };
const easeOut = u => 1 - (1 - clamp(u, 0, 1)) ** 3;
const easeIn = u => clamp(u, 0, 1) ** 3;
/** A damped spring (mass 1) from x0 at rest velocity: { stiffness, damping } as in the spec. Overshoots once at ζ ≈ 0.6. */
const spring = (x0, k, c, ms, v0 = 0) => { const t = ms / 1000, w = Math.sqrt(k), z = c / (2 * w), wd = w * Math.sqrt(1 - z * z); return Math.exp(-z * w * t) * (x0 * Math.cos(wd * t) + ((v0 + z * w * x0) / wd) * Math.sin(wd * t)); }; // v0 (1.7.3): the throw
const M = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const Tr = (x, y) => [1, 0, 0, 1, x, y], Ro = d => { const r = (d * Math.PI) / 180; return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]; }, Sc = (x, y) => [x, 0, 0, y, 0, 0];
/** Volume-preserving stretch k along angle a (deg), anchored at point (x, y) of the 0..100 drawing: sx·sy = 1. */
const stretchAt = (k, a, x, y) => [Tr(x, y), Ro(a), Sc(k, 1 / k), Ro(-a), Tr(-x, -y)].reduce(M);

/* ---------------------------------------------------------------- per-genome constants */

const cache = new WeakMap();
function info(g, size) {
  let c = cache.get(g);
  if (c && c.size === size) return c;
  const D = g.derived, Bh = behaviour(g), { eyes } = eyeBoxes(g, size), fi = D.fbI, pts = [];
  for (const e of eyes) for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2, s = Math.sin(a), r = e.w / 2;
    pts.push([e.cx + Math.cos(a) * r, e.cy + s * r + Math.sign(s) * Math.max(0, e.h / 2 - r)]);
  }
  // How far the pupils can look in 16 directions and stay inside the face (binary search, 90%).
  const reach = [];
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2, cx = Math.cos(a), cy = Math.sin(a);
    let lo = 0, hi = 0.05;
    for (let j = 0; j < 9; j++) { const m = (lo + hi) / 2; if (pts.every(([x, y]) => blockAt(g, x + cx * m, y + cy * m, size) === fi)) lo = m; else hi = m; }
    reach.push(lo * 0.9);
  }
  // Confetti tones: the buddy's own, never the crimson or the Signal orange.
  // 1.7.3 (audit P1-12): confetti must show: only tones at least ΔE 20 from the ground it falls over,
  // else the buddy's ink and paper (never the crimson or Signal orange)
  const pool = D.blocks.flatMap(b => [b.tone, b.plate]).concat(D.palette.ink, D.palette.paper);
  let tones = [...new Map(pool.filter(x => x && !isSignalOrange(x) && deltaE(x, ERROR_RED) >= 15 && deltaE(x, D.palette.ground) >= 20).map(x => [css(x), x])).keys()];
  if (!tones.length) tones = [css(deltaE(D.palette.ink, D.palette.ground) >= deltaE(D.palette.paper, D.palette.ground) ? D.palette.ink : D.palette.paper)];
  c = { size, a: AMP[Bh.temperament], temperament: Bh.temperament, hopA: Bh.hop, reach, fi, n: D.n, eyeAt: [(eyes[0].cx + eyes[1].cx) / 2, eyes[0].cy],
    others: D.blocks.map((b, i) => i).filter(i => i !== fi), tones: tones.length ? tones : [css(D.face.color)],
    cols: D.blocks.map(b => (b.c + b.w / 2) / D.n), rows: D.blocks.map(b => (b.r + b.h / 2) / D.n) };
  cache.set(g, c);
  return c;
}
/** Clamp a look inside the face, per direction. Play may look down (toys borrow channels on a token page). */
const reachAt = (I, x, y) => { const f = (((Math.atan2(y, x) / (Math.PI * 2)) * 16) % 16 + 16) % 16; return Math.min(I.reach[Math.floor(f) % 16], I.reach[Math.ceil(f) % 16]); };
export function clampLook(g, size, [x, y]) {
  const I = info(g, size), m = Math.hypot(x, y);
  if (!m) return [0, 0];
  const r = Math.min(m, reachAt(I, x, y));
  return [(x / m) * r, (y / m) * r];
}
/**
 * 1.7 foreshortening: as the look nears the edge of its range the eyes narrow along the way they
 * travel (width near left/right, height near top/bottom), down to 80% at the very edge, as if the
 * face's curved surface turned away. u² keeps the middle of the range untouched.
 */
export const FORE_MIN = 0.8;
export function foreshorten(g, size, [x, y]) {
  const m = Math.hypot(x, y), r = m && reachAt(info(g, size), x, y);
  if (!m || !r) return [1, 1];
  const u = Math.min(1, m / r) ** 2, c = x / m, s = y / m, k = 1 - FORE_MIN;
  return [+(1 - k * u * c * c).toFixed(4), +(1 - k * u * s * s).toFixed(4)];
}

/* ---------------------------------------------------------------- the sliding puzzle (egg: fix it) */

// `gone` is the block the break flung off the tile on a layout with no empty cell: it is the hole.
const cellsFree = (D, pos, i, r, c, gone = -1) => {
  const b = D.blocks[i];
  if (i === gone || r < 0 || c < 0 || r + b.h > D.n || c + b.w > D.n) return false;
  return D.blocks.every((o, j) => j === i || j === gone || r + b.h <= pos[j][0] || pos[j][0] + o.h <= r || c + b.w <= pos[j][1] || pos[j][1] + o.w <= c);
};
const DIRS = [[0, -1], [0, 1], [-1, 0], [1, 0]];
const legal = (D, pos, gone = -1) => D.blocks.flatMap((b, i) => DIRS.filter(([dr, dc]) => cellsFree(D, pos, i, pos[i][0] + dr, pos[i][1] + dc, gone)).map(d => [i, d]));
const homeOf = D => D.blocks.map(b => [b.r, b.c]);
const solved = (D, pos) => pos.every((p, i) => p[0] === D.blocks[i].r && p[1] === D.blocks[i].c);
function scramble(D, R, gone = -1) {
  const pos = homeOf(D);
  let last = null;
  for (let k = 0; k < 40 && (k < 10 || solved(D, pos)); k++) {
    const L = legal(D, pos, gone).filter(([i, d]) => !(last && last[0] === i && last[1][0] === -d[0] && last[1][1] === -d[1]));
    if (!L.length) break;
    const [i, d] = L[Math.floor(R() * L.length)];
    pos[i] = [pos[i][0] + d[0], pos[i][1] + d[1]]; last = [i, d];
  }
  return solved(D, pos) ? null : pos;
}

/* ---------------------------------------------------------------- state */

const cp = s => Object.defineProperty(JSON.parse(JSON.stringify(s)), 'g', { value: s.g });
const rng = (s, tag = '') => stream(s.g.hash, `toy.${tag}${s.n}`);

export function initToy(g, { size = 160, reduced = false, wall = false, host = null, name = '' } = {}) {
  const s = { n: 0, size: sizeOr(size, 160), reduced: !!reduced, wall: !!wall, host: host || null, name: String(name || '').toLowerCase().replace(/[^a-z0-9]/g, ''),
    ex: { k: IDLE, at: 0, until: null, then: null }, prev: null, rt: null, act: null,
    gz: { a: [0, 0], b: [0, 0], at: 0, d: 0 }, bl: null, xr: { on: 0, at: -1e9, v0: 0 }, hover: false, ptr: null, entry: null, leave: null, rest: null, scrib: null,
    press: null, clicks: [], kon: 0, typed: '', broke: null, pz: null, note: null, help: false, opens: 0, last: null };
  return Object.defineProperty(s, 'g', { value: g });
}

/**
 * 1.4.0 (renderer 1.10 mouths): every speaking expression is its own utterance, seeded from the buddy and the moment it
 * began (`${hash}:${at}`), so each Enter, each runtime or life-sim speaking stretch and each say() says something new,
 * and the same inputs always replay the same mouth. say(text) lip-syncs its text.
 * 1.4.1: under reduced motion the toy holds one half-open shape while it speaks (speech { hold: 'half' }), as the site
 * does, instead of whichever snapped shape (often the wide one) its single repaint caught.
 */
const speechOf = (s, c) => (c.k.state === 'speaking' ? s.reduced ? { hold: 'half' } : { seed: `${s.g.hash}:${Math.round(c.at)}`, ...(s.say && s.say.at === c.at && s.say.text ? { text: s.say.text } : {}) } : undefined);
/** The expression a person sees: a runtime state always wins; then play; then a runtime mood. */
const cur = s => (s.rt && s.rt.k.state && s.rt.k.state !== 'idle' ? s.rt : s.ex.k !== IDLE && (s.ex.k.state !== 'idle' || s.ex.k.mood || s.ex.k.event) ? s.ex : s.rt || s.ex);
const blocked = s => s.host === 'dorkos' && s.rt && s.rt.k.state && s.rt.k.state !== 'idle'; // runtime state wins: no play
function setExpr(s, node, t) {
  const c = cur(s);
  s.prev = { k: c.k, t: Math.max(0, t - c.at), speech: speechOf(s, c) };
  s.ex = { k: node.k || IDLE, at: t, until: node.dur != null ? t + node.dur : null, then: node.then || null, settle: node.settle || 0, held: !!node.held };
  if (node.act) startAct(s, { ...node.act }, t);
}
/**
 * The gaze at t. 1.7: a move travels on a gentle arc, not a straight line, as if the eyes rode a
 * curved face: it bows off the chord by GAZE_BOW of its length at the middle and lands exactly
 * on the target. The bow is outward, away from the face's centre (a great circle on a dome seen
 * head on); a move through the centre bows up, toward the brow. Reduced motion: no move, no arc.
 */
const gazeAt = (s, t) => {
  const G = s.gz, e = G.d ? easeOut((t - G.at) / G.d) : 1, b = G.d && G.n ? GAZE_BOW * G.len * Math.sin(Math.PI * e) : 0;
  return [G.a[0] + (G.b[0] - G.a[0]) * e + (b && G.n[0] * b), G.a[1] + (G.b[1] - G.a[1]) * e + (b && G.n[1] * b)];
};
function lookTo(s, v, t, d) {
  const a = gazeAt(s, t), b = clampLook(s.g, s.size, v), cx = b[0] - a[0], cy = b[1] - a[1], len = Math.hypot(cx, cy);
  let n = len ? [-cy / len, cx / len] : null;
  if (n) { const side = n[0] * (a[0] + b[0]) + n[1] * (a[1] + b[1]); if (side < -1e-9 || (Math.abs(side) <= 1e-9 && (n[1] > 0 || (n[1] === 0 && n[0] < 0)))) n = [-n[0], -n[1]]; }
  s.gz = { a, b, at: t, d: s.reduced ? 0 : d, n, len };
}
function blink(s, t, slow, plain) {
  // 1.7.2: reduced motion still blinks, as one closed frame held MS.reducedBlink (no tween)
  if (s.reduced) { s.bl = { at: t, d: MS.reducedBlink, snap: true }; return; }
  const I = info(s.g, s.size);
  if (!plain && I.temperament === 'sly' && rng(s, 'w')() < 0.3) return startAct(s, { k: 'wink', side: rng(s, 'ws')() < 0.5 ? 0 : 1 }, t); // sly: 30% of blinks are winks
  s.bl = { at: t, d: slow ? MS.slowBlink : MS.blink };
}

/* ---------------------------------------------------------------- the one reaction slot */

/** How long an act runs (ms). Reduced motion: every reaction is its pose, held 600ms. */
function actDur(s, A) {
  if (s.reduced && A.k !== 'pull') return MS.reduced;
  switch (A.k) {
    case 'squash': case 'startle': return (A.k === 'squash' ? MS.squashIn : MS.startleIn) + MS.spring;
    case 'release': return MS.release;
    case 'hop': case 'pop': return MS.hop;
    case 'wink': return MS.wink;
    case 'slide': return MS.slide;
    case 'shake': return MS.shake;
    case 'dizzy': return MS.dizzy;
    case 'party': return MS.hop + MS.partyStagger * (s.g.derived.blocks.length - 1) + MS.confetti;
    case 'carry': return A.cd || 150;
    case 'pull': return Infinity;
    default: return 0;
  }
}
const live = (s, t) => s.act && t < s.act.at + actDur(s, s.act);
/** Start a reaction: it replaces the running one, which hands over where it was (retarget, never queue). */
function startAct(s, A, t) {
  const old = live(s, t) ? overlay(s, t, true) : null;
  A.at = t;
  if (old && !s.reduced) A.carry = { ...old, at: t, cd: A.cd || 150 };
  s.act = A;
}

/** The play overlay at t: { m (tile matrix), look, eyeSc, wink, blocks, confetti }. Pure. */
function overlay(s, t, bare) {
  const A = s.act, I = info(s.g, s.size), D = s.g.derived, out = { m: [1, 0, 0, 1, 0, 0], look: [0, 0], eyeSc: [1, 1], wink: null, blocks: null, confetti: null };
  const blocks = () => (out.blocks = out.blocks || D.blocks.map(() => [0, 0, 1, 1, 1]));
  if (A && t >= A.at && t < A.at + actDur(s, A)) {
    const red = s.reduced && A.k !== 'pull', u = t - A.at, a = I.a;
    const squash = (sy) => { out.m = M(out.m, [Tr(50, 100), Sc(1 / sy, sy), Tr(-50, -100)].reduce(M)); }; // bottom-anchored, sx·sy = 1
    if (A.k === 'squash') squash(1 - A.amp * a * (red ? 1 : u < MS.squashIn ? easeOut(u / MS.squashIn) : spring(1, 500, 27, u - MS.squashIn)));
    else if (A.k === 'startle') { squash(1 + 0.08 * a * (red ? 1 : u < MS.startleIn ? easeOut(u / MS.startleIn) : spring(1, 500, 27, u - MS.startleIn))); if (red || u < MS.pupils) out.eyeSc = [0.7, 0.7]; }
    else if (A.k === 'pull' || A.k === 'release') {
      const k = A.k === 'pull' ? A.st : red ? 0 : clamp(spring(A.st, 300, 21, u, A.v0 || 0), -PULL_MAX, PULL_MAX); // the throw carries into the spring; never past 20%
      const r = (A.ang * Math.PI) / 180;
      out.m = stretchAt(1 + k, A.ang, 50 - 50 * Math.cos(r), 50 - 50 * Math.sin(r));
    } else if (A.k === 'hop' || A.k === 'pop') {
      const b = blocks()[A.i];
      b[1] -= I.hopA * a * (red ? 1 : Math.sin(Math.PI * clamp(u / MS.hop, 0, 1)));
      if (A.k === 'pop' && !red) b[4] = clamp(u / 120, 0, 1); // the flung block pops back in
    }
    else if (A.k === 'wink') out.wink = A.side;
    else if (A.k === 'slide') {
      // the working slide, steered: blocks slide that way in turn (leading edge first) and reassemble
      const [dx, dy] = A.dir, B = blocks();
      D.blocks.forEach((b, i) => {
        const lead = dx ? (dx > 0 ? 1 - I.cols[i] : I.cols[i]) : dy > 0 ? 1 - I.rows[i] : I.rows[i];
        const v = red ? 0.5 : clamp((u - 120 * lead) / (MS.slide * 0.75), 0, 1);
        const e = v < 0.45 ? easeOut(v / 0.45) : v < 0.55 ? 1 : 1 - easeOut((v - 0.55) / 0.45);
        B[i][0] += dx * 0.12 * a * e; B[i][1] += dy * 0.12 * a * e;
      });
      out.look = [dx * 0.03, dy * 0.03];
    } else if (A.k === 'shake') { const r = 3 * a * (red ? 0 : Math.sin((u / MS.shake) * Math.PI * 6) * (1 - u / MS.shake)); out.m = [Tr(50, 50), Ro(r), Tr(-50, -50)].reduce(M); }
    else if (A.k === 'dizzy') {
      const f = red ? 1 : 1 - u / MS.dizzy, ang = red ? 0 : (u / 1000) * Math.PI * 4, R = Math.max(...I.reach) * f; // 2 turns/s, decaying over 1.2s
      out.look = [Math.cos(ang) * R, Math.sin(ang) * R];
      out.m = [Tr(50, 50), Ro(3 * a * (red ? 1 : Math.sin(ang * 1.25)) * f), Tr(-50, -50)].reduce(M);
    } else if (A.k === 'party') {
      const B = blocks(), order = [...I.others, I.fi];
      order.forEach((i, j) => { const v = (u - MS.partyStagger * j) / MS.hop; if (red || (v > 0 && v < 1)) B[i][1] -= I.hopA * a * (red ? 1 : Math.sin(Math.PI * v)); });
      const c0 = MS.hop + MS.partyStagger * (order.length - 1);
      if (!s.reduced && u >= c0) out.confetti = confetti(s, A, u - c0); // no confetti under reduced motion
    }
  }
  // the hand-over from an interrupted reaction fades out (continuity, never a snap)
  const C = A && A.carry;
  if (C && !bare && t < C.at + C.cd) {
    const w = 1 - easeOut((t - C.at) / C.cd), L = (x, y) => x + (y - x) * w;
    out.m = out.m.map((v, i) => L(v, C.m[i]));
    const dt = Math.sqrt(Math.abs(out.m[0] * out.m[3] - out.m[1] * out.m[2])) || 1; // keep sx·sy = 1 through the blend
    for (let i = 0; i < 4; i++) out.m[i] /= dt;
    out.look = out.look.map((v, i) => L(v, C.look[i]));
    out.eyeSc = out.eyeSc.map((v, i) => L(v, C.eyeSc[i]));
    if (C.blocks) blocks().forEach((b, i) => { b[0] = L(b[0], C.blocks[i][0]); b[1] = L(b[1], C.blocks[i][1]); b[2] = L(b[2], C.blocks[i][2]); });
  }
  return out;
}
/** Block party confetti: at most 12 squares in the buddy's own tones, falling and fading over 900ms. */
function confetti(s, A, u) {
  const I = info(s.g, s.size), R = stream(s.g.hash, `toy.party.${A.seed}`), out = [], f = clamp(u / MS.confetti, 0, 1);
  for (let i = 0; i < 12; i++) {
    // 1.7.3: bursts up out of the top edge onto the page, then falls back
    const x = 0.08 + R() * 0.84, y0 = -0.02 - R() * 0.06, vy = -0.55 - R() * 0.35, sz = 0.04 + R() * 0.025, r0 = R() * 90, vr = (R() - 0.5) * 360, fill = I.tones[Math.floor(R() * I.tones.length)], q = u / 1000;
    out.push({ x: x + (R() - 0.5) * 0.15 * q, y: y0 + vy * q + 1.5 * q * q, s: sz, rot: r0 + vr * q, prim: 'square', fill, op: +(1 - easeIn(f)).toFixed(3) });
  }
  return out;
}

/* ---------------------------------------------------------------- reactions */

const R = {
  boop(s, t) { blink(s, t, false, true); setExpr(s, { k: IDLE, dur: s.reduced ? 0 : MS.squashIn, then: { k: { mood: 'glad' }, dur: s.reduced ? MS.reduced : MS.glad } }, t); startAct(s, { k: 'squash', amp: 0.12 }, t); },
  hop(s, t, i) { const I = info(s.g, s.size); if (i == null) i = I.others[s.n % Math.max(1, I.others.length)]; if (i == null) return R.boop(s, t); startAct(s, { k: 'hop', i }, t); },
  wink(s, t) { startAct(s, { k: 'wink', side: info(s.g, s.size).eyeAt[0] < 0.5 ? 1 : 0 }, t); },
  startle(s, t) { startAct(s, { k: 'startle' }, t); },
  poke(s, t) { startAct(s, { k: 'squash', amp: 0.08 }, t); }, // the wall's boop: a press, no mood
  pull(s, t, v) { // keyboard pull: a stretch upward, released at once
    startAct(s, { k: 'release', ang: v ? v.ang : -90, st: Math.min(0.2, 0.18 * info(s.g, s.size).a) }, t);
  },
  slide(s, t, dir) { startAct(s, { k: 'slide', dir }, t); },
  celebrate(s, t) { setExpr(s, { k: { event: 'celebrate' }, dur: s.reduced ? MS.reduced : MS.hop + 40 * 2 + 380 }, t); s.act = null; },
  sheepish(s, t, held) { setExpr(s, { k: { mood: 'sheepish' }, dur: s.reduced && !held ? MS.reduced : MS.mood, held }, t); s.act = null; },
  break(s, t) {
    s.clicks = []; s.broke = t; s.act = null;
    s.brk = t + (s.reduced ? MS.reduced : MS.error + MS.shake + MS.reassemble); // boops can't override the break while it plays
    const er = { state: 'error' };
    setExpr(s, s.reduced ? { k: er, dur: MS.reduced } : { k: er, dur: MS.error, then: { k: er, dur: MS.shake, act: { k: 'shake' }, then: { k: IDLE, settle: MS.reassemble } } }, t);
  },
  dizzy(s, t) { startAct(s, { k: 'dizzy' }, t); },
  party(s, t) { setExpr(s, { k: IDLE }, t); startAct(s, { k: 'party', seed: Math.floor(rng(s, 'p')() * 4294967296) }, t); },
  puzzle(s, t) {
    if (s.host === 'dorkos') return;
    const D = s.g.derived, I = info(s.g, s.size);
    // no empty cell (nothing can move): the break flings the smallest non-face block off the tile, and that is the hole
    const gone = legal(D, homeOf(D)).length ? -1 : I.others.slice().sort((a, b) => D.blocks[a].w * D.blocks[a].h - D.blocks[b].w * D.blocks[b].h || a - b)[0] ?? -1;
    if (gone < 0 && !legal(D, homeOf(D)).length) return;
    const pos = scramble(D, rng(s, 'z'), gone);
    if (!pos) return;
    s.pz = { pos, from: homeOf(D), at: t, d: s.reduced ? 0 : MS.reassemble, moves: 0, gone, flung: t };
    s.broke = null; s.act = null;
    setExpr(s, { k: IDLE }, t);
  },
  move(s, t, [i, d]) {
    const P = s.pz, D = s.g.derived;
    if (!P || !cellsFree(D, P.pos, i, P.pos[i][0] + d[0], P.pos[i][1] + d[1], P.gone)) return;
    P.from = puzzleNow(s, t);
    P.pos[i] = [P.pos[i][0] + d[0], P.pos[i][1] + d[1]]; P.at = t; P.d = s.reduced ? 0 : MS.puzzleSnap; P.moves++;
    if (solved(D, P.pos)) { const n = P.moves, off = puzzleOffsets(s, t), gone = P.gone; s.pz = null; R.celebrate(s, t); s.note = { text: `solved in ${n} move${n === 1 ? '' : 's'}`, until: t + MS.note }; handBack(s, t, off, MS.puzzleSnap, gone); }
  },
  unpuzzle(s, t) { if (!s.pz) return; const off = puzzleOffsets(s, t), gone = s.pz.gone; s.pz = null; handBack(s, t, off, MS.reassemble, gone); },
  nickname(s, t) { R.celebrate(s, t); s.note = { text: s.nameShown || s.name, until: t + MS.note }; },
  show(s, t, k) { setExpr(s, { k, dur: k.mood ? MS.mood : MS.state, held: true }, t); s.act = null; },
  /** 1.4.0: speak the text (lip-synced), for as long as it takes (at least MS.state), then rest. Empty text babbles. */
  say(s, t, text) {
    const txt = String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, SAY_MAX) || null;
    const len = txt ? speechLength(s.g, { seed: `${s.g.hash}:${Math.round(t)}`, text: txt }) : 0;
    setExpr(s, { k: { state: 'speaking' }, dur: Math.max(MS.state, len + SAY_TAIL), held: true }, t);
    s.say = { at: t, text: txt }; s.act = null;
  },
  idle(s, t) { setExpr(s, { k: IDLE }, t); s.act = null; s.help = false; R.unpuzzle(s, t); lookTo(s, [0, 0], t, MS.back); },
};
function run(s, t, name, arg) {
  if (blocked(s) || (s.wall && !WALL_OK.has(name))) return; // 1.7.3: the wall can be booped (a squash, no expression change)
  if (s.host === 'dorkos' && (name === 'break' || name === 'puzzle')) name = name === 'break' ? 'boop' : null;
  if (!name) return;
  R[name](s, t, arg); s.last = name; s.rx = (s.rx || 0) + 1;
}
/** The blocks glide home from where the puzzle left them (ease-out), as a carry that fades. */
function handBack(s, t, off, cd, gone = -1) {
  if (gone >= 0) off[gone] = [0, 0, 1, 1, 1]; // it pops back in where it belongs, with the celebrate hop
  if (s.reduced) { s.act = null; return; }
  s.act = gone >= 0 ? { k: 'pop', i: gone, at: t } : { k: 'carry', at: t, cd };
  s.act.carry = { m: [1, 0, 0, 1, 0, 0], look: [0, 0], eyeSc: [1, 1], blocks: off, at: t, cd };
}
/** Block offsets of the puzzle at t (tile units), tweened with a 160ms ease-out snap. */
function puzzleNow(s, t) { const P = s.pz, e = P.d ? easeOut((t - P.at) / P.d) : 1; return P.pos.map((p, i) => [P.from[i][0] + (p[0] - P.from[i][0]) * e, P.from[i][1] + (p[1] - P.from[i][1]) * e]); }
const puzzleOffsets = (s, t) => {
  const D = s.g.derived, n = D.n, P = s.pz;
  return puzzleNow(s, t).map((p, i) => {
    if (i !== P.gone) return [(p[1] - D.blocks[i].c) / n, (p[0] - D.blocks[i].r) / n, 1, 1, 1];
    const u = s.reduced ? 1 : clamp((t - P.flung) / 300, 0, 1); // flung: it falls and fades over 300ms
    return [0, 0.45 * u * u, 1, 1, 1 - u];
  });
};
/** The block under (x, y) as drawn now: in the puzzle, blocks are where the puzzle put them. */
function hitAt(s, x, y, t) {
  if (!s.pz) return blockAt(s.g, x, y, s.size);
  const off = puzzleOffsets(s, t);
  return off.findIndex((o, i) => i !== s.pz.gone && blockAt(s.g, x - o[0], y - o[1], s.size) === i);
}
/** A puzzle move for block i: the drag direction if it is legal, else its only legal direction. */
function tryMove(s, t, i, v) {
  const D = s.g.derived, P = s.pz, ok = DIRS.filter(([dr, dc]) => cellsFree(D, P.pos, i, P.pos[i][0] + dr, P.pos[i][1] + dc, P.gone));
  let d = null;
  if (v && Math.hypot(v[0], v[1]) > 0.04) d = ok.find(([dr, dc]) => (Math.abs(v[0]) > Math.abs(v[1]) ? dc === Math.sign(v[0]) : dr === Math.sign(v[1])));
  else if (ok.length) d = ok[0];
  if (d) run(s, t, 'move', [i, d]);
}
function click(s, t, x, y) {
  if (s.brk != null && t < s.brk) return; // the break plays out: a boop never replaces the error pose
  const I = info(s.g, s.size), prev = s.clicks[s.clicks.length - 1];
  s.clicks = s.clicks.filter(c => t - c < 2000).concat(t);
  if (s.clicks.length >= 5 && s.host !== 'dorkos') return run(s, t, 'break');
  const i = x == null ? -1 : blockAt(s.g, x, y, s.size);
  if (i >= 0 && i !== I.fi) return run(s, t, 'hop', i);
  if (prev != null && t - prev < MS.double) return run(s, t, 'wink');
  run(s, t, 'boop');
}

/** Time passing: chained expressions, the leave drift, the 4s rest beat, notes. Pure. */
function advance(s, t) {
  for (let guard = 0; guard < 8 && s.ex.until != null && t >= s.ex.until; guard++) setExpr(s, s.ex.then || { k: IDLE }, s.ex.until);
  if (s.leave != null && t >= s.leave + MS.drift) { const at = s.leave + MS.drift; s.leave = null; lookTo(s, [0, 0], at, MS.back); blink(s, at); }
  if (s.rest && !s.rest.done && s.hover && t >= s.rest.at + MS.rest) { // one temperament beat
    const at = s.rest.at + MS.rest, tp = info(s.g, s.size).temperament;
    s.rest.done = true;
    if (!blocked(s) && !s.wall) { if (tp === 'calm') blink(s, at, true); else if (tp === 'bright') startAct(s, { k: 'squash', amp: 0.07 }, at); else startAct(s, { k: 'wink', side: 1 }, at); }
  }
  if (s.note && t >= s.note.until) s.note = null;
  if (s.broke != null && t >= s.broke + MS.fixWindow) s.broke = null;
  if (s.brk != null && t >= s.brk) s.brk = null;
  if (s.act && t >= s.act.at + actDur(s, s.act)) s.act = null;
  if (s.bl && t >= s.bl.at + s.bl.d) s.bl = null;
  if (s.gz.d && t >= s.gz.at + s.gz.d) s.gz = { a: s.gz.b, b: s.gz.b, at: s.gz.at, d: 0, n: null, len: 0 };
  if (s.pz && s.pz.d && t >= s.pz.at + s.pz.d) s.pz.d = 0, (s.pz.from = s.pz.pos.map(p => p.slice()));
}

export function react(s0, e, t) {
  const s = cp(s0), I = info(s.g, s.size), ty = e.type;
  if (ty !== 'tick') s.n++;
  advance(s, t);
  if (ty === 'move') {
    const P = s.ptr, entering = !s.hover;
    if (entering && Math.min(e.x, 1 - e.x, e.y, 1 - e.y) < 0.1) s.entry = { x: e.x, y: e.y, t };
    else if (s.entry && !s.press) { const dt = Math.max(1, t - s.entry.t), v = (Math.hypot(e.x - s.entry.x, e.y - s.entry.y) / dt) * 1000; if (dt < 120 && v > 2.5) run(s, t, 'startle'); s.entry = null; }
    s.hover = true; s.leave = null;
    const v = [e.x - I.eyeAt[0], e.y - I.eyeAt[1]], d = Math.hypot(...v) || 1, m = 0.05 * Math.min(1, d / 0.45);
    lookTo(s, [(v[0] / d) * m, (v[1] / d) * m], t, MS.gaze);
    // the 4s rest beat: the pointer sits still on the face
    const onFace = blockAt(s.g, e.x, e.y, s.size) === I.fi;
    if (!onFace) s.rest = null; else if (!s.rest || Math.hypot(e.x - s.rest.x, e.y - s.rest.y) > 0.03) s.rest = { at: t, x: e.x, y: e.y, done: false };
    // scribbles: fast, back-and-forth movement over it for 1.2s = dizzy
    if (P && !s.press && !s.wall) {
      const dt = Math.max(1, t - P.t), dx = e.x - P.x, dy = e.y - P.y, sp = (Math.hypot(dx, dy) / dt) * 1000, S = s.scrib;
      if (sp > 2 && S && t - S.last < 250) {
        if ((Math.abs(dx) > 0.01 && Math.sign(dx) !== S.sx && S.sx) || (Math.abs(dy) > 0.01 && Math.sign(dy) !== S.sy && S.sy)) S.turns++;
        S.last = t; if (Math.abs(dx) > 0.01) S.sx = Math.sign(dx); if (Math.abs(dy) > 0.01) S.sy = Math.sign(dy);
        if (t - S.since >= MS.scribble && S.turns >= 6) { s.scrib = null; run(s, t, 'dizzy'); }
      } else s.scrib = sp > 2 ? { since: t, last: t, turns: 0, sx: Math.sign(dx), sy: Math.sign(dy) } : null;
    }
    s.ptr = { x: e.x, y: e.y, t };
    if (e.shift != null && !s.wall) xray(s, t, !!e.shift);
    // grab: a pull stretches toward the pointer (rubber band d·0.55/(1+d/80) px, at most 20%)
    const p = s.press;
    if (p) { p.hist = (p.hist || [{ x: p.x, y: p.y, t: p.at }]).filter(q => t - q.t <= SWIPE.window).concat({ x: e.x, y: e.y, t }); }
    if (p && Math.hypot(e.x - p.x, e.y - p.y) > 0.03) p.moved = true;
    if (p && p.moved && !s.pz && !s.wall && !blocked(s)) {
      const dx = e.x - p.x, dy = e.y - p.y, dist = Math.hypot(dx, dy);
      {
        // 1.7.3 (audit P1-5): the rubber band works in tile units, so it feels the same at 160px and at
        // 720px: 0.2·(1 − e^(−d/0.15)), a 25% drag gives ~16%, never past 20%; temperament ±10%.
        const st = Math.min(PULL_MAX, PULL_MAX * (1 - Math.exp(-dist / 0.15)) * TEMPER_PULL[I.temperament]);
        if (!s.act || s.act.k !== 'pull') startAct(s, { k: 'pull', st, ang: (Math.atan2(dy, dx) * 180) / Math.PI }, t);
        else Object.assign(s.act, { st, ang: (Math.atan2(dy, dx) * 180) / Math.PI });
      }
    }
  } else if (ty === 'leave') {
    s.hover = false; s.leave = t; s.rest = null; s.scrib = null; s.ptr = null; s.entry = null;
    if (s.press && s.act && s.act.k === 'pull') startAct(s, { k: 'release', st: s.act.st, ang: s.act.ang }, t);
    s.press = null; xray(s, t, false);
  } else if (ty === 'down') {
    s.press = { at: t, x: e.x, y: e.y, moved: false };
    const i = hitAt(s, e.x, e.y, t);
    if (s.broke != null && t < s.broke + MS.fixWindow && i >= 0 && i !== I.fi && !s.wall) { run(s, t, 'puzzle'); s.press.starter = true; }
    s.press.block = i;
    if (s.wall) run(s, t, 'poke'); // a press on the wall squashes; the click (up, not moved) opens
  } else if (ty === 'up') {
    const p = s.press; s.press = null;
    if (!p) return s;
    const dx = e.x - p.x, dy = e.y - p.y;
    // the throw: velocity (tiles/s) from the oldest sample in the last 100ms (the press point included) to the release
    const H = (p.hist || [{ x: p.x, y: p.y, t: p.at }]).filter(q => t - q.t <= SWIPE.window), q0 = H[0] || { x: e.x, y: e.y, t }, dt = Math.max(16, t - q0.t) / 1000;
    const vx = (e.x - q0.x) / dt, vy = (e.y - q0.y) / dt;
    const fastX = Math.abs(vx) > SWIPE.speed && Math.abs(dx) > SWIPE.dist && Math.abs(dx) >= Math.abs(dy), fastY = Math.abs(vy) > SWIPE.speed && Math.abs(dy) > SWIPE.dist && Math.abs(dy) > Math.abs(dx);
    if (s.wall && !p.moved) { s.opens++; s.last = 'open'; }
    else if (s.pz) { if (!p.starter && p.block >= 0) tryMove(s, t, p.block, [dx, dy]); }
    else if (!p.moved) click(s, t, e.x, e.y);
    else if (s.wall) { if (s.act && s.act.k === 'pull') { startAct(s, { k: 'release', st: s.act.st, ang: s.act.ang }, t); s.last = 'pull'; } }
    else if (fastX) run(s, t, 'slide', [Math.sign(dx), 0]);
    else if (fastY) run(s, t, dy < 0 ? 'celebrate' : 'sheepish');
    else if (s.act && s.act.k === 'pull') {
      // a slow let-go always springs back; the speed along the pull feeds the spring (a flick overshoots more)
      const a = (s.act.ang * Math.PI) / 180, along = vx * Math.cos(a) + vy * Math.sin(a);
      startAct(s, { k: 'release', st: s.act.st, ang: s.act.ang, v0: clamp(along * PULL_MAX * 2, -3, 3) }, t); s.last = 'pull';
    }
    if (s.act && s.act.k === 'pull') s.act = null;
    if (e.touch) { s.hover = false; s.leave = t; }
  } else if (ty === 'key') key(s, e, t, I);
  else if (ty === 'keyup') { if (e.key === 'Shift') xray(s, t, false); }
  else if (ty === 'visible') { blink(s, t); lookTo(s, [0, 0], t, MS.back); } // tab returns: one blink and a look at you
  else if (ty === 'say') { if (!blocked(s)) { R.say(s, t, e.text); s.last = 'say'; s.rx = (s.rx || 0) + 1; } }
  else if (ty === 'set') {
    const nm = e.name, k = !nm || nm === 'idle' ? null : STATES.includes(nm) ? { state: nm } : MOODS.includes(nm) ? { mood: nm } : nm === 'celebrate' ? { event: 'celebrate' } : null;
    const c = cur(s);
    s.prev = { k: c.k, t: Math.max(0, t - c.at), speech: speechOf(s, c) };
    s.rt = k ? { k, at: t } : null;
    if (blocked(s)) { s.act = null; s.pz = null; }
  } else if (ty === 'size') { s.size = Math.max(48, Math.round(e.size)); // 1.7.3: resize in place, state kept
  } else if (ty === 'reduced') { s.reduced = !!e.on; s.act = null; s.bl = null; s.gz = { a: s.gz.b, b: s.gz.b, at: t, d: 0 }; }
  advance(s, t);
  return s;
}
function xray(s, t, on) {
  const v = xrayAt(s, t);
  if ((on ? 1 : 0) !== s.xr.on) s.xr = { on: on ? 1 : 0, at: t, v0: v };
}
const xrayAt = (s, t) => { const X = s.xr, d = X.on ? MS.xIn : MS.xOut, u = s.reduced ? 1 : clamp((t - X.at) / d, 0, 1); return X.v0 + (X.on - X.v0) * (X.on ? easeOut(u) : easeIn(u)); };

function key(s, e, t, I) {
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (s.wall) { if (k === 'Enter') { s.opens++; s.last = 'open'; } else if (k === ' ') run(s, t, 'poke'); return; }
  if (k === 'Shift') { if (!e.repeat) xray(s, t, true); return; }
  if (e.shift) xray(s, t, false); // Shift + another key is a chord, not an x-ray
  s.kon = k === KONAMI[s.kon] ? s.kon + 1 : k === KONAMI[0] ? 1 : 0;
  if (s.kon === KONAMI.length) { s.kon = 0; return run(s, t, 'party'); }
  // the nickname: typing it while focused waves (letters that continue it stay quiet)
  let quiet = false;
  if (/^[a-z0-9]$/.test(k) && s.name.length > 1) {
    s.typed = (s.typed + k).slice(-32);
    if (s.typed.endsWith(s.name)) { s.typed = ''; return run(s, t, 'nickname'); }
    for (let j = 2; j <= Math.min(s.typed.length, s.name.length - 1); j++) if (s.name.startsWith(s.typed.slice(-j))) quiet = true;
  }
  if (e.repeat) return;
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[k];
  if (dir && s.broke != null && !s.pz) return run(s, t, 'puzzle');
  if (dir && s.pz) { // in the puzzle, an arrow slides a block that way into a gap
    const D = s.g.derived, cand = D.blocks.map((b, i) => i).find(i => cellsFree(D, s.pz.pos, i, s.pz.pos[i][0] + dir[1], s.pz.pos[i][1] + dir[0], s.pz.gone));
    if (cand != null) run(s, t, 'move', [cand, [dir[1], dir[0]]]);
    return;
  }
  if (dir && e.shift) return run(s, t, 'slide', dir);
  if (dir) { lookTo(s, [dir[0] * 0.05, dir[1] * 0.05], t, MS.gaze * 2); s.leave = t; s.last = 'look'; return; }
  if (k === ' ') return click(s, t);
  if (k === 'Enter') return run(s, t, 'show', { state: 'speaking' });
  if (k === 'Escape') { s.help = false; return run(s, t, 'idle'); }
  if (k === '?') { s.help = !s.help; return; }
  if (quiet) return;
  const L = { c: 'celebrate', h: 'hop', w: 'wink', p: 'pull', s: 'startle', d: 'dizzy' }[k];
  if (L) return run(s, t, L);
  if (/^[0-9]$/.test(k)) { const n = (+k + 9) % 10; return n === 9 ? run(s, t, 'sheepish', true) : run(s, t, 'show', n < 7 ? { state: STATES[n] } : { mood: MOODS[n - 7] }); }
}

/* ---------------------------------------------------------------- output */

/** What shows: 'idle', a state, a mood or 'celebrate'. */
export function shown(s) { const k = cur(s).k; return k.state && k.state !== 'idle' ? k.state : k.event ? 'celebrate' : k.mood || 'idle'; }

/**
 * The accessible name: the fixed sentence, plus the expression only when it is HELD (keys 1–0, or a
 * runtime state or mood): "…, showing thinking." Transient play (boop, wink, dizzy…) never changes it.
 */
export function ariaLabel(s, base) {
  const c = cur(s), sh = shown(s), held = (s.rt && c === s.rt) || (c === s.ex && s.ex.held);
  return held && sh !== 'idle' ? `${base.replace(/\.$/, '')}, showing ${SHOWN_LABEL[sh] || sh}.` : base;
}

/** The animation window of the current expression (ms after it was set). */
function exAnim(s) {
  const c = cur(s), k = c.k;
  let m = s.prev ? Math.max(260, s.ex.settle || 0) : 0;
  if (k.event) m = Math.max(m, MS.hop + 100);
  if (k.mood) m = Math.max(m, 520);
  return m;
}
export function status(s, t) {
  const w = [];
  if (s.ex.until != null) w.push(s.ex.until);
  if (s.leave != null) w.push(s.leave + MS.drift);
  if (s.rest && !s.rest.done && s.hover) w.push(s.rest.at + MS.rest);
  if (s.note) w.push(s.note.until);
  if (s.broke != null) w.push(s.broke + MS.fixWindow);
  const actLive = s.act && s.act.k !== 'pull' && t < s.act.at + actDur(s, s.act);
  if (s.reduced && actLive) w.push(s.act.at + actDur(s, s.act));
  if (s.reduced && s.bl) w.push(s.bl.at + s.bl.d); // the snap blink reopens on a timer, not rAF
  const c = cur(s), X = s.xr;
  const anim = !s.reduced && !!(actLive || (s.act && s.act.carry && t < s.act.carry.at + s.act.carry.cd) || s.bl || (s.gz.d && t < s.gz.at + s.gz.d)
    || t - c.at < exAnim(s) || LOOPS.has(c.k.state) || (s.pz && ((s.pz.d && t < s.pz.at + s.pz.d) || (s.pz.gone >= 0 && t < s.pz.flung + 300))) || t - X.at < (X.on ? MS.xIn : MS.xOut));
  const f = w.filter(x => x > t);
  return { anim, wake: f.length ? Math.min(...f) : null };
}

/** Render opts at t: feed to render() or draw(). Pure. */
export function pose(s, t) {
  const c = cur(s), k = c.k, red = s.reduced, I = info(s.g, s.size);
  const o = { size: s.size, motion: red ? 'still' : 'active-only', hover: true, t: Math.max(0, t - c.at) };
  if (k.state) o.state = k.state;
  if (k.mood) o.mood = k.mood;
  if (k.event) o.event = k.event;
  const sp = speechOf(s, c);
  if (sp) o.speech = sp;
  if (s.prev && !red && t - c.at < Math.max(260, s.ex.settle || 0)) { o.from = { ...s.prev.k, t: s.prev.t, ...(s.prev.speech ? { speech: s.prev.speech } : {}) }; if (c === s.ex && s.ex.settle) o.settle = s.ex.settle; }
  if (blocked(s)) return o; // DorkOS: a real runtime state shows exactly as the runtime set it
  const O = overlay(s, t), toy = {}, look = gazeAt(s, t);
  const L = clampLook(s.g, s.size, [look[0] + O.look[0], look[1] + O.look[1]]);
  if (L[0] || L[1]) { toy.look = L; const F = foreshorten(s.g, s.size, L); if (F[0] !== 1 || F[1] !== 1) toy.fore = F; }
  if (O.eyeSc[0] !== 1 || O.eyeSc[1] !== 1) toy.eyeSc = O.eyeSc;
  if (O.wink != null) toy.wink = O.wink;
  if (s.bl && t >= s.bl.at && t < s.bl.at + s.bl.d) { const y = s.bl.snap ? 0 : blinkOpen(t - s.bl.at, s.bl.d / MS.blink); toy.blink = [y, y]; } // 1.7.2: close 60 ease-in, hold 30, open 90 ease-out
  if (O.m.some((v, i) => Math.abs(v - [1, 0, 0, 1, 0, 0][i]) > 1e-9)) toy.tile = { m: O.m };
  let B = O.blocks;
  if (s.pz) { const P = puzzleOffsets(s, t); B = B ? B.map((b, i) => [b[0] + P[i][0], b[1] + P[i][1], b[2], b[3], b[4] * P[i][4]]) : P; }
  const x = xrayAt(s, t);
  if (x > 0) {
    // x-ray: cut-outs on a sheet. The ground is its own piece inset 4% on the paper; each block sits
    // at 84% of its size with its centre at 92% of its distance from the middle, so the pieces
    // separate (exploded about 8% relative to their size) with paper in every gap; a plated shape
    // shrinks inside its plate. No shadows.
    const D = s.g.derived;
    B = (B || D.blocks.map(() => [0, 0, 1, 1, 1])).map((b, i) => [b[0] - (I.cols[i] - 0.5) * 0.08 * x, b[1] - (I.rows[i] - 0.5) * 0.08 * x, b[2] * (D.blocks[i].plate ? 1 - 0.14 * x : 1), b[3] * (1 - 0.16 * x), b[4]]);
    toy.ground = 0.04 * x;
  }
  if (B && B.some(b => b[0] || b[1] || b[2] !== 1 || b[3] !== 1 || b[4] !== 1)) toy.blocks = B;
  if (O.confetti && O.confetti.length) toy.confetti = O.confetti;
  if (Object.keys(toy).length) o.toy = toy;
  return o;
}

/* ---------------------------------------------------------------- the DOM layer */

const esc = v => String(v).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
/** 1.7.3: after this long with no input (and no setMode), the life sim takes over again. */
export const RESUME_MS = 6000;
const CSS = '.bb-toy{border-radius:19%;outline:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}.bb-toy:focus-visible{outline:2px solid hsl(30 8% 10%);outline-offset:3px}.bb-toy.bb-dark:focus-visible{outline-color:hsl(0 0% 92%)}'
  // the ? card (1.7.3, audit P1-9): a small key list on paper inside the tile's lower part, never over a caption
  + '.bb-keys{position:absolute;left:6%;right:6%;bottom:6%;z-index:2;display:grid;grid-template-columns:auto 1fr auto 1fr;gap:2px 10px;padding:9px 12px;border-radius:10px;background:rgba(250,248,244,.94);color:hsl(30 8% 14%);font:500 11px/1.45 system-ui,-apple-system,"Helvetica Neue",Arial,sans-serif;pointer-events:none;line-height:1.45}'
  + '.bb-keys kbd{font:inherit;font-weight:600;white-space:nowrap}.bb-keys span{opacity:.75;white-space:nowrap}.bb-dark .bb-keys{background:rgba(24,22,20,.94);color:hsl(0 0% 92%)}'
  // notes (nickname, "solved in N moves") sit inside the tile's top, clipped to it, so a phone never cuts them off
  + '.bb-note{position:absolute;left:50%;top:5%;transform:translateX(-50%);max-width:88%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:3px 9px;border-radius:999px;background:rgba(250,248,244,.92);color:hsl(30 8% 14%);font:500 12px/1.4 system-ui,-apple-system,"Helvetica Neue",Arial,sans-serif;pointer-events:none}';

/**
 * Mount a playable buddy into `el`. Thumbnails (under 48px), headless capture (navigator.webdriver)
 * and `still: true` never mount: they get the plain still.
 *   wall: true      a wall tile: look and boop; a click / tap / Enter emits 'open' (and calls onOpen)
 *   host: 'dorkos'  no break or puzzle eggs, and a runtime state wins
 *   life: true | { seed }   (1.7.3) the life sim drives it while nobody plays (see life.js)
 *                           (1.3.1) a single toy's first job starts 3-6s after mount (soloLife); { solo: false } opts out
 *   touch: 'own'    (1.7.3) the tile owns touch from the first touch (a page that can't scroll: the live view)
 *   fluid: true     (1.7.3) the SVG fills `el`; call setSize(px) on resize (state is kept)
 *   gate(name) -> name | null   (1.7.3) a wall coordinator may hold a sim state back (createWall)
 * Returns { mounted, setState(name), setMode(name | 'auto'), say(text), setSize(px), on(event, f), hold(on), state, destroy() }.
 */
export function createToy(el, g, opts = {}) {
  const W = typeof window !== 'undefined' ? window : null, scheme = opts.scheme || 'light';
  const size = sizeOr(opts.size, 0) || (el && el.clientWidth) || 160;
  // Bail (plain still, no listeners) when navigator.webdriver is set: ABX renders thumbnails in a
  // headless browser, and they must stay still. Automated tests that want a live toy must stub it.
  if (!W || !el || opts.still || size < 48 || (W.navigator && W.navigator.webdriver)) {
    if (el) el.innerHTML = render(g, { size, scheme });
    return { mounted: false, destroy() {}, setState() {}, setMode() {}, say() {}, setSize() {}, hold() {}, on() { return () => {}; } };
  }
  const now = () => W.performance.now(), mq = W.matchMedia ? W.matchMedia('(prefers-reduced-motion: reduce)') : null, doc = W.document;
  let s = initToy(g, { size, reduced: !!(mq && mq.matches), wall: opts.wall, host: opts.host, name: opts.name });
  s.nameShown = opts.name || '';
  let raf = 0, timer = 0, lifeTimer = 0, dead = false, armed = opts.touch === 'own', lastShown = 'idle', rx = 0, opens = 0, held = false;
  // 1.7.3: the life sim and the site's mode. mode (a name) overrides the sim; input pauses the sim
  let mode = null, modeAt = -1e9, lastInput = -1e9, rtName = null;
  const life = opts.life && opts.host !== 'dorkos' ? { seed: (opts.life && opts.life.seed) || 0 } : null;
  // 1.3.1: a single toy (no wall) runs a solo life, so its first job starts 3-6s after it mounts (life.js
  // soloLife); a wall tile keeps the shared, hash-staggered clock. life: { solo: false } opts out.
  if (life) life.at = !opts.wall && opts.life.solo !== false ? soloLife(g, life.seed, now()) : t => lifeAt(g, t, life.seed);
  const subs = {}, emit = (n, v) => (subs[n] || []).forEach(f => f(v));
  const nm = opts.name ? `${opts.name}, a` : 'A';
  const base = opts.wall ? `${nm} Block Buddy. Enter to open, Space to boop.` : `${nm} Block Buddy you can play with. Space to boop, ? for keys.`;
  el.tabIndex = 0;
  if (!doc.getElementById('bb-toy-css')) {
    const st = doc.createElement('style');
    st.id = 'bb-toy-css';
    st.textContent = CSS;
    doc.head.appendChild(st);
  }
  el.classList.add('bb-toy');
  if (scheme === 'dark') el.classList.add('bb-dark');
  // 1.7.3 (audit P1-11): a keyboard toy is an application (screen readers pass Space and arrows through);
  // a wall tile is a link
  el.setAttribute('role', opts.wall ? 'link' : 'application');
  if (!opts.wall) el.setAttribute('aria-roledescription', 'toy');
  Object.assign(el.style, { position: 'relative', display: 'inline-block', lineHeight: 0, cursor: 'pointer', userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none', touchAction: armed ? 'none' : 'manipulation' });
  if (opts.fluid) Object.assign(el.style, { width: '100%', height: '100%' });
  const paint = t => {
    let svg = render(g, { ...pose(s, t), scheme }).replace('<svg ', '<svg aria-hidden="true" focusable="false" ');
    if (opts.fluid) svg = svg.replace(/ width="\d+" height="\d+"/, ' width="100%" height="100%"');
    el.innerHTML = svg
      + (s.note ? `<div aria-hidden="true" class="bb-note">${esc(s.note.text)}</div>` : '')
      + (s.help ? `<div aria-hidden="true" class="bb-keys">${KEY_LIST.map(([a, b]) => `<kbd>${esc(a)}</kbd><span>${esc(b)}</span>`).join('')}</div>` : '');
    const lb = ariaLabel(s, s.help ? `${base} Keys: ${KEY_LIST.map(([a, b]) => `${a} ${b}`).join(', ')}.` : base); // play is not announced
    if (el.getAttribute('aria-label') !== lb) el.setAttribute('aria-label', lb);
    const sh = shown(s);
    if (sh !== lastShown) emit('expression', (lastShown = sh));
  };
  const schedule = t => {
    clearTimeout(timer); timer = 0;
    const st = status(s, t);
    if (st.anim && !held) kick();
    else if (st.wake != null) timer = setTimeout(() => { timer = 0; kick(); }, Math.max(1, st.wake - t + 1));
    emit('anim', !!(st.anim && !held));
  };
  function frame() { raf = 0; if (dead) return; const t = now(); s = react(s, { type: 'tick' }, t); paint(t); schedule(t); }
  const kick = () => { if (!raf && !dead) raf = W.requestAnimationFrame(frame); };
  const send = e => {
    s = react(s, e, now());
    if (s.opens !== opens) { opens = s.opens; emit('open', { genome: g }); if (opts.onOpen) opts.onOpen({ genome: g }); }
    if ((s.rx || 0) !== rx) { rx = s.rx; emit('reaction', { name: s.last, shown: shown(s) }); } // once per reaction
    kick();
  };
  const setRt = name => { if (name !== rtName) { rtName = name; send({ type: 'set', name }); } };
  /** Who drives the expression now: the site's mode, nobody (someone is playing), or the sim. */
  const drive = () => {
    clearTimeout(lifeTimer); lifeTimer = 0;
    if (dead) return;
    const t = now(), quiet = t - lastInput >= RESUME_MS;
    if (mode && quiet && t - modeAt >= RESUME_MS && life) mode = null; // ~6s with no input after setMode: back to auto
    let next = null;
    if (mode) { setRt(mode === 'idle' ? null : mode); if (life) next = Math.max(modeAt, lastInput) + RESUME_MS; }
    else if (!life) return;
    else if (!quiet || held) { setRt(null); next = held ? null : lastInput + RESUME_MS; }
    else {
      const x = life.at(t), want = lifeName(x), ok = opts.gate ? opts.gate(want, rtName) : want;
      setRt(ok);
      next = ok === want ? x.until : t + 1000; // held back by the wall: ask again in a second
    }
    if (next != null) lifeTimer = setTimeout(drive, Math.max(16, next - now() + 1));
  };
  const input = () => { lastInput = now(); if (life && !mode && rtName) setRt(null); emit('input', lastInput); if (life) { clearTimeout(lifeTimer); lifeTimer = setTimeout(drive, RESUME_MS + 1); } };
  const at = e => { const r = (el.firstElementChild || el).getBoundingClientRect(); return { x: (e.clientX - r.left) / (r.width || 1), y: (e.clientY - r.top) / (r.height || 1), shift: e.shiftKey }; };
  // Touch never fights the page: before the first tap it scrolls and taps only boop; after a tap the
  // tile takes touch-action: none until a tap lands outside it. touch: 'own' arms it from the start.
  const arm = on => { armed = on; el.style.touchAction = on ? 'none' : 'manipulation'; };
  const outside = e => { if (armed && opts.touch !== 'own' && !el.contains(e.target)) arm(false); };
  const touchFree = e => e.pointerType === 'touch' && !armed;
  const H = {
    pointermove: e => { if (!touchFree(e)) { input(); send({ type: 'move', ...at(e) }); } },
    pointerleave: e => { if (!(s.press && el.hasPointerCapture && el.hasPointerCapture(e.pointerId))) send({ type: 'leave' }); },
    pointerdown: e => {
      if (e.button > 0) return;
      input();
      if (!touchFree(e)) { try { el.setPointerCapture(e.pointerId); } catch (_) { /* fine */ } if (e.cancelable && e.pointerType !== 'mouse') e.preventDefault(); }
      send({ type: 'down', ...at(e) });
    },
    pointerup: e => { const tap = e.pointerType === 'touch'; send({ type: 'up', ...at(e), touch: tap }); if (tap && !opts.wall) arm(true); },
    pointercancel: () => send({ type: 'leave' }),
    selectstart: e => e.preventDefault(), // 1.7.3 (P1-8): a drag never selects text around the toy
    keydown: e => { if (e.metaKey || e.ctrlKey || e.altKey) return; if ([' ', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) e.preventDefault(); input(); send({ type: 'key', key: e.key, shift: e.shiftKey, repeat: e.repeat }); },
    keyup: e => send({ type: 'keyup', key: e.key }),
    blur: () => send({ type: 'keyup', key: 'Shift' }),
  };
  for (const k in H) el.addEventListener(k, H[k]);
  let hidden = false;
  const onVis = () => { if (doc.hidden) hidden = true; else if (hidden) { hidden = false; send({ type: 'visible' }); } };
  const onMq = () => send({ type: 'reduced', on: mq.matches });
  doc.addEventListener('visibilitychange', onVis);
  doc.addEventListener('pointerdown', outside, true);
  if (mq && mq.addEventListener) mq.addEventListener('change', onMq);
  const t0 = now(); paint(t0); schedule(t0);
  if (life) drive();
  return {
    mounted: true,
    /** The runtime's state (or mood, or 'celebrate'); null or 'idle' clears it. A runtime state wins over play. */
    setState(name) { rtName = name || null; send({ type: 'set', name }); },
    /**
     * 1.7.3: the site's mode. A state, mood or 'celebrate' shows through the renderer's own transitions
     * and overrides the life sim; 'auto' (or ~6s without input) hands back to the sim.
     */
    setMode(name) { if (!name || name === 'auto') { mode = null; if (life) drive(); else setRt(null); return; } mode = name; modeAt = now(); drive(); },
    /**
     * 1.4.0: speak `text` with a lip-synced mouth (renderer 1.10), then rest. Like a play reaction it pauses the life
     * sim; a DorkOS runtime state still wins. Empty text babbles for MS.state.
     */
    say(text) { input(); send({ type: 'say', text }); },
    /** 1.7.3: a new size in place (fluid layouts); the toy keeps its state. */
    setSize(px) { if (px >= 48 && Math.round(px) !== s.size) { send({ type: 'size', size: px }); } },
    /** 1.7.3: hold (a wall coordinator's off-screen or over-cap tiles): no sim, no animation. */
    hold(on) { held = !!on; if (held) { W.cancelAnimationFrame(raf); raf = 0; } drive(); if (!held) kick(); },
    /** 1.7.3: re-ask the sim now (a wall slot came free). */
    refresh() { if (life && !mode) drive(); },
    on(n, f) { (subs[n] = subs[n] || []).push(f); return () => { subs[n] = subs[n].filter(x => x !== f); }; },
    get state() { return s; },
    get animating() { return !!raf; },
    get name() { return rtName; },
    destroy() {
      dead = true; W.cancelAnimationFrame(raf); clearTimeout(timer); clearTimeout(lifeTimer);
      for (const k in H) el.removeEventListener(k, H[k]);
      doc.removeEventListener('visibilitychange', onVis); doc.removeEventListener('pointerdown', outside, true);
      if (mq && mq.removeEventListener) mq.removeEventListener('change', onMq);
      el.innerHTML = render(g, { size: s.size, scheme });
    },
  };
}

/**
 * 1.7.3 wall coordinator. Mounts a wall of toys and keeps it calm and cheap:
 *   - only on-screen tiles run (IntersectionObserver); off-screen tiles hold (no sim, no rAF)
 *   - everything holds while document.hidden
 *   - about `idleShare` of the visible tiles stay idle; at most `maxMoving` show a sim state at once
 *   - never more than one error on screen
 *   - every tile runs its own seeded life, phase-offset by its hash (never in sync)
 *   - a tile someone is playing with always runs (and counts toward the cap)
 * createWall({ items: [{ el, genome, name, onOpen, size }], maxMoving = 8, idleShare = 0.8, life = true, scheme })
 *   -> { toys, setMode(i, name), stats(), destroy() }
 */
export const WALL_MAX_MOVING = 8;
export function createWall({ items = [], maxMoving = WALL_MAX_MOVING, idleShare = 0.8, life = true, scheme = 'light', touch } = {}) {
  const W = typeof window !== 'undefined' ? window : null, doc = W && W.document;
  const visible = new Set(), active = new Map(), playing = new Set();
  let hidden = !!(doc && doc.hidden), dead = false;
  const cap = () => Math.max(1, Math.min(maxMoving, Math.round(visible.size * (1 - idleShare)) || 1));
  const toys = items.map((it, i) => {
    const gate = (want, cur) => {
      if (dead || hidden || !visible.has(i)) { active.delete(i); return null; }
      if (!want) { active.delete(i); return null; }
      if (want === 'error' && [...active].some(([j, n]) => j !== i && n === 'error')) return cur === 'error' ? cur : null; // one error on screen at most
      const busy = active.size + [...playing].filter(j => !active.has(j)).length;
      if (!active.has(i) && busy >= cap()) return null;
      active.set(i, want); return want;
    };
    const t = createToy(it.el, it.genome, { size: it.size, name: it.name, wall: true, scheme, onOpen: it.onOpen, life: life ? { seed: (life && life.seed) || 0 } : false, gate, touch });
    t.on('input', () => { playing.add(i); clearTimeout(t._pt); t._pt = setTimeout(() => { playing.delete(i); free(); }, RESUME_MS); if (active.has(i)) { active.delete(i); free(); } });
    t.hold(true);
    return t;
  });
  const free = () => { for (const j of visible) if (!active.has(j)) toys[j].refresh && toys[j].refresh(); };
  const io = W && W.IntersectionObserver ? new W.IntersectionObserver(es => {
    for (const e of es) { const i = items.findIndex(it => it.el === e.target); if (i < 0) continue; if (e.isIntersecting) { visible.add(i); if (!hidden) toys[i].hold(false); } else { visible.delete(i); active.delete(i); toys[i].hold(true); } }
    free();
  }, { rootMargin: '0px' }) : null;
  if (io) items.forEach(it => io.observe(it.el)); else items.forEach((it, i) => { visible.add(i); toys[i].hold(false); });
  const onVis = () => { hidden = doc.hidden; for (const i of visible) toys[i].hold(hidden); if (hidden) active.clear(); else free(); };
  if (doc) doc.addEventListener('visibilitychange', onVis);
  return {
    toys,
    /** The site's mode for one tile (a state, mood, 'celebrate' or 'auto'); it skips the wall's caps. */
    setMode(i, name) { toys[i].setMode(name); },
    stats: () => ({ visible: visible.size, active: active.size, playing: playing.size, cap: cap(), animating: toys.filter(t => t.animating).length, errors: [...active.values()].filter(n => n === 'error').length }),
    destroy() { dead = true; if (io) io.disconnect(); if (doc) doc.removeEventListener('visibilitychange', onVis); toys.forEach(t => t.destroy()); },
  };
}
