// Block Buddies mouths and speech (renderer 1.10). Pure ES module: no DOM, no clock, no Math.random.
// Imports genome.js only; render.js imports this (and so does the ABX bundle, as its own scope).
//
// Designer sign-off (2026-10-22): a mouth ONLY while speaking, including the closed personality line in the pauses
// between phrases. Every other mode, the moods and celebrate keep the 1.8.2 face, byte for byte. One ink colour (the
// eye colour); O/U is a ring of lip around an opening. The speaking still (frame 0, export) is the closed line.
//
//   mouthStyle(hash)                       the buddy's mouth personality, from the frozen 'mouth/v1' stream
//   mouthParams(S, viseme, amp)            a mouth pose P for a viseme at an amplitude (0 = the personality rest)
//   rig3(S, 'closed' | 'half' | 'open' | 'stretch')   the small rig's shapes (<= SMALL_RIG px)
//   fitMouth(ctx)                          where the mouth sits on a buddy at a size (render.js mouthPlace() wraps it)
//   mouthPath(P, place)                    -> { d, hole, sw, P }: path data in the tile's 0..100 drawing
//   sequence({ seed, text, ms, windows, tempo, expr, blinkMs })   -> a speech timeline (per utterance)
//   speaker(seq, S, { blink })             -> at(t, { reduced, small }) = { P, open, bounce, beat, blink, speaking }
//
// One shape language: two lips (cubic Beziers) between two corners, filled AND sealed with a round-joined stroke as
// thick as the face's smile stroke (render.js lineStroke). A closed mouth is the same path with both lips on one curve:
// the round joins are the round caps. Genome v1 is untouched: the personality is a renderer-side stream, not a trait.

import { stream, fnv1a, sfc32, MINI_SIZE, SMALL_SIZE } from './genome.js';

export const MOUTH_VERSION = 'bb-mouth 1.0.0 (2026-10-22)';
/** The frozen label of the mouth stream. Changing it re-rolls every buddy's mouth. */
export const MOUTH_LABEL = 'mouth/v1';
/** The only mode with a mouth. */
export const MOUTH_MODES = ['speaking'];

/* ---------------------------------------------------------------- styles */

/**
 * Personality styles (05-mouths). Weights per 100; no temperament tilt.
 *   P = { w half-width, x centre shift, c centreline dip (+ = smile), bu upper-lip rise, bl lower-lip drop,
 *         rU / rL lip roundness (0.33 an arc .. 1 a round end), s belly skew, tl / tr corner drop (- = up),
 *         o roundness of the opening (1 = an O: draw the ring's hole) }
 * All in units of A, the base mouth half-width (0.30 of the eye spacing, fitted). side -1 = viewer's left.
 */
export const STYLES = {
  soft: { weight: 34, lop: 0.15, label: 'soft smile' },
  half: { weight: 20, lop: 0.35, label: 'half smile' },
  neutral: { weight: 14, lop: 0.12, label: 'neutral line' },
  lop: { weight: 14, lop: 0.75, label: 'lopsided talker' },
  smirk: { weight: 10, lop: 0.45, label: 'smirk' },
  grin: { weight: 8, lop: 0.2, label: 'wide grin' },
};
const ZERO = { w: 1, x: 0, c: 0, bu: 0, bl: 0, rU: 0.36, rL: 0.36, s: 0, tl: 0, tr: 0, o: 0 };
const KEYS = Object.keys(ZERO);

function restOf(style, side, tilt) {
  const up = (raise, other) => (side < 0 ? { tl: raise, tr: other } : { tl: other, tr: raise });
  switch (style) {
    case 'soft': return { ...ZERO, c: 0.2, tl: -tilt / 2, tr: tilt / 2 };
    case 'half': return { ...ZERO, c: 0.18, rU: 0.5, rL: 0.5, s: side * 0.38, ...up(-0.2, 0.1) };
    case 'neutral': return { ...ZERO, w: 0.9, c: 0.04, rU: 0.4, rL: 0.4, tl: -tilt / 4, tr: tilt / 4 };
    case 'lop': return { ...ZERO, c: 0.14, rU: 0.45, rL: 0.45, s: side * 0.2, ...up(-0.1, 0.05) };
    case 'smirk': return { ...ZERO, w: 0.86, x: 0.06 * side, c: 0.06, rU: 0.42, rL: 0.42, s: side * 0.3, ...up(-0.22, 0.07) };
    case 'grin': return { ...ZERO, w: 1.22, c: 0.3, rU: 0.42, rL: 0.42, tl: -0.06, tr: -0.06 };
  }
  throw new Error(`mouth: unknown style ${style}`);
}

/** A cache key as its own string: one built from the caller's can keep theirs alive. Longer keys than KEY_MAX aren't cached. */
const KEY_MAX = 1000, ownKey = s => JSON.parse(JSON.stringify(s));
const STYLE_CACHE = new Map();
/**
 * The mouth personality. Pure function of the hash. Draw order is frozen with the label:
 * style, side, width, curve, tilt, lop, tempo, expressiveness, seed.
 */
export function mouthStyle(hash) {
  const key = String(hash);
  if (STYLE_CACHE.has(key)) return STYLE_CACHE.get(key);
  const R = stream(hash, MOUTH_LABEL);
  const names = Object.keys(STYLES), wts = names.map(n => STYLES[n].weight);
  let x = R() * wts.reduce((a, b) => a + b, 0), style = names[names.length - 1];
  for (let i = 0; i < names.length; i++) { if (x < wts[i]) { style = names[i]; break; } x -= wts[i]; }
  const side = R() < 0.5 ? -1 : 1;
  const ws = 0.92 + R() * 0.16;
  const cs = 0.85 + R() * 0.3;
  const tilt = (R() - 0.5) * 0.08;
  const lop = Math.max(0, STYLES[style].lop + (R() - 0.5) * 0.16);
  const tempo = 0.9 + R() * 0.22;
  const expr = 0.85 + R() * 0.3;
  const seed = Math.floor(R() * 4294967296) >>> 0;
  const r = restOf(style, side, tilt);
  const rest = { ...r, w: r.w * ws, c: r.c * cs, tl: r.tl * cs, tr: r.tr * cs };
  const S = { style, label: STYLES[style].label, side, ws, cs, tilt, lop, tempo, expr, seed, rest };
  if (key.length <= KEY_MAX) {
    if (STYLE_CACHE.size > 4000) STYLE_CACHE.clear();
    STYLE_CACHE.set(ownKey(key), S);
  }
  return S;
}

/* ---------------------------------------------------------------- visemes */

/** The seven mouth shapes of speech. rest is the personality pose (the pauses). */
export const VISEMES = ['rest', 'mbp', 'small', 'aa', 'ee', 'oo', 'fv'];
const VIS = {
  mbp: { w: 0.9, c: 0.04, bu: 0, bl: 0, rU: 0.36, rL: 0.36, k: 0.5 },
  small: { w: 0.74, c: 0.06, bu: 0.06, bl: 0.28, rU: 0.75, rL: 1, k: 0.6 },
  aa: { w: 0.92, c: 0.1, bu: 0.12, bl: 0.82, rU: 0.7, rL: 1, k: 0.6 },
  ee: { w: 1.16, c: 0.08, bu: 0.05, bl: 0.3, rU: 0.95, rL: 1, k: 0.6 },
  oo: { w: 0.46, c: 0, bu: 0.46, bl: 0.74, rU: 1, rL: 1, k: 0.35, o: 1 },
  fv: { w: 0.8, c: 0.08, bu: -0.16, bl: 0.34, rU: 0.55, rL: 0.9, k: 0.5 },
};
export const AMP_MAX = 1.25;
const lerp = (a, b, u) => a + (b - a) * u;
export const lerpP = (a, b, u) => Object.fromEntries(KEYS.map(k => [k, lerp(a[k] ?? ZERO[k], b[k] ?? ZERO[k], u)]));

/**
 * A mouth pose for viseme v at amplitude amp (0 = rest, 1 = the viseme, up to AMP_MAX for an accent). The personality
 * rides along (corners, centre shift, curve, lop). The lips take the viseme's width and shape by amp 0.4; the opening
 * (and the O's hole) follows the amplitude.
 */
export function mouthParams(S, v = 'rest', amp = 1) {
  if (v === 'rest' || amp <= 0) return { ...S.rest };
  const V = VIS[v], a = Math.min(AMP_MAX, amp), u = Math.min(1, a), over = Math.max(0, a - 1), open = v !== 'mbp';
  const lift = S.lop * 0.1 * (open ? 1 : 0.5), base = S.rest;
  const full = {
    w: V.w * (V.o ? 1 : S.ws) * (1 + over * 0.4), x: base.x * 0.7 + (open ? S.lop * S.side * 0.05 : 0),
    c: V.c + Math.max(0, base.c) * 0.5, bu: V.bu * S.expr ** 0.5 * (1 + over * 0.5), bl: V.bl * S.expr * (1 + over),
    rU: V.rU, rL: V.rL, s: open && !V.o ? S.lop * S.side * 0.22 : 0, o: V.o || 0,
    tl: base.tl * V.k - (S.side < 0 ? lift : 0), tr: base.tr * V.k - (S.side > 0 ? lift : 0),
  };
  const shape = lerpP(base, full, Math.min(1, u * 2.5)), opening = lerpP(base, full, u);
  return { ...shape, bu: opening.bu, bl: opening.bl, o: opening.o };
}

/* ---------------------------------------------------------------- the small rig (<= 36px) */

/** At or below this size speaking uses snapped shapes that alternate every syllable (no tween). */
export const SMALL_RIG = 36;
/** The small rig's shapes: the rest line, a half opening, a full opening, and (rig 1) the line stretched. */
export function rig3(S, which) {
  if (which === 'closed') return { ...S.rest };
  if (which === 'stretch') return { ...S.rest, w: S.rest.w * 1.35, c: S.rest.c * 0.5, s: 0 };
  const P = mouthParams(S, which === 'open' ? 'aa' : 'small', 1);
  return which === 'open' ? { ...P, w: P.w * 0.9, bu: 0.2, bl: 1.5 } : { ...P, bu: 0.1, bl: 0.8 };
}

export const sizeClass = size => (size < MINI_SIZE ? 'mini' : size <= SMALL_SIZE ? 'small' : 'full');
/** <= 32px: the rest line is shorter (mini shorter still), with no skew; an opening stays as it is. */
export function simplify(P, cls) {
  if (cls === 'full' || P.bu + P.bl > 0.05) return P;
  const k = cls === 'mini' ? 0.55 : 0.7;
  return { ...P, w: P.w * k, s: 0, x: P.x * 0.5, c: cls === 'mini' ? Math.sign(P.c) * Math.min(Math.abs(P.c), 0.12) : P.c * 0.8, tl: P.tl * 0.5, tr: P.tr * 0.5 };
}

/* ---------------------------------------------------------------- geometry */

const cub = (a, b, c, d, t) => { const m = 1 - t; return m * m * m * a + 3 * m * m * t * b + 3 * m * t * t * c + t * t * t * d; };
/** The two lips as cubic control points, local to the anchor (drawing units). A = base half-width. */
export function lips(P, A) {
  const a = P.w * A, xc = P.x * A, L = [xc - a, P.tl * A], R = [xc + a, P.tr * A];
  const sk = P.s * A, du = (4 / 3) * (P.c - P.bu) * A, dl = (4 / 3) * (P.c + P.bl) * A;
  const cu = P.rU * a, cl = P.rL * a;
  return {
    L, R,
    U: [L, [xc - cu + sk, L[1] + du], [xc + cu + sk, R[1] + du], R],
    D: [R, [xc + cl + sk, R[1] + dl], [xc - cl + sk, L[1] + dl], L],
  };
}
/** Sampled outline (both lips), local. */
export function outlinePts(P, A, n = 12) {
  const { U, D } = lips(P, A), pts = [];
  for (const B of [U, D]) for (let i = 0; i <= n; i++) { const t = i / n; pts.push([cub(B[0][0], B[1][0], B[2][0], B[3][0], t), cub(B[0][1], B[1][1], B[2][1], B[3][1], t)]); }
  return pts;
}
const f2 = v => +v.toFixed(2);
/** Segments per lip in the drawn path. */
export const LIP_SEGS = 16;
/**
 * The lips as path data: a closed polyline through LIP_SEGS points per lip (the start not repeated before the Z).
 * Not cubics: browsers (Skia) stroke a cubic whose handle is short next to the stroke width with sub-pixel gaps near its
 * ends, and a 4.8-unit seal on a 1-unit lip showed them as specks (paper-eyed buddies, ~3% of live frames at 512px).
 * A polyline with round joins strokes cleanly in Chromium, WebKit and bb-raster.
 */
export function pathD(P, A, ox, oy) {
  const pts = outlinePts(P, A, LIP_SEGS), q = [];
  for (let i = 0; i < pts.length; i++) if (i !== LIP_SEGS + 1 && i !== pts.length - 1) q.push(`${f2(pts[i][0] + ox)} ${f2(pts[i][1] + oy)}`); // drop each lip's shared corner once, and the closing L
  return `M${q.join('L')}Z`;
}
/** The O's opening: the inside of the lips inset by half a stroke (a ring one stroke thick), grown by P.o. */
export function holeP(P, A, T) {
  if (!(P.o > 0.02)) return null;
  const d = T / 2 / A, hw = (P.w - d) * P.o, hh = ((P.bu + P.bl) / 2 - d) * P.o;
  if (hw * A < 0.25 || hh * A < 0.25) return null;
  const yc = (P.tl + P.tr) / 2 + P.c + (P.bl - P.bu) / 2;
  return { ...ZERO, w: hw, x: P.x + P.s * 0.5, bu: hh, bl: hh, rU: 1, rL: 1, tl: yc, tr: yc };
}
function inkX(P, A, T) { let lo = Infinity, hi = -Infinity; for (const [x] of outlinePts(P, A, 8)) { lo = Math.min(lo, x); hi = Math.max(hi, x); } return [lo - T / 2, hi + T / 2]; }
/** Side clamp: the ink never runs past the outer edges of the eye pair (moved back, and narrowed if wider). */
export function clampSide(P, A, T, lo, hi) {
  let [a, b] = inkX(P, A, T);
  let Q = P;
  if (b - a > hi - lo) { const k = Math.max(0.2, (hi - lo - T) / (b - a - T)); Q = { ...Q, w: Q.w * k, s: Q.s * k }; [a, b] = inkX(Q, A, T); }
  const shift = a < lo ? lo - a : b > hi ? hi - b : 0;
  return shift ? { ...Q, x: Q.x + shift / A } : Q;
}

/* ---------------------------------------------------------------- placement and fit */

/** A stadium as a capsule: core segment and radius (drawing units). */
export const stadium = (cx, cy, w, h) => (w >= h ? { a: [cx - (w - h) / 2, cy], b: [cx + (w - h) / 2, cy], r: h / 2 } : { a: [cx, cy - (h - w) / 2], b: [cx, cy + (h - w) / 2], r: w / 2 });
/** The eyes as capsules: each open stadium and its blink capsule (widened by `widen`, as thick as T). eyes in tile units. */
export function eyeCaps(eyes, T, widen, sc = [1, 1]) {
  const out = [];
  eyes.forEach((b, i) => {
    const w = b.w * 100 * sc[i], h = b.h * 100 * sc[i];
    out.push(stadium(b.cx * 100, b.cy * 100, w, h), stadium(b.cx * 100, b.cy * 100, w * (1 + widen), T));
  });
  return out;
}
/** Smallest gap (drawing units) between the eye ink and the mouth ink (outline + half stroke); sh moves the eyes. */
export function gapTo(caps, pts, ox, oy, half, sh = [0, 0]) {
  let m = Infinity;
  const X = ox - sh[0], Y = oy - sh[1];
  for (let i = 0; i < pts.length; i++) {
    const px = pts[i][0] + X, py = pts[i][1] + Y;
    for (let j = 0; j < caps.length; j++) {
      const c = caps[j], ax = c.a[0], ay = c.a[1], dx = c.b[0] - ax, dy = c.b[1] - ay, L = dx * dx + dy * dy;
      let t = L ? ((px - ax) * dx + (py - ay) * dy) / L : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(px - ax - t * dx, py - ay - t * dy) - c.r - half;
      if (d < m) m = d;
    }
  }
  return m;
}
/** How much of the look the mouth rides (x, y): the eyes are the pupils; the mouth sits on the face. */
export const LOOK_FOLLOW = [0.5, 0.35];
export const mouthLook = look => [look[0] * LOOK_FOLLOW[0], look[1] * LOOK_FOLLOW[1]];
const eyeShift = look => [look[0] * (1 - LOOK_FOLLOW[0]), look[1] * (1 - LOOK_FOLLOW[1])];
const DIRS = Array.from({ length: 12 }, (_, i) => [Math.cos((i / 12) * Math.PI * 2), Math.sin((i / 12) * Math.PI * 2)]);
/** Is all of the ink (outline + half, in 12 directions) inside the face? inside(x, y): face-group drawing units. */
export function insideFace(inside, pts, ox, oy, half, look = [0, 0]) {
  for (const [x, y] of pts) for (const [dx, dy] of DIRS) if (!inside(x + ox + look[0] + dx * half, y + oy + look[1] + dy * half)) return false;
  return true;
}
/** Design gap between the eyes and the mouth, the floor the tests hold, and the face margin (drawing units). */
export const gapFor = (T, size) => Math.max(0.85 * T, 120 / size);
export const gapFloor = (T, size) => Math.max(T * 0.5, 100 / size);
export const marginFor = (T, size) => Math.max(0.25 * T, 75 / size);
const SCALES = [1, 0.9, 0.8, 0.7, 0.6];
const JAWS = [1, 0.8, 0.64, 0.5, 0.4];
/** The jaw fit scales the opening only (both lips), never the width or the rest line. jaw 0: it talks closed. */
export const jawed = (P, j) => (j === 1 ? P : { ...P, bu: P.bu > 0 || j === 0 ? P.bu * j : P.bu, bl: P.bl * j, o: j === 0 ? 0 : P.o });
/** The speaking still (frame 0, export, a list's held speaking): the closed personality line (sign-off). */
export const speakStill = S => ({ ...S.rest });

/** Every shape speaking can show at this size, before the side clamp (the fit checks all of them). */
export function speakShapes(S, size, jaw = 1) {
  const cls = sizeClass(size);
  const raw = size <= SMALL_RIG
    ? ['closed', 'half', 'open', 'stretch'].map(w => rig3(S, w)).concat([mouthParams(S, 'mbp', 1)])
    : VISEMES.map(v => mouthParams(S, v, v === 'rest' ? 0 : AMP_MAX));
  return raw.map(P => simplify(jawed(P, jaw), cls));
}

/**
 * Where the speaking mouth sits on one buddy at one size. Pure; render.js mouthPlace(g, size) builds ctx and caches.
 *   ctx = { S, size, caps (eyeCaps at the speaking pose), ex, ey, eh (pair centre, eye centre y and height),
 *           lo, hi (the pair's outer edges, relative to ex), A0 (base half-width), T (stroke), inside(x, y),
 *           looks [[x, y]] (drawing units) }
 * Returns { k, jaw, A, cy, cx, rig, lo, hi, T, G, A0, S, cls, size, none }:
 *   jaw    the opening's scale (1 .. 0.4; 0 = no room to open: it talks with a closed line)
 *   rig    <= SMALL_RIG px: 3 (closed / half / open, each step >= 1px), 2 (closed <-> open), 1 (the line stretches),
 *          0 (above SMALL_RIG, or no visible motion fits)
 *   none   no room even for a line: no mouth; the face bounces on every syllable instead
 * Fit: the design gap G below the speaking eyes (open + blink capsules), then the largest width scale k and, for it,
 * the largest jaw that keeps every shape (side-clamped), half stroke plus margin, inside the face at every look.
 */
export function fitMouth({ S, size, caps, ex, ey, eh, lo, hi, A0, T, inside, looks = [[0, 0]] }) {
  const cls = sizeClass(size), half = T / 2, G = gapFor(T, size), margin = marginFor(T, size);
  const need = pts => {
    const ok = y => looks.every(l => gapTo(caps, pts, ex, y, half, eyeShift(l)) >= G);
    let a = ey + eh * 0.5, b = ey + 4 * eh;
    if (ok(a)) return a;
    for (let i = 0; i < 11; i++) { const mid = (a + b) / 2; if (ok(mid)) b = mid; else a = mid; }
    return b;
  };
  const tryFit = (k, jaw) => {
    const A = A0 * k, shapes = speakShapes(S, size, jaw).map(P => clampSide(P, A, T, lo, hi));
    const pts = shapes.flatMap(P => outlinePts(P, A, 6)), cy = need(pts);
    return looks.every(l => insideFace(inside, pts, ex, cy, half + margin, mouthLook(l))) ? { k, jaw, A, cy } : null;
  };
  let fit = null;
  search: for (const k of SCALES) for (const jaw of JAWS) if ((fit = tryFit(k, jaw))) break search;
  if (!fit) search2: for (const k of SCALES) if ((fit = tryFit(k, 0))) break search2;
  let rig = 0;
  if (fit && size <= SMALL_RIG && fit.jaw > 0) {
    const ext = (w, j) => { const v = outlinePts(clampSide(simplify(jawed(rig3(S, w), fit.jaw), cls), fit.A, T, lo, hi), fit.A, 12).map(p => p[j]); return ((Math.max(...v) - Math.min(...v)) * size) / 100; };
    const h = w => ext(w, 1), wd = w => ext(w, 0);
    rig = h('half') - h('closed') >= 1 && h('open') - h('half') >= 1 ? 3 : h('open') - h('closed') >= 1 ? 2 : wd('stretch') - wd('closed') >= 1 ? 1 : 0;
  }
  const base = { rig, cx: ex, lo, hi, T, G, A0, S, cls, size };
  return fit ? { ...fit, ...base, none: false } : { k: 0, jaw: 0, A: A0, cy: ey + eh, ...base, none: true };
}

/** Resolve a pose at a size: the jaw, the small-size simplification, the side clamp. */
export function fitParams(P, place) { return clampSide(simplify(jawed(P, place.jaw), place.cls), place.A, place.T, place.lo, place.hi); }
/** Path data in the tile's 0..100 drawing (face-group coordinates) for pose P at a place: lips, and the O's opening. */
export function mouthPath(P, place) {
  const Q = fitParams(P, place), H = holeP(Q, place.A, place.T);
  return { d: pathD(Q, place.A, place.cx, place.cy), hole: H ? pathD(H, place.A, place.cx, place.cy) : null, sw: f2(place.T), P: Q };
}
/** Does this buddy talk with no visible mouth motion at this size? Then its face bounces on every syllable, at half. */
export const quietTalker = place => place.none || (place.size <= SMALL_RIG && place.rig === 0);
/** Face bounce (scale over 1): stressed syllables for a buddy whose mouth moves; every syllable, half, for a quiet one. */
export const BOUNCE = 0.03, QUIET_BOUNCE = 0.015;

/* ---------------------------------------------------------------- the sequencer */
//
// Seeded per utterance (`${hash}:${utteranceId}` or any string), so a still, a filmstrip and a loop are reproducible
// frame for frame. With text it reads the words (vowels pick the shape, m/b/p close the lips, f/v tuck them,
// punctuation sets the pauses); without text it babbles to the same rules. Syllables 90-180ms (stressed x1.2,
// phrase-final x1.35), phrases of 3-9 syllables, pauses 200-600ms; an amplitude envelope that declines through the
// phrase; lips pass through a part-close between syllables; every channel is a monotone cubic (no overshoot, no pops);
// blinks land on some phrase boundaries and, rarely, on a stress, never two within 1.5s.

export const SEQ_VERSION = 'bb-speak 1.0.0';
export const SYL_MS = [90, 180];
export const PHRASE_SYL = [3, 9];
export const PAUSE_MS = [200, 600];
/** Reduced motion: hold each pose this long and snap (no tween, no face bounce, no blinks). */
export const REDUCED_HOLD = 280;
/** The longest utterance. Not exported, so render.js repeats it (the package root exports all of this file): keep them equal. */
const SPEECH_MAX_MS = 600000;
/** The most text (characters, the same as in render.js) and the most windows sequence() reads. */
const TEXT_MAX = 2000, WINDOWS_MAX = 2000;
/** The 1.9 loop's two phrases in a 3.0s loop: also the default babble when render() gets no speech. */
export const LOOP_MS = 3000;
export const LOOP_WINDOWS = [[200, 1200], [1600, 2600]];

function rng(seed) {
  const s = String(seed), R = sfc32(fnv1a(s), fnv1a(s + '|b'), fnv1a(s + '|c'), fnv1a(s + '|d'));
  for (let i = 0; i < 12; i++) R();
  return R;
}
const pickW = (R, items) => { let x = R() * items.reduce((a, [, w]) => a + w, 0); for (const [v, w] of items) { if (x < w) return v; x -= w; } return items[items.length - 1][0]; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const NUCLEI = [['aa', 28], ['ee', 22], ['small', 26], ['oo', 14]];
const LENGTHS = [[3, 1], [4, 2], [5, 3], [6, 3], [7, 2], [8, 1], [9, 1]];

const VOWEL = /[aeiouy]+/g;
function nucleusOf(vg) {
  if (/^(ou|ow|oo|u|o|oa|oi|oy|uo|w)/.test(vg)) return 'oo';
  if (/^(a|au|aw)/.test(vg) && !/^(ai|ay)/.test(vg)) return 'aa';
  if (/^(e|i|y|ai|ay|ei|ey|ee|ea|ie)/.test(vg)) return 'ee';
  return 'small';
}
/** Words to syllables: { v, onset, stress }. Rough English, which is plenty for lips. */
function syllablesOf(word) {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return [];
  const groups = [];
  let m, last = 0;
  VOWEL.lastIndex = 0;
  while ((m = VOWEL.exec(w))) { groups.push({ pre: w.slice(last, m.index), vg: m[0] }); last = m.index + m[0].length; }
  if (groups.length > 1 && /e$/.test(w) && groups[groups.length - 1].vg === 'e' && last === w.length) groups.pop();
  if (!groups.length) groups.push({ pre: w, vg: '' });
  return groups.map((gp, i) => ({
    v: gp.vg ? nucleusOf(gp.vg) : 'small',
    onset: /[mbp]$/.test(gp.pre) || (i === 0 && /^[mbp]/.test(gp.pre)) ? 'mbp' : /[fv]$/.test(gp.pre) || /^(f|v|ph)/.test(gp.pre) ? 'fv' : null,
    stress: i === 0 && (groups.length > 1 || w.length > 3),
  }));
}
/** Text to phrases of syllables; punctuation ends a phrase (, ; : short, . ! ? long). Long runs split at 9. */
function phrasesOf(text) {
  const out = [];
  let cur = [];
  const flush = long => { if (cur.length) out.push({ syl: cur, long }); cur = []; };
  for (const tok of text.split(/(\s+|[,.;:!?…—]+)/)) {
    if (!tok || /^\s+$/.test(tok)) continue;
    if (/^[,;:—]+$/.test(tok)) { flush(false); continue; }
    if (/^[.!?…]+$/.test(tok)) { flush(true); continue; }
    const s = syllablesOf(tok);
    if (cur.length + s.length > PHRASE_SYL[1] && cur.length >= PHRASE_SYL[0]) flush(false);
    cur.push(...s);
  }
  flush(true);
  return out;
}

/**
 * sequence({ seed, text, ms, windows, tempo, expr, blinkMs }) -> { seed, ms, phrases, syllables, keys, blinks }
 *   seed     any string or number (per utterance)
 *   text     optional words to lip-sync (the first 2,000 characters); else it babbles
 *   ms       length (babble fills it; text runs as long as it needs unless ms caps it)
 *   windows  optional [[t0, t1], ...]: one phrase per window, timed to fill it (the 1.9 loop's two phrases); the first 2,000
 *   tempo    syllable rate factor (mouthStyle().tempo); expr amplitude factor (mouthStyle().expr)
 *   blinkMs  how long a blink lasts (render.js BLINK_MS): no blink starts too late to finish
 */
export function sequence({ seed = 0, text = null, ms = 3000, windows = null, tempo = 1, expr = 1, blinkMs = 180 } = {}) {
  ms = !Number.isFinite(+ms) ? 3000 : +ms > SPEECH_MAX_MS ? SPEECH_MAX_MS : ms;
  if (!Number.isFinite(+tempo)) tempo = 1;
  if (text) text = String(text).slice(0, TEXT_MAX);
  const R = rng(seed), phrases = [], syllables = [], blinks = [];
  const planned = text ? phrasesOf(text) : null;
  const plan = i => {
    if (planned) return planned[i] || null;
    const n = pickW(R, LENGTHS), syl = [];
    let since = 9, prev = null;
    for (let j = 0; j < n; j++) {
      const stress = j === 0 ? R() < 0.55 : since >= 3 || (since >= 2 && R() < 0.6);
      since = stress ? 1 : since + 1;
      let v = pickW(R, NUCLEI);
      if (v === prev && R() < 0.5) v = pickW(R, NUCLEI);
      prev = v;
      const x = R(), onset = x < 0.17 ? 'mbp' : x < 0.29 ? 'fv' : null;
      syl.push({ v, onset, stress });
    }
    return { syl, long: R() < 0.3 };
  };
  let t = windows ? windows[0][0] : 80 + Math.floor(R() * 60);
  for (let i = 0; ; i++) {
    const ph = plan(i);
    if (!ph) break;
    const n = ph.syl.length;
    let durs = ph.syl.map((s, j) => clamp((SYL_MS[0] + R() * (SYL_MS[1] - SYL_MS[0])) / tempo, SYL_MS[0] * 0.85, SYL_MS[1] * 1.1) * (s.stress ? 1.2 : 1) * (j === n - 1 ? 1.35 : 1));
    if (windows) {
      if (!windows[i] || i >= WINDOWS_MAX) break;
      const [w0, w1] = windows[i], sum = durs.reduce((a, b) => a + b, 0);
      durs = durs.map(d => (d * (w1 - w0)) / sum); t = w0;
    } else if (!planned && t + durs.reduce((a, b) => a + b, 0) > ms - 120) break;
    const p0 = t;
    ph.syl.forEach((s, j) => {
      const decl = 1 - (0.22 * j) / Math.max(1, n - 1);
      let amp = (0.62 + R() * 0.18) * (s.stress ? 1.3 : 1) * decl * expr * (j === n - 1 ? 0.85 : 1);
      amp = clamp(amp, 0.35, AMP_MAX);
      syllables.push({ t0: t, t1: t + durs[j], v: s.v, onset: s.onset, stress: s.stress, amp, phrase: i });
      if (s.stress && R() < 0.06 && !blinks.some(b => t - b < 1500)) blinks.push(Math.round(t));
      t += durs[j];
    });
    phrases.push({ t0: p0, t1: t });
    const pause = PAUSE_MS[0] + R() * (ph.long ? 0.55 : 0.5) * (PAUSE_MS[1] - PAUSE_MS[0]) + (ph.long ? 0.45 * (PAUSE_MS[1] - PAUSE_MS[0]) : 0);
    if (pause >= 320 && R() < 0.45 && !blinks.some(b => t - b < 1500)) blinks.push(Math.round(t + 40));
    t += Math.min(pause, PAUSE_MS[1]);
    if (!windows && planned && ms && t > ms) break;
  }
  const end = windows ? ms : planned ? Math.max(ms || 0, Math.ceil(t)) : ms;
  const keys = [];
  const K = (tk, v, amp) => keys.push({ t: tk, v, amp });
  phrases.forEach((ph, i) => {
    K(ph.t0 - 50, 'rest', 0);
    syllables.filter(s => s.phrase === i).forEach((s, j) => {
      const d = s.t1 - s.t0;
      if (s.onset) { const a = s.onset === 'fv' ? 0.9 : 1; K(s.t0 + 4, s.onset, a); K(s.t0 + Math.min(35, 0.22 * d), s.onset, a); }
      else if (j > 0) K(s.t0, 'small', 0.25 * s.amp);
      K(s.t0 + (s.onset ? 0.6 : 0.42) * d, s.v, s.amp);
      K(s.t0 + 0.68 * d, s.v, s.amp * 0.86);
    });
    K(ph.t1 + 70, 'rest', 0);
  });
  keys.sort((a, b) => a.t - b.t);
  return { version: SEQ_VERSION, seed: String(seed), ms: end, text: text || null, phrases, syllables, keys, blinks: blinks.filter(b => b < end - blinkMs) };
}

/** Monotone cubic (Fritsch-Carlson) through (xs, ys): smooth, no overshoot, flat at every turn. */
function monotone(xs, ys) {
  const n = xs.length, d = [], m = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i] || 1));
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (3 * (xs[i + 1] - xs[i - 1])) / ((2 * xs[i + 1] - xs[i] - xs[i - 1]) / d[i - 1] + (xs[i + 1] + xs[i] - 2 * xs[i - 1]) / d[i]);
  return (i, u) => { const h = xs[i + 1] - xs[i], u2 = u * u, u3 = u2 * u; return (2 * u3 - 3 * u2 + 1) * ys[i] + (u3 - 2 * u2 + u) * h * m[i] + (-2 * u3 + 3 * u2) * ys[i + 1] + (u3 - u2) * h * m[i + 1]; };
}

/**
 * A player for a sequence and a mouth style: at(t, { reduced, small }) -> { P, open, bounce, beat, blink, speaking }.
 *   P        the mouth pose; the personality rest in the pauses
 *   open     0..1, how open
 *   bounce   0..1, a sine over the syllable on STRESSED syllables only (render.js: face sc = 1 + BOUNCE * bounce)
 *   beat     0..1, the same sine on EVERY syllable (render.js: a quiet talker, sc = 1 + QUIET_BOUNCE * beat)
 *   blink    eye openness 0..1 (multiplied into render.js blinkY); opts.blink(ms) is render.js blinkOpen
 *   speaking true inside a phrase (+ its release)
 * small (<= SMALL_RIG, the place's rig 3 / 2 / 1): shapes that visibly alternate, snapped. 3: every syllable starts
 *   closed, then half, then (stressed or a strong open vowel) open. 2: closed, then open. 1: the line stretches.
 * reduced (prefers-reduced-motion): rest / half / open on a REDUCED_HOLD grid, no tween, no bounce, no blinks
 *   (at > SMALL_RIG the viseme shapes 'small' and 'aa' at amplitude 1, which the fit covers).
 */
export function speaker(seq, S, { blink = null } = {}) {
  const rest = mouthParams(S, 'rest', 0), keys = seq.keys, xs = keys.map(k => k.t);
  const Ps = keys.map(k => mouthParams(S, k.v, k.amp)), ch = Object.keys(rest);
  const curves = Object.fromEntries(ch.map(c => [c, monotone(xs, Ps.map(P => P[c]))]));
  const inPhrase = t => seq.phrases.some(p => t >= p.t0 - 50 && t <= p.t1 + 70);
  const sylAt = t => seq.syllables.find(s => t >= s.t0 && t < s.t1) || null;
  const smooth = t => {
    if (!keys.length || t <= xs[0] || t >= xs[xs.length - 1]) return { ...rest };
    let i = 0, hi = xs.length - 1;
    while (hi - i > 1) { const mid = (i + hi) >> 1; if (xs[mid] <= t) i = mid; else hi = mid; }
    const u = (t - xs[i]) / (xs[i + 1] - xs[i] || 1);
    const P = Object.fromEntries(ch.map(c => [c, curves[c](i, u)]));
    P.bl = Math.max(0, P.bl); P.bu = Math.max(-0.2, P.bu); P.w = Math.max(0.2, P.w); P.o = Math.max(0, Math.min(1, P.o));
    return P;
  };
  const openOf = P => clamp((P.bu + P.bl) / 1.0, 0, 1);
  const strong = s => s.stress || (s.amp >= 0.7 && s.v !== 'small');
  const step = (s, n, t) => { const u = (t - s.t0) / (s.t1 - s.t0); if (n === 1) return u < 0.35 ? 'closed' : 'stretch'; if (n === 2) return u < 0.35 ? 'closed' : 'open'; return u < 0.3 ? 'closed' : u < 0.5 || !strong(s) ? 'half' : 'open'; };
  return {
    seq, S,
    at(t, { reduced = false, small = false } = {}) {
      const speaking = inPhrase(t);
      if (reduced) {
        const tw = Math.floor(t / REDUCED_HOLD) * REDUCED_HOLD + REDUCED_HOLD / 2, s = sylAt(tw);
        let P = { ...rest };
        if (s && small === 1) P = strong(s) ? rig3(S, 'stretch') : { ...rest };
        else if (s && small) P = rig3(S, strong(s) ? 'open' : 'half');
        else if (s && small === false) P = mouthParams(S, strong(s) ? 'aa' : 'small', 1);
        return { P, open: 0, bounce: 0, beat: 0, blink: 1, speaking };
      }
      let bl = 1;
      if (blink) for (const b of seq.blinks) if (t >= b) bl = Math.min(bl, blink(t - b));
      const s = sylAt(t), sine = s ? Math.sin((Math.PI * (t - s.t0)) / (s.t1 - s.t0)) : 0;
      const P = small ? (s ? rig3(S, step(s, small, t)) : { ...rest }) : small === 0 ? { ...rest } : smooth(t);
      return { P, open: openOf(P), bounce: s && s.stress ? sine : 0, beat: sine, blink: bl, speaking };
    },
  };
}
