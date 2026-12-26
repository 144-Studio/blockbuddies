// Block Buddies renderer v1: genome -> SVG string. Zero dependencies, plain ES module.
//
//   render(genome, { size = 36, scheme = 'light', art = false, token, animate, backdrop, caption })
//   (1.6: art caption { title, subline }; toy-mode hooks opts.toy and opts.settle, used only by toy.js)
//   (1.7: eyes drawn EYE_GROW larger, refitted to the same incircle share; toy foreshortening
//    channel opts.toy.fore; idle glances travel on a gentle arc; art marks its tile and eyes
//    data-bb="tile" so the ABX live view can hide the print under the toy)
//   (1.7.2: every eye is a stadium (corner radius min(w,h)/2); a blink closes the HEIGHT only, to a
//    round-capped line as thick as the face's smile stroke; close 60ms ease-in, hold 30, open 90 ease-out)
//   (1.8: crop variants opts.crop 'tile' | 'pad' | 'bleed' (AVATAR-URLS.md); export stills stillOptions(mode);
//    a slot that changes kind (error <-> needs-you) crossfades over SLOT_XFADE_MS instead of swapping)
//   (1.8.2: no conflation seams in browsers: a plate stops SEAM_BAND_PX short of the edges its shape runs along,
//    blocks that abut run the lower colour under the upper one, and pad draws its frame over the tile, not a clip; a slid block in the
//    face's colour that touches the face is drawn in the face's path; pad's frame cuts a corner disc/dot cutout itself)
//   (1.10: mouths, speaking only (sign-off, mouth.js): the capsule is replaced by the buddy's own mouth, a
//    two-lip shape in the eye colour, lip-synced by a seeded sequencer (opts.speech = { seed, text, ms }); the pauses and
//    the speaking still show its closed personality line. Every other mode, mood and celebrate is byte-identical to 1.8.2)
//   (1.10.2: the temperament's blink clock runs through a given utterance, snapped to its pauses (speechBlinks);
//    speech { hold: 'half' } holds one half-open shape (the toy under reduced motion). Stills and the default loop unchanged)
//
// - size < 24 draws the mini rig: the tile crops to its face block (as DorkOS's xs avatar).
//   A teammate (genome(hash, { variant })) fills that face with its variant tone, so
//   teammates differ at 18px too. All variant colour comes from the genome, none from here.
// - scheme ('light' | 'dark') is the page the buddy sits on. The tile itself is
//   theme-invariant by construction (ground >= 3:1 on both pages); scheme sets the
//   optional backdrop and, in art mode, the poster-margin sheet.
// - art: true renders full scale with the art-only features (print, paper, mount).

import { css, traitLine, LAYOUT_NAMES, MINI_INSET, MINI_SIZE, SMALL_SIZE, stream, fnv1a, lum, structure, INCIRCLE, EYE_FIT, hslToRgb } from './genome.js';
import { mouthStyle, fitMouth, mouthPath, mouthLook, eyeCaps, gapTo, gapFloor, insideFace, outlinePts, fitParams, sequence, speaker, quietTalker, mouthParams, rig3, SMALL_RIG, BOUNCE, QUIET_BOUNCE, LOOP_MS, LOOP_WINDOWS } from './mouth.js';

/** Bumped whenever the drawn SVG changes; pinned in test.mjs with the render fingerprint. */
export const RENDERER_VERSION = 'bb-render 1.10.2 (2026-10-22)';

const r2 = v => +v.toFixed(2);
const r3 = v => +v.toFixed(3);
/** A size option as a finite number (a numeric string counts), else the default: it goes into the markup as is. */
const sizeOr = (v, d) => { const n = typeof v === 'string' && v.trim() ? +v : v; return Number.isFinite(n) ? n : d; };

/** Primitive paths in a 0..100 cell. Rotation k turns the shape 90deg clockwise k times. */
export const PRIM_PATH = {
  disc: '<circle cx="50" cy="50" r="50"/>',
  dot: '<circle cx="50" cy="50" r="23"/>',
  square: '<rect width="100" height="100"/>',
  quarter: '<path d="M0 100V0A100 100 0 0 1 100 100Z"/>',
  half: '<path d="M0 100A50 50 0 0 1 100 100Z"/>',
  arch: '<path d="M0 100V50A50 50 0 0 1 100 50V100Z"/>',
  triangle: '<path d="M0 0L100 100H0Z"/>',
  leaf: '<path d="M0 100A100 100 0 0 1 100 0A100 100 0 0 1 0 100Z"/>',
};

const TILE_RADIUS = 0.19; // agents stay squares, ~19% corner
const PAGE = { light: 'hsl(0 0% 98%)', dark: 'hsl(0 0% 4%)' };
const SHEET_DARK = { h: 30, s: 8, l: 10 };

/* ------------------------------------------------------------------ face geometry */

/**
 * The eyes in tile units (0..1) for a given size, read from the genome's per-size-class
 * eye boxes (already fitted inside the face's incircle). Shared by the renderer and the
 * clip check, so what we test is exactly what we draw.
 */
export function eyeBoxes(g, size) {
  const mini = size < MINI_SIZE, cls = mini ? 'mini' : size < SMALL_SIZE ? 'small' : 'full';
  const F = g.derived.face, { cx, cy, e, sp } = grownEyes(F, F.eyes[cls], mini);
  const pill = F.eye === 'pill', w = pill ? e * 0.8 : e, h = pill ? e * 1.38 : e;
  return { mini, e, sp, eyes: [{ cx: cx - sp / 2, cy, w, h }, { cx: cx + sp / 2, cy, w, h }] };
}

/**
 * 1.7: the eyes are drawn EYE_GROW larger than the genome's boxes (the genome is frozen, so the
 * scale lives here). Spacing stays; the pair is refitted exactly as genome.js fits it (scaled
 * down, never up, until it reaches EYE_FIT of the face's incircle, gaze included), so a pair
 * that already filled its incircle grows only as far as the incircle allows.
 */
export const EYE_GROW = 1.25;
const reachOf = (pill, e, sp) => (pill ? Math.hypot(sp / 2, (e * 1.38) / 2 - (e * 0.8) / 2) + (e * 0.8) / 2 : sp / 2 + e / 2);
function grownEyes(F, E, mini) {
  const pill = F.eye === 'pill', e0 = E.e / E.scale, sp0 = E.sp / E.scale, e1 = e0 * EYE_GROW;
  const rho = mini ? INCIRCLE[F.prim][2] * MINI_INSET : F.incircle, gz = Math.hypot(F.gaze[0], F.gaze[1]);
  const k = Math.min(1, (rho * EYE_FIT - gz) / reachOf(pill, e1, sp0));
  return { cx: E.cx, cy: E.cy, e: e1 * k, sp: sp0 * k };
}

const unrot = ([x, y], k) => { for (let i = 0; i < ((k % 4) + 4) % 4; i++) [x, y] = [y, 1 - x]; return [x, y]; };
const EPS = 1e-9;
function insidePrim(p, u, v) {
  const d2 = (x, y) => x * x + y * y;
  switch (p) {
    case 'disc': return d2(u - 0.5, v - 0.5) <= 0.25 + EPS;
    case 'dot': return d2(u - 0.5, v - 0.5) <= 0.0529 + EPS;
    case 'square': return u >= -EPS && u <= 1 + EPS && v >= -EPS && v <= 1 + EPS;
    case 'quarter': return u >= -EPS && v <= 1 + EPS && d2(u, 1 - v) <= 1 + EPS;
    case 'half': return v <= 1 + EPS && d2(u - 0.5, v - 1) <= 0.25 + EPS;
    case 'arch': return (u >= -EPS && u <= 1 + EPS && v >= 0.5 - EPS && v <= 1 + EPS) || d2(u - 0.5, v - 0.5) <= 0.25 + EPS;
    case 'triangle': return u >= -EPS && v <= 1 + EPS && u <= v + EPS;
    case 'leaf': return d2(u, v) <= 1 + EPS && d2(1 - u, 1 - v) <= 1 + EPS;
    default: return false;
  }
}
/**
 * 1.7.3 (audit P1-1): the ground fringe. Where a block covers a tile corner, the ground under it and the
 * block above both antialias against the same rounded clip, and a 1px rim of ground shows. So the ground
 * leaves out each 19x19 corner square that a block's ink covers completely (its shape, or its plate; a
 * cutout's hole doesn't count, the ground shows there). offs: per-block [dx, dy] in tile units, for a
 * held pose that slid (working); a block that turns or scales doesn't cover anything.
 */
function cornerCover(D, offs = null, still = null) {
  const r = TILE_RADIUS, n = D.n, K = 7;
  return [[0, 0], [1, 0], [1, 1], [0, 1]].map(([cx, cy]) => {
    for (let i = 0; i < D.blocks.length; i++) {
      if (still && !still(i)) continue;
      const b = D.blocks[i], [dx, dy] = offs ? offs[i] : [0, 0];
      let all = true;
      for (let a = 0; a < K && all; a++) for (let c = 0; c < K && all; c++) {
        const x = (cx ? 1 - r : 0) + ((a + 0.5) / K) * r - dx, y = (cy ? 1 - r : 0) + ((c + 0.5) / K) * r - dy;
        const u = (x * n - b.c) / b.w, v = (y * n - b.r) / b.h;
        if (u < 0 || u > 1 || v < 0 || v > 1) { all = false; break; }
        const [pu, pv] = unrot([u, v], b.rot), inPrim = insidePrim(b.prim, pu, pv);
        if (b.plate ? b.cut && inPrim : !inPrim) all = false;
      }
      if (all) return true;
    }
    return false;
  });
}
/** The ground as path data: the tile, less each covered corner square. */
function groundD(cov) {
  const r = TILE_RADIUS * 100, q = 100 - r, P = [];
  P.push(...(cov[0] ? [[0, r], [r, r], [r, 0]] : [[0, 0]]));
  P.push(...(cov[1] ? [[q, 0], [q, r], [100, r]] : [[100, 0]]));
  P.push(...(cov[2] ? [[100, q], [q, q], [q, 100]] : [[100, 100]]));
  P.push(...(cov[3] ? [[r, 100], [r, q], [0, q]] : [[0, 100]]));
  return 'M' + P.map(([x, y]) => `${r2(x)} ${r2(y)}`).join('L') + 'Z';
}
const groundSVG = (D, fill) => { const cov = cornerCover(D); return cov.some(Boolean) ? `<path d="${groundD(cov)}" fill="${fill}"/>` : `<rect width="100" height="100" fill="${fill}"/>`; };

function insideRoundedTile(x, y, r) {
  if (x < -EPS || x > 1 + EPS || y < -EPS || y > 1 + EPS) return false;
  const qx = Math.min(x, 1 - x), qy = Math.min(y, 1 - y);
  if (qx >= r || qy >= r) return true;
  return (r - qx) ** 2 + (r - qy) ** 2 <= r * r + EPS;
}
function outline({ cx, cy, w, h }, n = 32) {
  // Every eye is a stadium: corner radius min(w, h)/2. A dot is a circle, a pill a tall stadium,
  // a closing eye a wide one (a round-capped line).
  const pts = [], r = Math.min(w, h) / 2, hx = Math.max(0, w / 2 - r), hy = Math.max(0, h / 2 - r);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, s = Math.sin(a), c = Math.cos(a);
    pts.push([cx + c * r + (c < -1e-12 ? -hx : c > 1e-12 ? hx : 0), cy + s * r + (s < -1e-12 ? -hy : s > 1e-12 ? hy : 0)]);
  }
  if (hy > 0) for (let i = 0; i <= 4; i++) { const y = cy - hy + (i / 4) * 2 * hy; pts.push([cx - r - hx, y], [cx + r + hx, y]); }
  if (hx > 0) for (let i = 0; i <= 4; i++) { const x = cx - hx + (i / 4) * 2 * hx; pts.push([x, cy - r - hy], [x, cy + r + hy]); }
  return pts;
}

/**
 * 1.7.2 blinks. The face's line-mark stroke at a size (the smile / glad arcs, the wink, the offline
 * U): a closed eye is a line of exactly this thickness with round caps, so the caps always match.
 * In the 0..100 drawing.
 */
export const lineStroke = (e, size) => Math.max(e * 32, 100 / size);
/** A closed eye is BLINK_WIDEN wider than the open one (an optional +8%). */
export const BLINK_WIDEN = 0.08;
/**
 * The eye box at openness y (1 open, 0 closed): the height closes to the stroke floor, never
 * thinner; the width grows by up to BLINK_WIDEN. w, h, T in the same units. Shared by every
 * drawn eye, the print's blink frames and the clip checks.
 */
export function eyeShape(w, h, y, T) {
  const o = Math.max(0, Math.min(1, y));
  return { w: w * (1 + BLINK_WIDEN * (1 - o)), h: Math.max(T, T + (h - T) * o) };
}
/** Blink timing (ms): close 60 ease-in, hold 30, open 90 ease-out. */
export const BLINK = { close: 60, hold: 30, open: 90 };
/** Openness of a blink `ms` in (1 -> 0 -> 1); `k` stretches it (a slow blink is k = 7/3, 420ms). */
export function blinkOpen(ms, k = 1) {
  const c = BLINK.close * k, hd = BLINK.hold * k, op = BLINK.open * k;
  if (ms <= 0 || ms >= c + hd + op) return 1;
  if (ms < c) return 1 - (ms / c) ** 3;
  if (ms < c + hd) return 0;
  return 1 - (1 - (ms - c - hd) / op) ** 3;
}
export const BLINK_MS = BLINK.close + BLINK.hold + BLINK.open;
/**
 * 1.7.3: a line-mark arc (glad smile, wink, offline U) is sized by the eye SPACING, not the eye:
 * 80% of the spacing wide, and never so wide that the gap between the pair's ink (caps included)
 * drops under one stroke. Half-width and height in the 0..100 drawing, for spacing sp (tile units).
 */
export function arcSize(sp, sw, fit = null) {
  const S = sp * 100, hw0 = Math.max(sw / 2, Math.min(0.4 * S, S / 2 - sw));
  if (!fit) return { hw: hw0, hh: (hw0 * 45) / 55 };
  // 1.7.3 (audit P1-2): and inside the face: every point of both strokes (half the stroke included)
  // within EYE_FIT of the face's incircle, like the open eyes. Shrinks the arcs, never the gap.
  const { R, off, up } = fit, ok = k => {
    const hw = hw0 * k, hh = (hw * 45) / 55, s = up ? 1 : -1;
    for (const c of [-S / 2, S / 2]) for (let i = 0; i <= 16; i++) {
      const u = i / 16, x = c - hw + 2 * hw * u, y = s * ((1 - u) ** 2 * (hh / 2) + 2 * u * (1 - u) * (-1.5 * hh) + u * u * (hh / 2));
      if (Math.hypot(x + off[0], y + off[1]) + sw / 2 > R) return false;
    }
    return true;
  };
  let lo = 0, hi = 1;
  if (ok(1)) lo = 1; else for (let j = 0; j < 14; j++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
  const hw = hw0 * lo;
  return { hw, hh: (hw * 45) / 55 };
}
/** The fit for a buddy's line marks: the incircle (EYE_FIT of it) around the pair, in the 0..100 drawing. */
function arcFitOf(g, size, up) {
  const F = g.derived.face, mini = size < MINI_SIZE, rho = mini ? INCIRCLE[F.prim][2] * MINI_INSET : F.incircle;
  return { R: rho * EYE_FIT * 100, off: [F.gaze[0] * 100, F.gaze[1] * 100], up };
}

/**
 * Do the eyes clip at this size? True when any point of either eye leaves the face
 * shape, or leaves the tile (rounded corner included, except in full-bleed art).
 */
export function eyesClip(g, size, { art = false } = {}) {
  const D = g.derived, fb = D.blocks[D.fbI], { mini, eyes } = eyeBoxes(g, size);
  for (const eye of eyes) {
    for (const [x, y] of outline(eye)) {
      let u, v;
      if (mini) { u = (x - (1 - MINI_INSET) / 2) / MINI_INSET; v = (y - (1 - MINI_INSET) / 2) / MINI_INSET; }
      else { u = (x * D.n - fb.c) / fb.w; v = (y * D.n - fb.r) / fb.h; }
      const [pu, pv] = unrot([u, v], fb.rot);
      if (!insidePrim(fb.prim, pu, pv)) return true;
      if (!art && !insideRoundedTile(x, y, TILE_RADIUS)) return true;
    }
  }
  return false;
}

/** What you can tell apart at 36px: layout, orientation, shapes, scheme, hue, eyes. */
export function signature36(g) {
  const f = g.features;
  return [f.layout, f.orientation, (f.placement || []).join(''), f.shapes.map(s => s.join('')).join('.'), f.scheme, f.hue, f.signal ? 'S' : '', f.eyes].join('|');
}

/* ------------------------------------------------------------------ geometry as path data */
//
// Every block is drawn as absolute path data in the tile's 0..100 space, so pieces that share
// a fill can go into ONE <path>: no anti-aliasing seam where two same-fill shapes meet.
// All primitives run clockwise, so adjacent subpaths cancel cleanly under nonzero fill.

const CIRCLE = (cx, cy, r) => [['M', cx - r, cy], ['A', r, 0, 1, cx + r, cy], ['A', r, 0, 1, cx - r, cy], ['Z']];
const PRIM_SEGS = {
  disc: CIRCLE(50, 50, 50),
  dot: CIRCLE(50, 50, 23),
  square: [['M', 0, 0], ['L', 100, 0], ['L', 100, 100], ['L', 0, 100], ['Z']],
  quarter: [['M', 0, 100], ['L', 0, 0], ['A', 100, 0, 1, 100, 100], ['Z']],
  half: [['M', 0, 100], ['A', 50, 0, 1, 100, 100], ['Z']],
  arch: [['M', 0, 100], ['L', 0, 50], ['A', 50, 0, 1, 100, 50], ['L', 100, 100], ['Z']],
  triangle: [['M', 0, 0], ['L', 100, 100], ['L', 0, 100], ['Z']],
  leaf: [['M', 0, 100], ['A', 100, 0, 1, 100, 0], ['A', 100, 0, 1, 0, 100], ['Z']],
};

/**
 * 1.8.2: each primitive's cell less the primitive, clockwise, as explicit outlines (no edge drawn twice): a cutout's
 * plate in the browser path, the ground showing through where the shape is. Every arc is the primitive's own, reversed.
 */
const CIRCLE_CCW = (cx, cy, r) => [['M', cx - r, cy], ['A', r, 0, 0, cx + r, cy], ['A', r, 0, 0, cx - r, cy], ['Z']];
const SQUARE = [['M', 0, 0], ['L', 100, 0], ['L', 100, 100], ['L', 0, 100], ['Z']];
const COMP_SEGS = {
  disc: [...SQUARE, ...CIRCLE_CCW(50, 50, 50)],
  dot: [...SQUARE, ...CIRCLE_CCW(50, 50, 23)],
  square: [],
  quarter: [['M', 0, 0], ['L', 100, 0], ['L', 100, 100], ['A', 100, 0, 0, 0, 0], ['Z']],
  half: [['M', 0, 0], ['L', 100, 0], ['L', 100, 100], ['A', 50, 0, 0, 0, 100], ['Z']],
  arch: [['M', 0, 0], ['L', 100, 0], ['L', 100, 50], ['A', 50, 0, 0, 0, 50], ['Z']],
  triangle: [['M', 0, 0], ['L', 100, 0], ['L', 100, 100], ['Z']],
  leaf: [['M', 0, 0], ['L', 100, 0], ['A', 100, 0, 0, 0, 100], ['Z'], ['M', 100, 0], ['L', 100, 100], ['L', 0, 100], ['A', 100, 0, 0, 100, 0], ['Z']],
};

/** A primitive (0..100 cell, turned `rot` quarter turns clockwise) placed at (tx, ty), scale s. */
function segsD(segs, tx, ty, s, rot = 0) {
  const turns = ((rot % 4) + 4) % 4;
  const P = (x, y) => { for (let i = 0; i < turns; i++) [x, y] = [100 - y, x]; return `${r2(tx + x * s)} ${r2(ty + y * s)}`; };
  return segs.map(([c, ...a]) => (c === 'Z' ? 'Z' : c === 'A' ? `A${r2(a[0] * s)} ${r2(a[0] * s)} 0 ${a[1]} ${a[2]} ${P(a[3], a[4])}` : `${c}${P(a[0], a[1])}`)).join('');
}
const blockD = (b, n) => segsD(PRIM_SEGS[b.prim], b.c * (100 / n), b.r * (100 / n), (b.w * (100 / n)) / 100, b.rot);
const plateD = (b, n) => segsD(PRIM_SEGS.square, b.c * (100 / n), b.r * (100 / n), (b.w * (100 / n)) / 100);
const holedD = (b, n) => segsD(COMP_SEGS[b.prim], b.c * (100 / n), b.r * (100 / n), (b.w * (100 / n)) / 100, b.rot);
const rectD = (x, y, w) => segsD(PRIM_SEGS.square, x, y, w / 100);

/**
 * The blocks as fill groups, in paint order: one { fill, d } per colour. Blocks never overlap,
 * so the only order that matters is a plate under its own shape; groups are sorted to keep
 * it. If that order has a cycle (rare), plates go first and shapes second, each merged by fill.
 */
function inkGroups(D, tones, only = null, cut = null, seam = null) {
  const order = D.blocks.map((b, i) => i).filter(i => i !== D.fbI).concat(D.fbI).filter(i => !only || only.has(i));
  const pieces = [], band = seam ? seam.band : 0;
  // cut (art, 1.6): a cutout (a shape in the ground colour on its plate) is not drawn as a second
  // ground-coloured piece over the plate; the plate is drawn with the shape as an even-odd hole and
  // the ground shows through it, so ground and cutout are one piece and no plate hairline shows.
  const isCut = t => cut && t.plate && css(t.tone) === cut && css(t.plate) !== cut;
  for (const i of order) {
    const b = D.blocks[i], t = tones[i];
    if (isCut(t)) { pieces.push({ fill: css(t.plate), d: plateD(b, D.n) + blockD(b, D.n), layer: 0, hole: true }); continue; }
    // 1.8.2 (browser seams): a cutout is its plate less its shape, the ground under it showing through (no plate under
    // the shape, no second ground-coloured piece on it); any other plate stops `band` short of every cell side its
    // shape runs along
    if (band && seam.frameCuts && seam.frameCuts.has(i)) { pieces.push({ fill: css(t.plate), d: plateD(b, D.n), layer: 0 }); continue; } // its hole is in pad's frame
    if (band && seam.holes && b.cut) { pieces.push({ fill: css(t.plate), d: holedD(b, D.n), layer: 0 }); continue; }
    if (t.plate) pieces.push({ fill: css(t.plate), d: band ? plateSeamD(b, D.n, band) : plateD(b, D.n), layer: 0 });
    pieces.push({ fill: css(t.tone), d: blockD(b, D.n), layer: 1, onPlate: !!t.plate });
  }
  const join = (ps, fill) => { const q = ps.filter(p => p.fill === fill); return { fill, d: q.map(p => p.d).join(''), ...(q.some(p => p.hole) ? { evenodd: true } : {}), ...(q.some(p => p.onPlate) ? { onPlate: true } : {}) }; };
  const keys = [...new Set(pieces.map(p => p.fill))];
  const after = new Map(keys.map(k => [k, new Set()]));
  for (const i of order) {
    const t = tones[i];
    if (t.plate && !isCut(t) && css(t.plate) !== css(t.tone)) after.get(css(t.plate)).add(css(t.tone));
  }
  const indeg = new Map(keys.map(k => [k, 0]));
  for (const S of after.values()) for (const k of S) indeg.set(k, indeg.get(k) + 1);
  const left = [...keys], out = [];
  while (left.length) {
    const j = left.findIndex(k => indeg.get(k) === 0);
    if (j < 0) break;
    const [k] = left.splice(j, 1);
    out.push(k);
    for (const m of after.get(k)) indeg.set(m, indeg.get(m) - 1);
  }
  if (!left.length) {
    if (band) pieces.push(...abutStrips(D, tones, order, seam.over || [], out, band, null, seam.holes));
    if (band && seam.edge) pieces.push(...edgeStrips(D, tones, order, band, seam.edge, !!seam.holes));
    return out.map(k => join(pieces, k));
  }
  const groups = [];
  for (const L of [0, 1]) {
    const ps = pieces.filter(p => p.layer === L);
    for (const k of new Set(ps.map(p => p.fill))) groups.push(join(ps, k));
  }
  return groups;
}
const pathsSVG = groups => groups.map(p => `<path d="${p.d}" fill="${p.fill}"${p.evenodd ? ' fill-rule="evenodd"' : ''}/>`).join('');

/* ------------------------------------------------------------------ 1.8.2: no conflation seams in browsers */
//
// Skia (Chromium) and CoreGraphics (WebKit) anti-alias every shape on its own. Where two shapes put an edge on the same
// line, each covers about half of the pixels along it, and about a quarter of whatever is under both shows through: a
// hairline (Sheer Churro idle 512, x = 341: the cutout's plate showing between the ground and the ground-coloured
// shape on it). bb-raster 1.1.0 fixed it for the export by resolving shared edges once; a browser can't, so the browser
// path never draws two edges on one line over a third colour:
// - a plate stops SEAM_BAND_PX short of each cell side its shape runs along, so there the shape's edge is the only one
//   (the band is under the opaque shape, so nothing changes where the shape sits); elsewhere the plate stays under the
//   shape's edge, as before;
// - where two blocks that move together abut and both run the full length of the shared side, the colour painted
//   first is carried SEAM_BAND_PX under the other (overdraw), so the later edge lands on it, not on the ground;
// - same-colour pieces were already one path (1.3), and pad draws its margin as a frame over the tile (see frame()).
// Silhouettes, eyes and the genome are unchanged: every added piece is under an opaque shape of its own block.

/** How far (device px at the drawn size) a plate stops short of its shape's flat edges, and an abutting colour runs under its neighbour. */
export const SEAM_BAND_PX = 2;
/** The band in the 0..100 drawing for a tile drawn `size` px wide. */
export const seamBand = size => (SEAM_BAND_PX * 100) / Math.max(1, size);
/**
 * Where each primitive's ink runs along its cell's sides: [side (0 L, 1 T, 2 R, 3 B), from, to] in the unrotated
 * 0..100 cell (along y for L and R, along x for T and B). An arch is flat only below its arc's spring line.
 */
const FLAT = {
  square: [[0, 0, 100], [1, 0, 100], [2, 0, 100], [3, 0, 100]], quarter: [[0, 0, 100], [3, 0, 100]], half: [[3, 0, 100]],
  arch: [[0, 50, 100], [2, 50, 100], [3, 0, 100]], triangle: [[0, 0, 100], [3, 0, 100]], disc: [], dot: [], leaf: [],
};
const turns = k => ((k % 4) + 4) % 4;
/** A cell's box in the 0..100 drawing: [x0, y0, x1, y1] (index = the side it bounds: 0 L, 1 T, 2 R, 3 B). */
const cellBox = (b, n) => { const k = 100 / n; return [b.c * k, b.r * k, (b.c + b.w) * k, (b.r + b.h) * k]; };
/** A point of the cell's 0..100 space (unrotated primitive coordinates) in the drawing. */
function cellPt(b, n, x, y) {
  for (let i = 0; i < turns(b.rot); i++) [x, y] = [100 - y, x];
  const [x0, y0, x1] = cellBox(b, n), s = (x1 - x0) / 100;
  return [x0 + x * s, y0 + y * s];
}
/** The flat runs in the drawing, after the block's turn: [{ s, a0, a1 }]. A quarter turn takes L to T (reversed), T to R. */
function flatRuns(b, n) {
  const [x0, y0, x1] = cellBox(b, n), k = (x1 - x0) / 100;
  return FLAT[b.prim].map(([s, u0, u1]) => {
    for (let i = 0; i < turns(b.rot); i++) { if (s % 2 === 0) [u0, u1] = [100 - u1, 100 - u0]; s = (s + 1) % 4; }
    const o = s % 2 ? x0 : y0;
    return { s, a0: o + u0 * k, a1: o + u1 * k };
  });
}
/**
 * The colour a block shows along its side s over [a0, a1], end to end: its shape's, its plate's, or null (nothing; or,
 * for a cutout drawn as a hole, the ground). plateOnly: its shape turns or shrinks, only the plate counts.
 */
function sideColour(b, t, n, s, a0, a1, plateOnly, holes) {
  if (!plateOnly && flatRuns(b, n).some(r => r.s === s && r.a0 <= a0 + 1e-6 && r.a1 >= a1 - 1e-6)) return holes && b.cut ? null : css(t.tone);
  return t.plate ? css(t.plate) : null;
}
/** [a0, a1] cut where block b's flat runs along side s start or end. */
const cutAt = (a0, a1, b, n, s) => {
  const xs = [a0, ...flatRuns(b, n).filter(r => r.s === s).flatMap(r => [r.a0, r.a1]).filter(x => x > a0 + 1e-6 && x < a1 - 1e-6).sort((p, q) => p - q), a1];
  return xs.slice(1).map((x, i) => [xs[i], x]);
};
const polyD = pts => 'M' + pts.map(([x, y]) => `${r2(x)} ${r2(y)}`).join('L') + 'Z';
/** The band along side s of box from a0 to a1, w deep (inward; outward if w < 0), clockwise. */
function bandRect(box, s, a0, a1, w) {
  const e = box[s], v = s < 2 ? e + w : e - w, p = Math.min(e, v), q = Math.max(e, v);
  return s % 2 ? [[a0, p], [a1, p], [a1, q], [a0, q]] : [[p, a0], [q, a0], [q, a1], [p, a1]];
}

/**
 * A plate that stops `band` short of the sides its shape runs along (so the shape's edge there is drawn once). A
 * triangle leaves the plate a sliver at each tip on those sides, given back here; every other shape's sliver is a
 * cusp under 0.1% of a pixel. An arch is flat on its sides only below y 50: the plate steps in there. Clockwise.
 */
function plateSeamD(b, n, band) {
  const [x0, , x1] = cellBox(b, n), d = Math.min(25, (band * 100) / (x1 - x0)), F = new Set(FLAT[b.prim].map(r => r[0]));
  const P = (x, y) => cellPt(b, n, x, y);
  if (b.prim === 'arch') return polyD([P(0, 0), P(100, 0), P(100, 50), P(100 - d, 50), P(100 - d, 100 - d), P(d, 100 - d), P(d, 50), P(0, 50)]);
  const X0 = F.has(0) ? d : 0, Y0 = F.has(1) ? d : 0, X1 = 100 - (F.has(2) ? d : 0), Y1 = 100 - (F.has(3) ? d : 0);
  let out = polyD([P(X0, Y0), P(X1, Y0), P(X1, Y1), P(X0, Y1)]);
  if (b.prim === 'triangle') out += polyD([P(0, 0), P(d, 0), P(d, d)]) + polyD([P(100 - d, 100 - d), P(100, 100 - d), P(100, 100)]);
  return out;
}

/** Sutherland-Hodgman: a polygon clipped to a convex clockwise polygon (screen coordinates). */
function clipConvex(poly, clip) {
  let out = poly;
  for (let i = 0; i < clip.length && out.length; i++) {
    const [ax, ay] = clip[i], [bx, by] = clip[(i + 1) % clip.length], side = ([x, y]) => (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    const inp = out; out = [];
    for (let j = 0; j < inp.length; j++) {
      const P = inp[j], Q = inp[(j + 1) % inp.length], sp = side(P), sq = side(Q);
      if (sp >= 0) out.push(P);
      if ((sp >= 0) !== (sq >= 0)) { const u = sp / (sp - sq); out.push([P[0] + (Q[0] - P[0]) * u, P[1] + (Q[1] - P[1]) * u]); }
    }
  }
  return out.filter((P, j) => { const Q = out[(j + 1) % out.length]; return Math.abs(P[0] - Q[0]) > 1e-9 || Math.abs(P[1] - Q[1]) > 1e-9; });
}

/**
 * pad: a block whose flat side (or plate) lies on the tile's edge runs `band` past it, under pad's frame, so the
 * frame's edge is the only one on that line (two edges on one line round off by 2 levels even in one colour). Only
 * while the block sits still or has moved outward across that side (`off`: the group's translation), so the run never
 * lands inside the tile.
 */
function edgeStrips(D, tones, order, band, off, holes) {
  const out = [];
  for (const i of order) {
    const b = D.blocks[i], box = cellBox(b, D.n);
    for (let s = 0; s < 4; s++) {
      const d = off[s % 2];
      if (!(s < 2 ? box[s] < 1e-6 && d <= 1e-6 : box[s] > 100 - 1e-6 && d >= -1e-6)) continue;
      for (const [a0, a1] of cutAt(box[s % 2 ? 0 : 1], box[s % 2 ? 2 : 3], b, D.n, s)) {
        const c = sideColour(b, tones[i], D.n, s, a0, a1, false, holes);
        if (c) out.push({ fill: c, d: polyD(bandRect(box, s, a0, a1, -band)), layer: 0 });
      }
    }
  }
  return out;
}

/**
 * Overdraw where blocks abut: for each pair of blocks (in `order`, i.e. drawn together, plus `over`: [block, [dx, dy]],
 * blocks drawn later on top, where they sit now relative to this group) whose cells share a side that both cover end to
 * end (a flat side of the shape, or a plate), the colour painted first (`paint`: fills in paint order) runs `band` into
 * the other cell, under it. Two pieces of one colour need nothing when they are one path, but do when one is drawn later
 * on its own (a face, or a block sliding past in the puzzle). Pieces { fill, d } for the lower colour.
 */
function abutStrips(D, tones, order, over, paint, band, plateOnly = null, holes = false) {
  const n = D.n, out = [], all = [...order.map(i => [i, false, 0, 0]), ...over.filter(([j]) => !order.includes(j)).map(([j, [x, y]]) => [j, true, x, y])];
  const colourAt = (i, s, a0, a1) => sideColour(D.blocks[i], tones[i], n, s, a0, a1, !!(plateOnly && plateOnly.has(i)), holes);
  const box = ([i, , x, y]) => cellBox(D.blocks[i], n).map((v, k) => v + (k % 2 ? y : x));
  for (let p = 0; p < all.length; p++) for (let q = p + 1; q < all.length; q++) {
    const [i, iTop] = all[p], [j, jTop, jx, jy] = all[q], A = box(all[p]), B = box(all[q]);
    if (iTop && jTop) continue;
    // the side s of i that touches j (j's is s + 2), or, for a piece drawn later, that it overlaps or nears by under half
    // the band (a piece sliding into place: the gap is bridged too), and the stretch they share
    const s = [2, 0, 3, 1].find(k => { const o = k < 2 ? B[k + 2] - A[k] : A[k] - B[k - 2]; return jTop ? Math.abs(o) < band / 2 : Math.abs(o) < 1e-6; });
    if (s == null) continue;
    const a0 = Math.max(A[s % 2 ? 0 : 1], B[s % 2 ? 0 : 1]), a1 = Math.min(A[s % 2 ? 2 : 3], B[s % 2 ? 2 : 3]);
    if (a1 - a0 < 1e-6) continue;
    const oa = s % 2 ? jx : jy; // j's runs are in its own cell's frame: shift them by where it sits along the side
    for (const [c0, c1] of cutAt(a0, a1, D.blocks[i], n, s)) for (let [b0, b1] of cutAt(c0 - oa, c1 - oa, D.blocks[j], n, (s + 2) % 4)) {
      const cj = colourAt(j, (s + 2) % 4, b0, b1); b0 += oa; b1 += oa;
      const ci = colourAt(i, s, b0, b1);
      if (!ci || !cj || (ci === cj && !jTop)) continue;
      // the lower colour runs under the upper (a block drawn later, on top, is always the upper), cut to what the upper covers
      const up = jTop || (!iTop && paint.indexOf(ci) < paint.indexOf(cj)), [lo, hi, sh] = up ? [ci, j, (s + 2) % 4] : [cj, i, s], H = D.blocks[hi];
      const [ox, oy] = up ? [jx, jy] : [0, 0], U = up ? B : A, L = up ? A : B;
      let poly = bandRect(U, sh, b0, b1, Math.min(band, (H.w * 25) / n));
      if (!tones[hi].plate && H.prim === 'triangle') poly = clipConvex(poly, [[0, 0], [100, 100], [0, 100]].map(([x, y]) => cellPt(H, n, x, y)).map(([x, y]) => [x + ox, y + oy]));
      if (poly.length >= 3) out.push({ fill: lo, d: polyD(poly), layer: 0 });
      const e = L[(sh + 2) % 4], f = U[sh]; // a gap between them: bridged by the lower colour
      if ((sh < 2 ? f - e : e - f) > 1e-6) out.push({ fill: lo, d: polyD(bandRect(U, sh, b0, b1, -Math.abs(e - f))), layer: 0 });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ SVG pieces */

function eyesSVG(g, size, cls = '', fill = css(g.derived.face.color)) {
  const { eyes } = eyeBoxes(g, size);
  const one = ({ cx, cy, w, h }, side) => (Math.abs(w - h) < 1e-9
    ? `<circle data-eye="${side}" cx="${r2(cx * 100)}" cy="${r2(cy * 100)}" r="${r2((w / 2) * 100)}"/>`
    : `<rect data-eye="${side}" x="${r2((cx - w / 2) * 100)}" y="${r2((cy - h / 2) * 100)}" width="${r2(w * 100)}" height="${r2(h * 100)}" rx="${r2((w / 2) * 100)}"/>`);
  return `<g fill="${fill}"${cls ? ` class="${cls}"` : ''}>${one(eyes[0], 'l')}${one(eyes[1], 'r')}</g>`;
}

/**
 * 1.7.2 print blink: the CSS can't morph a shape everywhere, so the blink is a short flipbook of
 * stadium frames (eyeShape at these openness values, 30ms each over the 180ms blink: close 60 ease-in,
 * hold 30, open 90 ease-out), swapped by opacity steps. Reduced motion: the frames stay hidden.
 */
const PRINT_BLINK = [0.88, 0.3, 0, 0.42, 0.8, 0.96];
function blinkFramesSVG(g, size) {
  const { eyes, e } = eyeBoxes(g, size), T = lineStroke(e, size) / 100, fill = css(g.derived.face.color);
  return PRINT_BLINK.map((y, f) => {
    const one = (b, side) => { const { w, h } = eyeShape(b.w, b.h, y, T), r = Math.min(w, h) / 2;
      return Math.abs(w - h) < 1e-9 ? `<circle data-eye="${side}" cx="${r2(b.cx * 100)}" cy="${r2(b.cy * 100)}" r="${r2(r * 100)}"/>`
        : `<rect data-eye="${side}" x="${r2((b.cx - w / 2) * 100)}" y="${r2((b.cy - h / 2) * 100)}" width="${r2(w * 100)}" height="${r2(h * 100)}" rx="${r2(r * 100)}"/>`; };
    return `<g fill="${fill}" class="bb-bf bb-bf${f}">${one(eyes[0], 'l')}${one(eyes[1], 'r')}</g>`;
  }).join('');
}
function blinkCSS(phase) {
  const P = 5.6, at = 0.92, step = 0.03 / P, pc = v => +(v * 100).toFixed(3); // a 30ms frame, as a share of the 5.6s loop
  const end = at + step * PRINT_BLINK.length, run = n => `animation:${n} ${P}s ${phase}s infinite step-end`;
  let css = `.bb-blink{${run('bbBlink')}}@keyframes bbBlink{0%{opacity:1}${pc(at)}%{opacity:0}${pc(end)}%{opacity:1}}.bb-bf{opacity:0}`;
  PRINT_BLINK.forEach((y, f) => { css += `.bb-bf${f}{${run(`bbBf${f}`)}}@keyframes bbBf${f}{0%{opacity:0}${pc(at + step * f)}%{opacity:1}${pc(at + step * (f + 1))}%{opacity:0}}`; });
  return css + `@media (prefers-reduced-motion:reduce){.bb-blink,.bb-bf{animation:none}}`;
}

function ariaLabel(g) {
  const f = g.features;
  return `Block Buddy: ${traitLine(g)}, ${LAYOUT_NAMES[f.layout].toLowerCase()}, ${g.derived.face.prim} face`;
}

// Ids are unique per buddy, teammate and size, so many tiles can share one page.
const uid = (g, tag) => `bb${g.hash.slice(2, 12)}${g.variant ? fnv1a(g.variant.id).toString(36) : ''}${tag}`;

/* ------------------------------------------------------------------ render */

/** The 1.3 still: idle, no motion. render() returns exactly this whenever the pose is neutral. */
function renderStill(g, opt = {}) {
  const { scheme = 'light', backdrop = false } = opt, size = sizeOr(opt.size, 36);
  const D = g.derived, P = D.palette;
  const id = uid(g, `a${size}`);
  const bd = backdrop ? `<rect width="100" height="100" fill="${scheme === 'dark' ? PAGE.dark : PAGE.light}"/>` : '';
  const R = TILE_RADIUS * 100;
  let body = size < MINI_SIZE ? `<rect width="100" height="100" fill="${css(P.ground)}"/>` : groundSVG(D, css(P.ground));
  if (size < MINI_SIZE) {
    // Mini rig: the ground, the face shape inset to 76%, the eyes.
    const fb = D.blocks[D.fbI], o = ((1 - MINI_INSET) / 2) * 100;
    const faceFill = (g.variant && g.variant.mini) || fb.tone;
    body += `<path d="${segsD(PRIM_SEGS[fb.prim], o, o, MINI_INSET, fb.rot)}" fill="${css(faceFill)}"/>`;
  } else body += pathsSVG(inkGroups(D, D.blocks, null, null, { band: seamBand(size), holes: true }));
  body += eyesSVG(g, size);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${size}" height="${size}" role="img" aria-label="${ariaLabel(g)}">`
    + `<defs><clipPath id="${id}c"><rect width="100" height="100" rx="${R}"/></clipPath></defs>`
    + bd + `<g clip-path="url(#${id}c)">${body}</g></svg>`;
}

/* ------------------------------------------------------------------ art */
//
// Art mode reads as a print. Every texture parameter (drum offsets, noise seeds, fibres)
// comes from the renderer's own streams ('art.*' labels): they are not features, never
// traits, and a renderer upgrade may change them. In every print the eyes are flat ink,
// drawn last, with no filter, texture or bevel.

/**
 * The tones art mode prints. The genome's art tones swap the poster paper tone for the
 * real paper; that never applies to the face: print never changes the face block's colour.
 */
const artTones = D => D.art.tones.map((t, i) => (i === D.fbI ? { ...t, tone: D.blocks[i].tone } : t));

const FONT = `'Helvetica Neue', Helvetica, Arial, sans-serif`;
const BIG = 'x="-20" y="-20" width="140" height="140"';
const RED_TO_GRAY = '1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 0 0 0 0 1'; // noise: red into rgb, alpha 1

/**
 * The riso plan: which pieces each drum prints and what it knocks out. Exported for tests.
 * Pieces in design order; every piece knocks out the inks under it. A lighter piece knocks
 * out cleanly (drift leaves a paper sliver). A darker piece knocks out too, but the lighter
 * ink under it spreads under its edge by the trap (about 0.6% of the sheet), so drift shows
 * a thin multiply band on one side and a paper sliver on the other. Ink is never printed
 * over another ink inside a shape, so print never changes a block's colour.
 */
export function risoPlan(g, { fullBleed = true } = {}) {
  const D = g.derived, P = D.palette, T = artTones(D), n = D.n;
  const order = D.blocks.map((b, i) => i).filter(i => i !== D.fbI).concat(D.fbI);
  const pieces = [{ c: P.ground, d: fullBleed ? rectD(-6, -6, 112) : rectD(0, 0, 100), under: [], block: null }];
  for (const i of order) {
    const b = D.blocks[i], t = T[i];
    let pl = null;
    if (t.plate) { pieces.push({ c: t.plate, d: plateD(b, n), under: [0], block: i, prop: 'plate' }); pl = pieces.length - 1; }
    pieces.push({ c: t.tone, d: blockD(b, n), under: pl == null ? [0] : [0, pl], block: i, prop: 'tone', face: i === D.fbI });
  }
  for (const p of pieces) { p.ink = css(p.c); p.knock = []; }
  pieces.forEach((p, pi) => {
    for (const qi of p.under) {
      const q = pieces[qi];
      if (q.ink !== p.ink) q.knock.push({ piece: pi, trap: lum(p.c) < lum(q.c) }); // darker on top: trap
    }
  });
  // Same-ink shapes sit on one drum: they print as one piece and knock out as one hole, so
  // they can't misregister against each other. The only exception is a piece that sits on a
  // hole of its own drum (a cutout in the ground ink, on its plate). risoArt (1.6) leaves it out of
  // that hole, so it still prints as part of the drum's one piece: no same-ink seam.
  const holesOf = ink => new Set(pieces.filter(p => p.ink === ink).flatMap(p => p.knock.map(x => x.piece)));
  for (const p of pieces) { const H = holesOf(p.ink); p.own = p.under.some(q => H.has(q)); }
  const inks = [...new Map(pieces.map(p => [p.ink, p.c])).entries()].sort((a, b) => lum(b[1]) - lum(a[1]));
  return { pieces, inks: inks.map(([ink, c]) => ({ ink, c })) };
}

/**
 * Riso. One drum per ink, printed light to dark in multiply; each drum's whole layer shifts
 * by one vector (1-1.5% of the sheet) seeded by its ink, so one ink changing leaves every
 * other drum identical. Solids get stochastic grain; there are no tints, so no halftone.
 */
function risoArt(g, id, k, defs, fullBleed) {
  const D = g.derived, A = D.art;
  const { pieces, inks } = risoPlan(g, { fullBleed });
  // The trap: a hole under a darker ink shrinks by 0.6% of the sheet, eroded as one shape.
  defs.push(`<filter id="${id}trap" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" ${BIG}><feMorphology operator="erode" radius="${r3(0.6 / k)}"/></filter>`);
  const vec = {};
  let out = '';
  for (const { ink } of inks) {
    const R = stream(g.hash, `art.riso.${ink}`), j = fnv1a(ink).toString(36);
    const a = R() * Math.PI * 2, m = (1 + R() * 0.5) / k;
    const v = vec[ink] = [r3(Math.cos(a) * m), r3(Math.sin(a) * m)];
    let defsL = `<filter id="${id}gf${j}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">`
      + `<feTurbulence type="fractalNoise" baseFrequency="${r3(2.6 * k)}" numOctaves="2" seed="${Math.floor(R() * 997)}"/>`
      + `<feColorMatrix type="matrix" values="${RED_TO_GRAY}"/>`
      + `<feComponentTransfer>${['R', 'G', 'B'].map(c => `<feFunc${c} type="discrete" tableValues="0.25 0.86 0.97 1 1 1"/>`).join('')}</feComponentTransfer></filter>`
      + `<mask id="${id}gm${j}" maskUnits="userSpaceOnUse" ${BIG}><rect ${BIG} fill="#fff" filter="url(#${id}gf${j})"/></mask>`;
    // One fill path for the drum's pieces, under one mask: the holes, grouped by the ink on
    // top (that ink's shapes as ONE path), trapped holes eroded by the trap as a whole.
    const mine = pieces.filter(p => p.ink === ink), absorbed = new Set();
    let layer = '', q = 0;
    const draw = ps => {
      const knock = ps.flatMap(p => p.knock);
      const d = ps.map(p => p.d).join('');
      if (!knock.length) { layer += `<path d="${d}" fill="${ink}"/>`; return; }
      // A hole is the whole same-ink shape set of the ink on top (not only the shapes over
      // this drum), so a neighbour on the same drum keeps the erosion off their shared edge.
      // Shapes this drum prints on top of are left out, so they are never knocked out.
      const idx = new Set(ps.flatMap(p => p.under));
      const byInk = new Map();
      for (const x of knock) {
        const top = pieces[x.piece];
        if (byInk.has(top.ink)) continue;
        const ds = pieces.filter((p, pi) => p.ink === top.ink && p.block != null && !p.own && !idx.has(pi)).map(p => p.d);
        // 1.6: a cutout of this drum's ink, sitting on that hole, is left out of the hole (even-odd),
        // so it prints as part of this drum's main piece instead of as a second piece of the same ink.
        const cuts = mine.filter(p => p.own && p.under.some(qi => pieces[qi].ink === top.ink));
        cuts.forEach(p => absorbed.add(p));
        byInk.set(top.ink, { trap: x.trap, ds: [...(ds.includes(top.d) ? ds : [...ds, top.d]), ...cuts.map(p => p.d)], eo: cuts.length > 0 });
      }
      const holes = [...byInk.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))
        .map(([, h]) => `<path d="${h.ds.join('')}" fill="#000"${h.eo ? ' fill-rule="evenodd"' : ''}${h.trap ? ` filter="url(#${id}trap)"` : ''}/>`).join('');
      defsL += `<mask id="${id}ko${j}_${q}" maskUnits="userSpaceOnUse" ${BIG}><rect ${BIG} fill="#fff"/>${holes}</mask>`;
      layer += `<path d="${d}" fill="${ink}" mask="url(#${id}ko${j}_${q})"/>`;
      q++;
    };
    const main = mine.filter(p => !p.own);
    if (main.length) draw(main);
    for (const p of mine.filter(p => p.own && !absorbed.has(p))) draw([p]);
    out += `<g data-ink="${ink}" transform="translate(${v[0]} ${v[1]})" style="mix-blend-mode:multiply"><defs>${defsL}</defs><g mask="url(#${id}gm${j})">${layer}</g></g>`;
  }
  return { ink: out, eyeShift: vec[css(D.blocks[D.fbI].tone)] };
}

/**
 * Letterpress. Flat ink per colour (adjacent same-colour shapes are one piece of type), with:
 * - ink squeeze: a rim of the SAME ink, darker, about 0.3% of the sheet, inside every edge
 *   where the ink meets another colour (never along the tile's own edge, so no frame);
 * - density: the whole impression varies by at most about +-3% luminance, at very low frequency;
 * - deboss: a one-sided, low-contrast paper shadow just outside each shape (down and right).
 */
function pressArt(g, id, k, R, defs) {
  const D = g.derived, P = D.palette, A = D.art;
  const w = r3(0.3 / k), off = r3(0.22 / k);
  defs.push(`<filter id="${id}rim" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" x="0" y="0" width="100" height="100" color-interpolation-filters="sRGB">`
    + `<feFlood flood-color="#000" flood-opacity="1" result="tile"/>`
    + `<feComposite in="tile" in2="SourceAlpha" operator="out" result="other"/>`
    + `<feMorphology in="other" operator="dilate" radius="${w}" result="near"/>`
    + `<feComposite in="SourceGraphic" in2="near" operator="in" result="edge"/>`
    + `<feColorMatrix in="edge" type="matrix" values="0.84 0 0 0 0 0 0.84 0 0 0 0 0 0.84 0 0 0 0 0 1 0" result="rim"/>`
    + `<feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="rim"/></feMerge></filter>`
    + `<filter id="${id}db" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="${r3(0.12 / k)}"/></filter>`
    + `<filter id="${id}dn" filterUnits="userSpaceOnUse" x="0" y="0" width="100" height="100" color-interpolation-filters="sRGB">`
    + `<feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="1" seed="${Math.floor(R() * 997)}"/>`
    + `<feColorMatrix type="matrix" values="${RED_TO_GRAY}" result="n"/>`
    + `<feComposite in="SourceGraphic" in2="n" operator="arithmetic" k1="0.05" k2="0.975" k3="0" k4="0"/></filter>`);
  let ink = `<rect width="100" height="100" fill="${css(P.ground)}"/>`;
  for (const p of inkGroups(D, artTones(D), null, css(P.ground))) {
    const fr = p.evenodd ? ' fill-rule="evenodd"' : '';
    ink += `<path d="${p.d}" fill="#000" fill-opacity=".2"${fr} transform="translate(${off} ${off})" filter="url(#${id}db)"/>`
      + `<path d="${p.d}" fill="${p.fill}"${fr} filter="url(#${id}rim)"/>`;
  }
  return { ink: `<g filter="url(#${id}dn)">${ink}</g>` };
}

/** Paper fibres: short fine curves in random directions, at most 3% luminance. */
function paperFibres(R, light) {
  let d = '';
  for (let i = 0; i < 520; i++) {
    const x = R() * 100, y = R() * 100, a = R() * Math.PI * 2, L = 0.5 + R() * 1.7, bend = (R() - 0.5) * 0.6 * L;
    const dx = Math.cos(a) * L, dy = Math.sin(a) * L;
    d += `M${r2(x)} ${r2(y)}Q${r2(x + dx / 2 - Math.sin(a) * bend)} ${r2(y + dy / 2 + Math.cos(a) * bend)} ${r2(x + dx)} ${r2(y + dy)}`;
  }
  return `<path d="${d}" fill="none" stroke="${light ? '#fff' : '#000'}" stroke-opacity=".03" stroke-width=".07" stroke-linecap="round"/>`;
}

/**
 * caption.mark (1.6): a wordmark in place of the "block buddies" text, right-aligned at x 86 on the
 * wordmark's baseline and scaled to its cap height (0.714 of the 2.2 caption size). Either:
 * - an SVG string whose viewBox has the baseline at y = 0; its cap height is data-cap="..." if given,
 *   else the viewBox's height above the baseline. Fills may use currentColor (set to the caption ink).
 * - path data in caption units: 1 = the caption font size, baseline at y = 0 (so cap height ~0.714).
 * The mark is the caller's own artwork: stripping scripts and handlers is partial, so never pass untrusted SVG.
 */
const CAP = 0.714 * 2.2;
function markSVG(mark, y, ink) {
  const m = String(mark).trim();
  if (!m.startsWith('<')) {
    const k = 2.2, xs = (m.match(/-?\d*\.?\d+(?:e-?\d+)?/g) || []).map(Number).filter((v, i) => i % 2 === 0); // a rough width from x coordinates
    const w = xs.length ? Math.max(...xs) : 0;
    return `<path data-mark="" transform="translate(${r3(86 - w * k)} ${y}) scale(${k})" d="${xmlText(m).replace(/"/g, '&quot;')}" fill="${ink}"/>`;
  }
  const vb = (m.match(/viewBox="([^"]+)"/) || [])[1], [vx, vy, vw] = (vb || '0 -1 1 1').split(/[\s,]+/).map(Number);
  const cap = +((m.match(/data-cap="([\d.]+)"/) || [])[1] || -vy) || 1, k = CAP / cap;
  const inner = m.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/<script[\s\S]*?<\/script>/gi, '').replace(/\son\w+="[^"]*"/gi, '');
  return `<g data-mark="" transform="translate(${r3(86 - (vx + vw) * k)} ${y}) scale(${+k.toFixed(8)})" fill="${ink}" color="${ink}">${inner}</g>`;
}

const xmlText = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const xmlAttr = v => xmlText(v).replace(/"/g, '&quot;');

/**
 * 1.7.3 (audit P0-2): caption fitting. Advance widths per 1000 em from Helvetica-Bold's metrics (wider
 * than the medium we set, so the estimate errs safe, and close to Arial, the fallback).
 */
const ADV = (() => {
  const t = { ' ': 278, '.': 278, ',': 278, '·': 278, '-': 333, "'": 238, '’': 278, '&': 722, '…': 1000 };
  'abcdefghijklmnopqrstuvwxyz'.split('').forEach((c, i) => { t[c] = [556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500][i]; });
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((c, i) => { t[c] = [722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611][i]; });
  for (let d = 0; d < 10; d++) t[d] = 556;
  return t;
})();
/** Estimated width of `str` at font size fs with letter-spacing ls (user units). */
export const textWidth = (str, fs, ls = 0) => [...String(str)].reduce((w, c) => w + ((ADV[c] ?? 667) / 1000) * fs * 1.07 + ls, 0); // +7%: Helvetica Neue / Arial run a little wider than the AFM (measured, caption-fit.txt)
/** Shrink to fit `avail` (down to `floor`), then cut with an ellipsis. */
export function fitText(str, fs, floor, avail, ls = 0) {
  const w = textWidth(str, fs, ls);
  if (w <= avail) return { text: str, fs };
  const f = Math.max(floor, (fs * avail) / w);
  if (textWidth(str, f, ls) <= avail) return { text: str, fs: +f.toFixed(3) };
  let cut = [...str];
  while (cut.length && textWidth(cut.join('').trimEnd() + '…', floor, ls) > avail) cut.pop();
  return { text: cut.join('').trimEnd() + '…', fs: floor, cut: true };
}
/** Where the caption's wordmark starts (its left edge), so the title can end 3 units before it. */
function markLeft(mark) {
  if (!mark) return 86 - textWidth('block buddies', 2.2, -0.02);
  const m = String(mark).trim(), vb = (m.match(/viewBox="([^"]+)"/) || [])[1];
  if (!vb) return 86 - 20;
  const [, vy, vw] = vb.split(/[\s,]+/).map(Number), cap = +((m.match(/data-cap="([\d.]+)"/) || [])[1] || -vy) || 1;
  return 86 - vw * (CAP / cap);
}
export const CAPTION_FIT = { title: 3.4, floor: 2.6, gap: 3, left: 14, right: 86 };

function renderArt(g, opt) {
  const { token = null, animate = false, caption = null } = opt, size = sizeOr(opt.size, 600), scheme = opt.scheme === 'dark' ? 'dark' : 'light';
  const D = g.derived, A = D.art, f = g.features;
  const id = uid(g, `x${scheme[0]}`);
  const poster = A.mount === 'poster-margin';
  const sheet = scheme === 'dark' ? SHEET_DARK : A.paper;
  const sheetInk = scheme === 'dark' ? A.paper : { h: 30, s: 8, l: 12 };
  // Poster margin: a wide border, the buddy set high, the caption small.
  const ox = poster ? 14 : 0, oy = poster ? 10 : 0, sz = poster ? 72 : 100, k = sz / 100;
  const cls = animate ? 'bb-blink' : '';
  const R = stream(g.hash, `art.${A.print}`);
  const defs = [];
  // 1.7: the tile and the eyes carry data-bb="tile": the ABX live view hides them while the toy
  // is up, so the print never shows behind a squashed or stretched toy (the ghost double).
  const place = (inner, mark) => `<g${mark ? ' data-bb="tile"' : ''} transform="translate(${ox} ${oy}) scale(${k})">${inner}</g>`;
  // A buddy is always a rounded square at 19% of its own side. The sheet stays square; the paper
  // shows in the tile's corners. All ink (drift, trap, grain, rim, deboss) is clipped to the round.
  const clip = `<clipPath id="${id}t"><rect width="100" height="100" rx="${TILE_RADIUS * 100}"/></clipPath>`;
  const fib = paperFibres(stream(g.hash, 'art.paper'), false);

  let sheetSVG = '', tile, over = '', eyes, mount = '';
  sheetSVG = `<rect width="100" height="100" fill="${css(poster ? sheet : A.paper)}"/>`;
  if (A.print === 'clean') {
    // Clean: perfectly flat ink; the fibres cover the sheet (they show on the margin and in the corners).
    sheetSVG += scheme === 'dark' && poster ? paperFibres(stream(g.hash, 'art.paper'), true) : fib;
    // One piece per colour: the ground covers the whole tile (no paper under it to fringe the
    // rounded edge), and a cutout is a hole in its plate, so no same-fill seam can show (1.6).
    tile = place(clip + `<g clip-path="url(#${id}t)">`
      + `${groundSVG(D, css(D.palette.ground))}${pathsSVG(inkGroups(D, artTones(D), null, css(D.palette.ground)))}</g>`, true);
    eyes = place(eyesSVG(g, 1000, cls) + (animate ? blinkFramesSVG(g, 1000) : ''), true);
  } else {
    const riso = A.print === 'riso';
    const body = riso ? risoArt(g, id, k, defs, !poster) : pressArt(g, id, k, R, defs);
    // Newsprint drinks the ink: the impression shifts warm and grey.
    const news = f.paper === 'newsprint' ? `<rect width="100" height="100" fill="hsl(44 34% 80%)" opacity=".18" style="mix-blend-mode:multiply"/>` : '';
    tile = place(clip + `<g clip-path="url(#${id}t)" style="isolation:isolate"><rect width="100" height="100" fill="${css(A.paper)}"/>${body.ink}${news}</g>`, true);
    // Fibres over the whole sheet: they show on the margin and on pale ink, not on dark.
    // On a dark poster sheet the margin gets light fibres and the dark ones stay on the tile.
    if (scheme === 'dark' && poster) {
      sheetSVG += paperFibres(stream(g.hash, 'art.paper'), true);
      over = `<g clip-path="url(#${id}t)" transform="translate(${ox} ${oy}) scale(${k})">${fib}</g>`;
    } else over = fib;
    const sh = body.eyeShift;
    const ey = eyesSVG(g, 1000, cls) + (animate ? blinkFramesSVG(g, 1000) : '');
    eyes = place(sh ? `<g transform="translate(${sh[0]} ${sh[1]})">${ey}</g>` : ey, true);
  }
  if (poster) {
    // Full-bleed prints carry no text. On the poster margin the default caption is one line
    // ("No. 0003 · Duo · Cobalt"); caption: { title, subline } (1.6) sets the title larger on
    // line 1 and the subline (default: that same line) smaller under it. The wordmark stays right.
    const num = token != null ? `No. ${String(token).padStart(4, '0')} · ` : '';
    const tc = css(sheetInk), line = num + traitLine(g);
    const rawTitle = caption && caption.title != null ? String(caption.title).trim() : '';
    const word = y => (caption && caption.mark ? markSVG(caption.mark, y, tc) : `<text x="86" y="${y}" font-size="2.2" fill="${tc}" font-family="${FONT}" font-weight="500" text-anchor="end" letter-spacing="-.02">block buddies</text>`);
    if (rawTitle) {
      // the title shrinks to end CAPTION_FIT.gap before the wordmark (down to 2.6), then takes an ellipsis
      const C = CAPTION_FIT, T = fitText(rawTitle, C.title, C.floor, markLeft(caption.mark) - C.gap - C.left, -0.01);
      const S = fitText(caption.subline != null ? String(caption.subline) : line, 2.2, 1.8, C.right - C.left, 0.04);
      const title = xmlText(T.text), sub = xmlText(S.text);
      mount += `<text x="14" y="91.2" font-size="${T.fs}" fill="${tc}" font-family="${FONT}" font-weight="500" letter-spacing="-.01" data-caption="title"${T.cut ? ` data-full="${xmlText(rawTitle).replace(/"/g, '&quot;')}"` : ''}>${title}</text>`
        + (sub ? `<text x="14" y="94.8" font-size="${S.fs}" fill="${tc}" font-family="${FONT}" letter-spacing=".04" data-caption="subline">${sub}</text>` : '')
        + word(91.2);
    } else {
      const sub = xmlText(caption && caption.subline != null ? caption.subline : line);
      mount += `<text x="14" y="92.6" font-size="2.2" fill="${tc}" font-family="${FONT}" letter-spacing=".04">${sub}</text>` + word(92.6);
    }
  }
  const style = animate
    ? `<style>${blinkCSS((-f.motion.blinkPhase * 5.6).toFixed(2))}</style>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${size}" height="${size}" role="img" aria-label="${ariaLabel(g)}">`
    + style + `<defs>${defs.join('')}</defs>`
    + sheetSVG + tile + over + eyes + mount + '</svg>';
}

/* ================================================================== 1.4: states, moods, behaviour */
//
// render(g, { state, mood, event, t, size, scheme, motion, list, hover, focus, entrance, from, glyph, art })
// frame(g, opts) -> { size, items, pose, meta }   a pure display list
// draw(ctx, g, opts)                             the same frame on a 2D canvas
//
// Pure: no globals, no Math.random, no clock. `t` is milliseconds since the expression
// (state, mood or event) was set, passed in by the caller. Every length is a share of the
// tile (0..100 in the drawing), so any size works. Art mode is a print: it ignores state.
// A neutral pose (idle, nothing moving) returns exactly the 1.3 still.

export const STATES = ['idle', 'thinking', 'working', 'speaking', 'needs-you', 'error', 'offline'];
export const MOODS = ['glad', 'curious', 'sheepish'];
export const EVENTS = ['celebrate'];
/** Highest first. A runtime state always wins; a mood (or celebrate) shows only over idle. */
export const PRECEDENCE = ['offline', 'error', 'needs-you', 'speaking', 'working', 'thinking', 'mood', 'idle'];
export const MOTION_MODES = ['full', 'active-only', 'still'];
const LOOP_STATES = new Set(['thinking', 'working', 'speaking']);
/** 1.8: how long an error <-> needs-you banner crossfades (ms), centred on the change's midpoint. */
export const SLOT_XFADE_MS = 34;

/** What shows, given everything that is set. `shown` is the state, the mood, 'celebrate' or 'idle'. */
export function resolveExpression({ state = 'idle', mood = null, event = null } = {}) {
  const s = STATES.includes(state) ? state : 'idle';
  const m = MOODS.includes(mood) ? mood : null, e = EVENTS.includes(event) ? event : null;
  if (s !== 'idle') return { state: s, mood: null, event: null, shown: s };
  if (e === 'celebrate') return { state: 'idle', mood: 'glad', event: e, shown: 'celebrate' }; // resolves to glad
  if (m) return { state: 'idle', mood: m, event: null, shown: m };
  return { state: 'idle', mood: null, event: null, shown: 'idle' };
}

/* ---------------------------------------------------------------- behaviour (renderer-side, not a trait) */

/** The frozen label of the renderer's behaviour stream. Not a feature: never in traits, never moves the fingerprint. */
export const BEHAVIOUR_LABEL = 'behaviour';
const TEMPERAMENT = {
  calm: { blink: [7000, 9000], glance: 0.12, wink: 0, hops: 2, hop: 0.05 },
  bright: { blink: [4000, 6000], glance: 0.25, wink: 0, hops: 3, hop: 0.08 },
  sly: { blink: [5000, 7000], glance: 0.3, wink: 0.3, hops: 3, hop: 0.06 },
};
export function behaviour(g) {
  const R = stream(g.hash, BEHAVIOUR_LABEL);
  const x = R() * 100, temperament = x < 50 ? 'calm' : x < 85 ? 'bright' : 'sly', T = TEMPERAMENT[temperament];
  const blinkPeriod = Math.round(T.blink[0] + R() * (T.blink[1] - T.blink[0]));
  return {
    temperament, blinkPeriod,
    blinkOffset: Math.round(1000 + R() * (blinkPeriod - 1600)), // never a blink at t = 0
    glance: T.glance, wink: T.wink, hops: T.hops, hop: T.hop,
    entrance: ['assemble', 'slide', 'unfold'][Math.floor(R() * 3)],
    entranceMs: Math.round(200 + R() * 100),
    jitter: 1 + (R() - 0.5) * 0.16, // +-8% loop desync
    side: R() < 0.5 ? -1 : 1,       // curious tilt side when the gaze is centred
    seed: Math.floor(R() * 4294967296) >>> 0,
  };
}
const mix = (a, b) => { let h = (a ^ Math.imul(b + 0x9e3779b9, 0x85ebca6b)) >>> 0; h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15; h = Math.imul(h, 0x846ca68b); h ^= h >>> 16; return (h >>> 0) / 4294967296; };

/* ---------------------------------------------------------------- easing */

function bezier(x1, y1, x2, y2) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx, cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const X = u => ((ax * u + bx) * u + cx) * u, Y = u => ((ay * u + by) * u + cy) * u, dX = u => (3 * ax * u + 2 * bx) * u + cx;
  return x => {
    if (x <= 0) return 0; if (x >= 1) return 1;
    let u = x;
    for (let i = 0; i < 8; i++) { const e = X(u) - x, d = dX(u); if (Math.abs(e) < 1e-6 || Math.abs(d) < 1e-6) break; u -= e / d; }
    return Y(Math.min(1, Math.max(0, u)));
  };
}
const EASE_OUT = bezier(0, 0, 0.2, 1);        // production --identity-ease-out
const EASE_SLIDE = bezier(0.25, 0.9, 0.3, 1);
const EASE_IN = bezier(0.55, 0, 0.75, 0.2);
const EASE_SWAY = bezier(0.45, 0, 0.55, 1);
const lerp = (a, b, u) => a + (b - a) * u;

/* ---------------------------------------------------------------- the rig (tile units, from the genome) */

const toward = (fx, fy, tx, ty, m) => { const dx = tx - fx, dy = ty - fy, d = Math.hypot(dx, dy) || 1; return [(dx / d) * m, (dy / d) * m]; };
const RING4 = [[0, 0], [0, 1], [1, 1], [1, 0]];

function ringSim(occ) {
  const pos = occ.slice(), cnt = occ.map(() => 0), frames = [pos.slice()];
  for (let s = 0; s < 48; s++) {
    const taken = new Set(pos);
    const cand = pos.map((_, i) => i).filter(i => !taken.has((pos[i] + 1) % 4)).sort((a, b) => cnt[a] - cnt[b] || a - b);
    if (!cand.length) break;
    const i = cand[0]; pos[i] = (pos[i] + 1) % 4; cnt[i]++;
    frames.push(pos.slice());
    if (pos.every((p, j) => p === occ[j])) break;
  }
  return frames;
}
function pathSim(occ, len) {
  const m = occ.length, same = (a, b) => a.every((v, i) => v === b[i]);
  const end = occ.map((_, i) => len - m + i), start = occ.map((_, i) => i);
  const targets = same(occ, end) ? [start, occ] : same(occ, start) ? [end, occ] : [end, start, occ];
  const pos = occ.slice(), frames = [pos.slice()];
  for (const tgt of targets) {
    for (let guard = 0; guard < 40 && !same(pos, tgt); guard++) {
      const cands = pos.map((_, i) => i).filter(i => pos[i] !== tgt[i])
        .sort((a, b) => (tgt[a] > pos[a] ? -pos[a] : pos[a]) - (tgt[b] > pos[b] ? -pos[b] : pos[b]));
      let moved = -1;
      for (const i of cands) { const nx = pos[i] + Math.sign(tgt[i] - pos[i]); if (!pos.includes(nx)) { pos[i] = nx; moved = i; break; } }
      if (moved < 0) break;
      frames.push(pos.slice());
    }
  }
  return frames;
}
/** Working: a sliding puzzle. Frames of block {r, c}; the last frame is the first. */
function workFrames(g) {
  const S = structure(g.features), B = S.blocks;
  if (S.n === 2) {
    if (B.length === 4) return [0, 1, 2, 3, 4].map(s => B.map(b => { const [r, c] = RING4[(b.ring + s) % 4]; return { r, c }; }));
    return ringSim(B.map(b => b.ring)).map(pos => pos.map(ri => ({ r: RING4[ri][0], c: RING4[ri][1] })));
  }
  const smalls = B.map((_, i) => i).filter(i => !B[i].big);
  return pathSim(smalls.map(i => B[i].path), S.path.length).map(pos => B.map((b, i) => (b.big ? { r: b.r, c: b.c } : { r: S.path[pos[smalls.indexOf(i)]][0], c: S.path[pos[smalls.indexOf(i)]][1] })));
}

function rigOf(g) {
  const D = g.derived, n = D.n, fb = D.blocks[D.fbI], px = D.partX;
  const shiftL = px > 0.5 ? 0.17 : px < 0.5 ? 0.13 : 0.15, shiftR = 0.3 - shiftL, gx = px + (shiftR - shiftL) / 2;
  const group = D.blocks.map(b => ((b.c + b.w) / n <= px + 1e-6 ? 'L' : 'R'));
  const fa = D.face.at, th = D.blocks[D.think] || fb;
  const faceAfter = fa[0] + (group[D.fbI] === 'L' ? -shiftL : shiftR);
  return {
    n, px, shiftL, shiftR, gx, group, fa,
    needGaze: toward(faceAfter, fa[1], gx, 0.5, 0.045),
    thinkGaze: toward(fa[0], fa[1], (th.c + th.w / 2) / n, (th.r + th.h / 2) / n, 0.045),
    slip: 0.045, jit: g.features.motion.jit,
    off: [0.5 - fa[0], 0.54 - fa[1]],
    toC: D.blocks.map(b => [(0.5 - (b.c + b.w / 2) / n) * 0.45, (0.5 - (b.r + b.h / 2) / n) * 0.45]),
    work: workFrames(g),
    gazeSide: g.features.gaze === 'left' ? -1 : g.features.gaze === 'right' ? 1 : 0,
  };
}

/* ---------------------------------------------------------------- poses */

function neutral(D) {
  return {
    tile: { dx: 0, dy: 0, rot: 0, sc: 1 },
    gL: [0, 0], gR: [0, 0], slot: 0, glyphSc: 0.6, mute: 0,
    blocks: D.blocks.map(() => ({ dx: 0, dy: 0, rot: 0, sc: 1, op: 1, shRot: 0, shSc: 1, shOp: 1, shSx: 1 })), // shSx (1.7.3): the thinking flip
    body: [0, 0], content: { dx: 0, dy: 0, rot: 0, sc: 1, op: 1 }, // the mini rig
    look: [0, 0], eyeSc: [1, 1], blinkY: [1, 1], eyes: 'open', mouthOp: 0,
    slotKind: 'ask', ghost: 0, partAdj: 0, // partAdj: moves the seam's 30% gap toward the non-face side // slotKind: 'ask' (needs-you) | 'alarm' (error); ghost: the mute sits over the face too
  };
}
function lerpPose(a, b, u) {
  if (u <= 0) return a; if (u >= 1) return b;
  const L = (x, y) => (typeof x === 'number' ? lerp(x, y, u) : Array.isArray(x) ? x.map((v, i) => L(v, y[i])) : typeof x === 'object' ? Object.fromEntries(Object.keys(x).map(k => [k, L(x[k], y[k])])) : (u < 0.5 ? x : y));
  return L(a, b);
}
const clone = p => JSON.parse(JSON.stringify(p));

/** The held pose of a runtime state. `looping` mirrors the reference rig: a loop starts from the plain pose. */
function statePose(g, R, state, mini, looping, size = mini ? 18 : 36, rest = false) {
  const D = g.derived, p = neutral(D), fi = D.fbI;
  if (mini) {
    if (state === 'thinking') { p.look = [0, -0.05]; if (!looping) p.blocks[fi].shSc = 0.8; }
    else if (state === 'working') { p.look = [0, 0.04]; if (!looping) p.content.dx = -0.2; }
    else if (state === 'speaking') { p.mouthOp = 1; if (!looping) p.content.sc = 1.07; }
    else if (state === 'needs-you' || state === 'error') {
      // Both use the left 37% slot. The body slides aside and the face shrinks to sit beside
      // the slot, inside the rounded tile (no flat cut on the right edge).
      p.body = [0.36, 0]; p.slot = 1; p.glyphSc = 1; Object.assign(p.content, { dx: -0.175, sc: 0.74 });
      if (state === 'needs-you') p.look = [-0.11, 0];
      else { p.slotKind = 'alarm'; Object.assign(p.content, { dx: -0.145, dy: -0.02, rot: -12 }); p.eyeSc = [1.3, 0.7]; }
    }
    else if (state === 'offline') { p.tile.sc = 0.94; p.mute = 0.8; p.eyes = 'closed'; } // a ghost: the face stays under the mute
    return p;
  }
  if (state === 'thinking') { p.look = R.thinkGaze.slice(); if (!looping && D.blocks[D.think]) p.blocks[D.think].shSc = 0.8; }
  else if (state === 'working') { p.look = [0, 0.03]; }
  else if (state === 'speaking') { p.mouthOp = 1; if (!looping && !rest) p.blocks[fi].sc = 1.05; }
  else if (state === 'needs-you' || state === 'error') {
    // needs-you parts the seam; error parts AND slips (+-4.5% along the seam), crooked, dazed.
    // The face side parts less when its eyes would leave the tile (the reference rig's rule);
    // the gap stays 30%, so the other side moves more.
    const err = state === 'error';
    const apply = adj => {
      const sL = R.shiftL - adj, sR = R.shiftR + adj, sl = err && !rest ? R.slip : 0; // 1.8 rest (export stills): no slip
      p.partAdj = adj; p.gL = [-sL, -sl]; p.gR = [sR, sl];
      p.blocks.forEach((b, i) => {
        const L = R.group[i] === 'L', j = R.jit[i];
        b.dx = L ? -sL : sR; b.dy = L ? -sl : sl; b.rot = 0;
        if (err && !rest) { b.dx += j.dx; b.dy += j.dy; b.rot = j.rot; } // rest: no shake, the ! banner stays
      });
    };
    p.slot = 1; p.glyphSc = 1;
    if (err) { p.slotKind = 'alarm'; p.eyeSc = [1.3, 0.7]; }
    apply(0);
    const need = slotGaze(g, R, p, size, false)[0]; // how far the eyes must move in x to clear the edge
    const faceL = R.group[fi] === 'L';
    if (faceL && need > 0) apply(Math.min(need, R.shiftL - 0.03));
    if (!faceL && need < 0) apply(-Math.min(-need, R.shiftR - 0.03));
    slotGaze(g, R, p, size, true);
    } else if (state === 'offline') {
    // A ghost, not a grey square: the composition stays, muted at 0.8 over everything
    // including the face, closed eyes on top, the tile at 0.94. 20 offline agents are still 20 agents.
    p.tile.sc = rest ? 1 : 0.94; p.mute = 0.8; p.ghost = 1; p.eyes = 'closed';
  }
  return p;
}

/**
 * The eyes in tile units (0..1) as drawn by the full rig: eye boxes, through the face block's
 * transform (part, slip, crooked turn), plus the look. Outline points per eye. Exported for tests.
 */
export function eyePoints(g, size, p) {
  const D = g.derived, n = D.n, fb = D.blocks[D.fbI], q = p.blocks[D.fbI];
  const cx = (fb.c + fb.w / 2) / n, cy = (fb.r + fb.h / 2) / n, a = (q.rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const { eyes, e: ee } = eyeBoxes(g, size), T = lineStroke(ee, size) / 100;
  return eyes.map((e, i) => {
    const sc = p.eyeSc[i], fo = p.fore || [1, 1], sh = eyeShape(e.w * sc * fo[0], e.h * sc * fo[1], p.blinkY[i], T), box = { cx: e.cx, cy: e.cy, w: sh.w, h: sh.h };
    return outline(box).map(([x, y]) => {
      const u = (x - cx) * q.sc, v = (y - cy) * q.sc;
      return [cx + u * c - v * s + q.dx + p.look[0], cy + u * s + v * c + q.dy + p.look[1]];
    });
  });
}
/** The nearest point inside the rounded tile shrunk by m (corner radius 19% - m). */
function intoTile([x, y], m) {
  const lo = m, hi = 1 - m, rr = Math.max(0, TILE_RADIUS - m);
  let X = Math.min(hi, Math.max(lo, x)), Y = Math.min(hi, Math.max(lo, y));
  const ccx = X < lo + rr ? lo + rr : X > hi - rr ? hi - rr : null, ccy = Y < lo + rr ? lo + rr : Y > hi - rr ? hi - rr : null;
  if (ccx != null && ccy != null) {
    const dx = X - ccx, dy = Y - ccy, d = Math.hypot(dx, dy);
    if (d > rr) { X = ccx + (dx / d) * rr; Y = ccy + (dy / d) * rr; }
  }
  return [X, Y];
}
/**
 * needs-you and error: the eyes look TOWARD the slot and its glyph (from where the face
 * actually sits after the part and slip), then the pair is clamped so each eye clears the
 * visible tile edge, rounded corner included, by at least half an eye width.
 */
function slotGaze(g, R, p, size, clamp = true) {
  const D = g.derived, q = p.blocks[D.fbI];
  const ex = D.face.at[0] + q.dx, ey = D.face.at[1] + q.dy, gx = R.px + (R.shiftR - R.shiftL) / 2 + p.partAdj;
  const gz = toward(ex, ey, gx, 0.5, 0.045);
  p.look = [gz[0] - D.face.gaze[0], gz[1] - D.face.gaze[1]];
  const look0 = p.look.slice();
  const m = eyeBoxes(g, size).eyes[0].w * Math.max(...p.eyeSc) / 2;
  for (let k = 0; k < 8; k++) {
    let lo = [0, 0], hi = [0, 0];
    // 1.7.2: clamp the open eye AND its closed capsule (a blink widens it), so a blink never nears the edge
    for (const pts of [...eyePoints(g, size, { ...p, blinkY: [1, 1] }), ...eyePoints(g, size, { ...p, blinkY: [0, 0] })]) for (const pt of pts) {
      const [X, Y] = intoTile(pt, m), d = [X - pt[0], Y - pt[1]];
      for (const j of [0, 1]) { hi[j] = Math.max(hi[j], d[j]); lo[j] = Math.min(lo[j], d[j]); }
    }
    const sx = hi[0] > 1e-9 ? hi[0] : lo[0], sy = hi[1] > 1e-9 ? hi[1] : lo[1];
    if (Math.abs(sx) < 1e-9 && Math.abs(sy) < 1e-9) break;
    p.look = [p.look[0] + sx, p.look[1] + sy];
  }
  const need = [p.look[0] - look0[0], p.look[1] - look0[1]];
  if (!clamp) p.look = look0;
  return need;
}

/** A mood's held pose: one eye change plus at most one held gesture. Never fills, seam, mouth or blocks. */
function moodPose(g, R, Bh, mood, mini, p, rest = false) {
  if (mood === 'glad') p.eyes = 'arc';
  else if (mood === 'curious') {
    const side = R.gazeSide || (R.fa[0] < 0.5 ? -1 : Bh.side);
    if (!rest) { p.tile.rot = 6 * side; p.tile.sc = 0.92; } // a 6deg tilt grows the box ~10%; 0.92 keeps the corners in the row (rest: curious eyes, no tilt)
    if (!mini) { p.eyeSc = [1.15, 1.15]; p.look = [0.02 * side, 0]; }
  } else if (mood === 'sheepish') {
    // Eyes look down AND away from centre, and get smaller (down alone reads as "reading").
    // No held shrink: it plays once on set. At 18px it is gaze only.
    const away = R.fa[0] < 0.5 ? -1 : 1;
    p.look = mini ? [0.035 * away, 0.06] : [0.03 * away, 0.065];
    if (!mini) p.eyeSc = [0.82, 0.82];
  }
  return p;
}

/** The working puzzle at fractional step s: block offsets in tile units. */
function workAt(R, D, s) {
  const F = R.work, N = F.length - 1;
  if (N < 1) return D.blocks.map(() => [0, 0]);
  const k = ((Math.floor(s) % N) + N) % N, u = s - Math.floor(s);
  return D.blocks.map((b, i) => [(lerp(F[k][i].c, F[k + 1][i].c, u) - b.c) / R.n, (lerp(F[k][i].r, F[k + 1][i].r, u) - b.r) / R.n]);
}

/**
 * The pose at time t. Every branch is a pure function of (genome, opts, t).
 * Loudness: lists (size <= 32 or opts.list) never loop; working there holds a displaced pose
 * and slides once per ~8s; needs-you re-nudges every 12s; the full loop runs at >= 48px or on
 * hover/focus. motion 'still' (reduced motion) keeps every pose and glyph and drops movement.
 */
export function pose(g, opts = {}) {
  const D = g.derived, size = sizeOr(opts.size, 36), mini = size < MINI_SIZE;
  const motion = MOTION_MODES.includes(opts.motion) ? opts.motion : 'full', still = motion === 'still';
  const list = !!opts.list || size <= 32, engaged = !!(opts.hover || opts.focus);
  const X = resolveExpression(opts), R = rigOf(g), Bh = behaviour(g);
  const t = Number.isFinite(+opts.t) ? Math.max(0, +opts.t) : 0;
  const looping = !still && LOOP_STATES.has(X.state) && (engaged || (!list && size >= 48));
  const rest = !!opts.rest; // 1.8: export stills: the mode's face and banner on the rest-pose body
  // 1.10: speaking talks (the sequencer) wherever it used to loop; still motion talks in snaps; a still never talks
  const talks = X.state === 'speaking' && !rest && (engaged || (!list && size >= 48));
  let speech = null, clk = null;
  const held = x => { const q = statePose(g, R, x.state, mini, looping && x === X, size, rest); return x.mood ? moodPose(g, R, Bh, x.mood, mini, q, rest) : q; };
  let p = held(X);
  // A change animates from the previous expression (opts.from), if given: 200ms, 260ms through offline.
  let settle = 0;
  if (!still && opts.from) {
    // `from` may carry its own elapsed time (from: { ...expr, t }): the change then starts from
    // where the previous expression actually was, so an interrupt retargets mid-flight.
    const F = resolveExpression(opts.from);
    settle = F.state === 'offline' || X.state === 'offline' ? 260 : 200;
    if (opts.settle > 0) settle = opts.settle; // toy (1.6): e.g. the 400ms reassemble after "you broke it"
    if (t < settle) {
      const start = opts.from.t != null
        ? pose(g, { ...opts, state: opts.from.state, mood: opts.from.mood, event: opts.from.event, t: opts.from.t, from: opts.from.from, speech: 'speech' in opts.from ? opts.from.speech : opts.speech, entrance: false, toy: null }).pose
        : held(F);
      const u = EASE_OUT(t / settle), to = p.eyes, from = start.eyes, toSlot = p.slot, toKind = p.slotKind, lin = t / settle;
      // 1.7.3: a shape turn leaves by the shortest way (whole turns dropped), and on the full rig by the
      // same card flip thinking uses (edge-on at the midpoint), never a long spin back.
      const flips = [];
      start.blocks.forEach((b, i) => {
        const tr = p.blocks[i].shRot; b.shRot = tr + ((((b.shRot - tr) % 360) + 540) % 360) - 180;
        if (!mini && Math.abs(b.shRot - tr) > 1e-9) flips.push([i, b.shRot, tr]);
      });
      p = lerpPose(start, p, u);
      delete p.slotUnder; delete p.slotX; // an interrupted crossfade's leftovers (set again below if still in one)
      for (const [i, a, b] of flips) { const q = p.blocks[i]; q.shRot = lin < 0.5 ? a : b; q.shSx *= Math.abs(Math.cos(Math.PI * lin)); }
      if (mini) start.blocks.forEach((b, i) => { const tr = held(X).blocks[i].shRot; if (Math.abs(b.shRot - tr) > 1e-9) p.blocks[i].shRot = b.shRot + (tr - b.shRot) * EASE_SWAY(lin); }); // the mini turns back, eased in-out
      // 1.7.3 (audit P0-1): the slot's glyph belongs to whichever side shows a slot. Leaving error for a
      // slotless pose keeps the "!" while the slot closes (never the default "?"), and the reverse.
      p.slotKind = toSlot === 0 ? start.slotKind : start.slot === 0 ? toKind : u < 0.5 ? start.slotKind : toKind;
      // 1.8: a slot that stays open but changes kind (error <-> needs-you) no longer swaps in one
      // frame: over SLOT_XFADE_MS around the midpoint the new banner fades in over the old one (two frames at 60fps)
      if (toSlot > 0 && start.slot > 0 && start.slotKind !== toKind) {
        const w = SLOT_XFADE_MS / settle, x = (lin - (0.5 - w / 2)) / w;
        p.slotKind = x >= 1 ? toKind : start.slotKind;
        if (x > 0 && x < 1) { p.slotKind = toKind; p.slotUnder = start.slotKind; p.slotX = x; }
      }
      // 1.7.2: open eyes and line eyes (glad arcs, offline U) change through the closed capsule, the
      // one eye geometry: the open eye closes to the stroke-thick line, the line mark takes over at
      // the midpoint with the same stroke and round caps (and back the other way).
      // Timed on the linear clock (close in the first half, ease-in; open in the second, ease-out), so
      // an interrupt stays continuous; blinkY keeps moving under a line mark, where it isn't drawn.
      if (from !== to && (from === 'open' || to === 'open')) {
        const lin = t / settle, y = lin < 0.5 ? 1 - (lin / 0.5) ** 2 : 1 - (1 - (lin - 0.5) / 0.5) ** 2;
        p.eyes = lin < 0.5 ? from : to;
        p.blinkY = p.blinkY.map(v => v * y);
      }
    }
  }
  const tt = t - settle, J = Bh.jitter, fi = D.fbI;
  if (!still && tt >= 0) {
    // runtime motion
    if (X.state === 'thinking' && looping) {
      const step = 1100 * J, s = Math.floor(tt / step) + EASE_SWAY(Math.min(1, (tt % step) / step / 0.6)); // 1.7.3: a gentler turn (60% of the step, in-out)
      if (mini) {
        const fb = D.blocks[fi], E = eyeBoxes(g, size).eyes, ex = (E[0].cx + E[1].cx) / 2 - 0.5, ey = E[0].cy - 0.5;
        if (['quarter', 'half', 'arch', 'triangle', 'leaf'].includes(fb.prim)) {
          p.blocks[fi].shRot = 90 * s;
          const a = (Math.PI / 2) * s; p.look = [ex * Math.cos(a) - ey * Math.sin(a) - ex, ex * Math.sin(a) + ey * Math.cos(a) - ey - 0.05];
        } else p.look = [(Math.floor(s) % 2 ? -0.07 : 0.07), -0.05];
      } else if (D.blocks[D.think]) {
        // 1.7.3 (audit P1-3): the thinking block turns its idea over like a card: it narrows to an edge
        // (scaleX 1 -> 0, ease in-out), takes its next quarter-turn while edge-on, and opens again. It
        // never leaves its cell (the old spin swept a corner out and left a notch: the "Pac-Man" glitch).
        const k = Math.floor(tt / step), v = EASE_SWAY(Math.min(1, (tt % step) / step / 0.6)), q = p.blocks[D.think];
        q.shRot = 90 * (k + (v >= 0.5 ? 1 : 0));
        q.shSx = Math.abs(Math.cos(Math.PI * v));
      }
    }
    if (X.state === 'working') {
      if (mini) {
        const conveyor = (u, s0) => (u < 0.4 ? [lerp(s0, -1.08, EASE_IN(u / 0.4)), 1] : [lerp(1.08, s0, EASE_OUT((u - 0.4) / 0.6)), 1]); // out left, in from the right
        if (looping) { const ph = (tt % (2600 * J)) / (2600 * J); p.content.dx = ph < 0.42 || ph >= 0.8 ? 0 : conveyor((ph - 0.42) / 0.38, 0)[0]; }
        else if (tt >= 8000 && tt % 8000 < 1000) p.content.dx = conveyor((tt % 8000) / 1000, -0.2)[0];
      } else {
        let s;
        if (looping) { const step = 900 * J; s = Math.floor(tt / step) + EASE_SLIDE(Math.min(1, (tt % step) / step / 0.38)); }
        else { const k = Math.floor(tt / 8000), w = tt % 8000; s = k + 0.35 - (k >= 1 && w < 900 ? 1 - EASE_SLIDE(w / 900) : 0); }
        workAt(R, D, s).forEach(([dx, dy], i) => { p.blocks[i].dx = dx; p.blocks[i].dy = dy; });
      }
    }
    if (talks) {
      // 1.10: the mouth follows the utterance (opts.speech, else the buddy's own 3s babble loop); the face bounces 3% on
      // stressed syllables, or 1.5% on every syllable for a buddy whose mouth can't visibly move (sign-off)
      speech = speechAt(g, size, opts.speech, tt, false);
      if (clockedSpeech(opts.speech)) clk = speechClockAt(g, opts.speech, tt); // 1.10.2: the temperament's blink clock
      const k = quietTalker(mouthPlace(g, size)) ? QUIET_BOUNCE * speech.beat : BOUNCE * speech.bounce;
      if (mini) p.content.sc = 1 + k; else p.blocks[fi].sc = 1 + k;
    }
    if (X.state === 'needs-you' && tt >= 12000 && tt % 12000 < 700) {
      const f = 1 - 0.6 * Math.sin(Math.PI * ((tt % 12000) / 700)); // one part-and-close
      if (mini) p.body = [0.36 * f, 0];
      else { p.gL = [p.gL[0] * f, 0]; p.gR = [p.gR[0] * f, 0]; p.blocks.forEach(b => { b.dx *= f; }); }
    }
    // mood gestures on set (dropped under reduced motion; the held pose stays)
    if (X.shown === 'glad' && !mini && tt < 500) p.tile.dy = -0.04 * Math.sin(Math.PI * EASE_OUT(tt / 500));
    // 1.7.3: after a transition the settle has already tilted it, so the sway would snap it upright first
    if (X.shown === 'curious' && tt < 400 && !settle && !rest) { const u = EASE_SWAY(tt / 400); p.tile.rot *= u; p.tile.sc = lerp(1, 0.92, u); }
    if (X.shown === 'sheepish' && !mini && tt < 420) p.tile.sc = 1 - 0.05 * Math.sin(Math.PI * EASE_OUT(tt / 420)); // 1 -> 0.95 -> 1, once
    if (X.shown === 'celebrate' && !mini) {
      D.blocks.map((b, i) => i).filter(i => i !== fi).slice(0, Bh.hops).forEach((i, j) => {
        const u = (tt - 40 * j) / 520;
        if (u > 0 && u < 1) p.blocks[i].dy = -Bh.hop * Math.sin(Math.PI * u);
      });
    }
    // idle behaviour: seeded blinks (and glances at >= 48px or in focus); never in offline
    if (motion === 'full' && X.state !== 'offline' && p.eyes === 'open' && !(clk && clk.active)) { // 1.10.2: a talking clock stands in
      const P = Bh.blinkPeriod;
      if (t >= Bh.blinkOffset) {
        const k = Math.floor((t - Bh.blinkOffset) / P), at = Bh.blinkOffset + k * P + Math.floor(mix(Bh.seed, k) * 0.1 * P), u = t - at;
        const glances = !list && (size >= 48 || opts.focus) && X.state === 'idle'; // in a state the eyes have a job (the glyph, the work)
        if (glances && mix(Bh.seed ^ 0x5bd1e995, k) < Bh.glance) {
          if (u >= 0 && u < 1200) {
            const d = (mix(Bh.seed ^ 0x27d4eb2f, k) < 0.5 ? -1 : 1) * 0.035, ph = u / 1200;
            const v = ph < 0.25 ? EASE_OUT(ph / 0.25) : ph < 0.75 ? 1 : 1 - EASE_SWAY((ph - 0.75) / 0.25);
            // 1.7: the eyes ride a curved face, so the glance travels on a gentle arc (it lifts
            // mid-travel by GAZE_BOW of the distance and lands level), not a straight line.
            p.look = [p.look[0] + d * v, p.look[1] - GAZE_BOW * Math.abs(d) * Math.sin(Math.PI * v)];
          }
        } else if (u >= 0 && u < BLINK_MS) {
          const y = blinkOpen(u); // 1.7.2: close 60 ease-in, hold 30, open 90 ease-out
          const wink = mix(Bh.seed ^ 0x165667b1, k) < Bh.wink; // sly: one eye, never held
          p.blinkY = wink ? (mix(Bh.seed, k + 7) < 0.5 ? [y, 1] : [1, y]) : [y, y];
        }
      }
    }
    // 1.10: the utterance's own blinks (phrase boundaries, a rare stress), on top of the idle ones
    if (speech && speech.blink < 1 && p.eyes === 'open' && !(clk && clk.mute)) p.blinkY = p.blinkY.map(v => Math.min(v, speech.blink));
    // 1.10.2: the temperament's clock during a given utterance (snapped to pauses; sly may wink)
    if (clk && clk.blink && p.eyes === 'open') p.blinkY = p.blinkY.map((v, i) => Math.min(v, clk.blink[i]));
    // entrance: first appearance only (the caller passes entrance: true), 200-300ms
    if (opts.entrance && t < Bh.entranceMs) {
      const s0 = clone(p);
      if (Bh.entrance === 'assemble') s0.blocks.forEach((b, i) => { b.dy -= 0.25; b.op = 0; }), (s0.content.dy -= 0.25), (s0.content.op = 0);
      else if (Bh.entrance === 'slide') { s0.gL[0] -= 0.2; s0.gR[0] += 0.2; s0.blocks.forEach((b, i) => { b.dx += R.group[i] === 'L' ? -0.2 : 0.2; }); s0.content.dx -= 0.3; }
      else { s0.tile.sc *= 0.6; s0.blocks.forEach((b, i) => { if (i !== fi) { b.dx += R.toC[i][0]; b.dy += R.toC[i][1]; b.sc *= 0.6; b.op = 0; } }); }
      p = lerpPose(s0, p, EASE_OUT(t / Bh.entranceMs));
    }
  }
  if (still && talks) speech = speechAt(g, size, opts.speech, t, true); // reduced motion: snaps on a 280ms grid, no bounce
  if (opts.toy) toyOverlay(D, p, opts.toy, mini);
  // speech (1.10): { P, open, bounce, beat, blink, speaking } while it talks, else null (the mouth shows its closed line)
  return { pose: p, meta: { ...X, size, mini, list, looping, motion, temperament: Bh.temperament }, speech };
}

/**
 * Toy mode hooks (1.6, additive): the caller's play overlay on top of the pose. Used only by toy.js.
 *   look [x, y]          added to the gaze (pupil-only motion: the eyes move, their shape doesn't)
 *   eyeSc [l, r]         pupil scale, multiplied in (startle shrinks them)
 *   blink [l, r]         eye openness, multiplied in
 *   fore [x, y]          (1.7) foreshortening: the eyes narrow toward the edge of their range,
 *                        width by x and height by y (each 0.8..1), as if the face turned away
 *   wink 0 | 1           that eye shows a smile arc for a beat (the other stays open)
 *   tile { m }           an affine matrix in the 0..100 drawing, applied over the tile: squash and
 *                        stretch (non-uniform, volume-preserving), and the toy wobble
 *   blocks [[dx, dy, shSc, sc, op]]  per-block shift in tile units; shSc scales a shape inside its
 *                        cell, sc the whole block with its plate (x-ray), op its opacity (the puzzle hole)
 *   ground 0..1          x-ray: the ground becomes its own piece, inset by this share of the tile on a
 *                        paper sheet, so paper shows in every gap
 * Nothing here touches a fill, the seam or the slot. Identity values add no keys, so a resting
 * toy is the plain pose (and the 1.3 still).
 */
/** 1.7: how far a gaze move bows off the straight line, as a share of its length (toy.js uses it too). */
export const GAZE_BOW = 0.16;
function toyOverlay(D, p, T, mini) {
  if (T.look && (T.look[0] || T.look[1])) p.look = [p.look[0] + T.look[0], p.look[1] + T.look[1]];
  if (p.eyes === 'open') {
    if (T.eyeSc && (T.eyeSc[0] !== 1 || T.eyeSc[1] !== 1)) p.eyeSc = [p.eyeSc[0] * T.eyeSc[0], p.eyeSc[1] * T.eyeSc[1]];
    if (T.blink && (T.blink[0] !== 1 || T.blink[1] !== 1)) p.blinkY = [p.blinkY[0] * T.blink[0], p.blinkY[1] * T.blink[1]];
    if (T.fore && (T.fore[0] !== 1 || T.fore[1] !== 1)) p.fore = [Math.max(0.8, Math.min(1, T.fore[0])), Math.max(0.8, Math.min(1, T.fore[1]))];
    if (T.wink === 0 || T.wink === 1) p.wink = T.wink;
  }
  if (T.tile && T.tile.m && !isId(T.tile.m)) p.tile.m = T.tile.m.slice();
  if (T.blocks && !mini) T.blocks.forEach((o, i) => {
    const q = p.blocks[i];
    if (!o || !q) return;
    if (o[0]) q.dx += o[0];
    if (o[1]) q.dy += o[1];
    if (o[2] != null && o[2] !== 1) q.shSc *= o[2];
    if (o[3] != null && o[3] !== 1) q.sc *= o[3];
    if (o[4] != null && o[4] !== 1) q.op *= Math.max(0, o[4]);
  });
  if (T.ground > 0 && !mini) p.groundInset = T.ground;
}

/** Which block is under (x, y) in tile units (0..1)? Its index, or -1 for the bare ground. A plate counts as its block. */
export function blockAt(g, x, y, size = 96) {
  const D = g.derived;
  if (size < MINI_SIZE) {
    const fb = D.blocks[D.fbI], o = (1 - MINI_INSET) / 2, [u, v] = unrot([(x - o) / MINI_INSET, (y - o) / MINI_INSET], fb.rot);
    return insidePrim(fb.prim, u, v) ? D.fbI : -1;
  }
  for (let i = 0; i < D.blocks.length; i++) {
    const b = D.blocks[i], u = (x * D.n - b.c) / b.w, v = (y * D.n - b.r) / b.h;
    if (u < 0 || u > 1 || v < 0 || v > 1) continue;
    if (b.plate) return i;
    const [pu, pv] = unrot([u, v], b.rot);
    if (insidePrim(b.prim, pu, pv)) return i;
  }
  return -1;
}

/* ---------------------------------------------------------------- 1.10: mouths (speaking only) */

/** Is a point of the drawing (0..100, face-group coordinates) inside the face shape? (the mini rig: its inset face) */
function inFace(D, mini, x, y) {
  const fb = D.blocks[D.fbI];
  let u, v;
  if (mini) { const o = (1 - MINI_INSET) / 2; u = (x / 100 - o) / MINI_INSET; v = (y / 100 - o) / MINI_INSET; }
  else { u = ((x / 100) * D.n - fb.c) / fb.w; v = ((y / 100) * D.n - fb.r) / fb.h; }
  const [pu, pv] = unrot([u, v], fb.rot);
  return insidePrim(fb.prim, pu, pv);
}
/** A cache key as its own string: one built from the caller's can keep theirs alive. Longer keys than KEY_MAX aren't cached in PLACES. */
const KEY_MAX = 1000, ownKey = s => JSON.parse(JSON.stringify(s));
const PLACES = new Map();
/**
 * Where this buddy's speaking mouth sits at this size (mouth.js fitMouth on this renderer's eyes and face), cached per
 * (buddy, variant, size): { cx, cy, A, jaw, rig, none, S, lips (the eye colour), open (the O's opening: the face) ... }.
 */
export function mouthPlace(g, size) {
  const key = `${g.hash}${g.variant ? ':' + g.variant.id : ''}@${size}`;
  if (PLACES.has(key)) return PLACES.get(key);
  const D = g.derived, mini = size < MINI_SIZE, { eyes: E, e, sp } = eyeBoxes(g, size), T = lineStroke(e, size);
  const ex = ((E[0].cx + E[1].cx) / 2) * 100, inside = (x, y) => inFace(D, mini, x, y);
  const pl = fitMouth({
    S: mouthStyle(g.hash), size, caps: eyeCaps(E, T, BLINK_WIDEN), ex, ey: E[0].cy * 100, eh: E[0].h * 100,
    lo: (E[0].cx - E[0].w / 2) * 100 - ex, hi: (E[1].cx + E[1].w / 2) * 100 - ex, A0: 0.3 * sp * 100, T, inside,
  });
  Object.assign(pl, { mini, inside, lips: css(D.face.color), open: css((mini && g.variant && g.variant.mini) || D.blocks[D.fbI].tone) });
  if (key.length <= KEY_MAX) {
    if (PLACES.size > 6000) PLACES.clear();
    PLACES.set(ownKey(key), pl);
  }
  return pl;
}
/** The players in use. The cache holds at most 512, and at most SPEAKERS_MAX of speech (ms) plus key characters. */
const SPEAKERS = new Map(), SPEAKERS_MAX = 6000000;
let speakersHeld = 0;
/**
 * The player for an utterance. speech (pose/render opts.speech):
 *   none                 the buddy's own babble loop: seed `${hash}:loop`, 3.0s, two phrases (the 1.9 loop's)
 *   { seed, ms }         a babble, looped every ms (default 6000)
 *   { text, seed? }      lip-syncs the text once (seed default `${hash}:say`), then rests on the closed line
 * ms is a finite number, at most SPEECH_MAX_MS; anything else counts as not given.
 */
const SPEECH_MAX_MS = 600000; // the same as in mouth.js
function speakerOf(g, sp = null) {
  const S = mouthStyle(g.hash), text = sp && sp.text ? String(sp.text).slice(0, 2000) : null;
  const dflt = !sp || (sp.seed == null && !text);
  const seed = dflt ? `${g.hash}:loop` : sp.seed != null ? String(sp.seed) : `${g.hash}:say`;
  const given = dflt ? 0 : +sp.ms, want = Number.isFinite(given) ? Math.min(given, SPEECH_MAX_MS) : 0;
  const ms = dflt ? LOOP_MS : text ? Math.max(0, want) : Math.max(1000, want || 6000);
  const key = `${g.hash}|${seed}|${ms}|${text}`;
  let v = SPEAKERS.get(key);
  if (!v) {
    const seq = sequence({ seed, text, ms, windows: dflt ? LOOP_WINDOWS : null, tempo: S.tempo, expr: S.expr, blinkMs: BLINK_MS });
    seq.seed = seq.text = null; // the player doesn't need them, and they can keep the caller's whole string alive
    v = { sp: speaker(seq, S, { blink: blinkOpen }), loop: !text, ms: seq.ms };
    const held = v.ms + key.length;
    if (held <= SPEAKERS_MAX) { // one too big to keep leaves the others in place
      if (SPEAKERS.size >= 512 || speakersHeld + held > SPEAKERS_MAX) { SPEAKERS.clear(); speakersHeld = 0; }
      SPEAKERS.set(ownKey(key), v); speakersHeld += held;
    }
  }
  return v;
}
/** How long an utterance runs (ms): a text's whole sequence, or a babble's loop. For a caller timing say(text). */
export function speechLength(g, speech = null) { return speakerOf(g, speech).ms; }
/** The speech at ts ms into speaking, at a size (the small rig at <= 36px; a quiet talker holds its line). */
export function speechAt(g, size, sp, ts, reduced = false) {
  if (sp && sp.hold === 'half') return { P: heldHalf(g, size), open: 0, bounce: 0, beat: 0, blink: 1, speaking: true };
  const v = speakerOf(g, sp), pl = mouthPlace(g, size), t = v.loop ? ((ts % v.ms) + v.ms) % v.ms : ts;
  return v.sp.at(t, { reduced, small: size <= SMALL_RIG ? (pl.none ? 0 : pl.rig) : false });
}
/**
 * 1.10.2: speech { hold: 'half' } holds one half-open shape (no sequencer, no bounce, no blinks): what a reduced-motion
 * speaker shows instead of snapping (the toy under prefers-reduced-motion; the site's speakStill, sign-off).
 * Above the small rig: the 'small' viseme at amplitude 1 (the reduced player's unstressed shape). Small rig 2/3: its half
 * opening; rig 1: the stretched line; rig 0 or no room: the closed line.
 */
function heldHalf(g, size) {
  const pl = mouthPlace(g, size), S = pl.S;
  if (pl.none) return { ...S.rest };
  if (size > SMALL_RIG) return mouthParams(S, 'small', 1);
  return pl.rig >= 2 ? rig3(S, 'half') : pl.rig === 1 ? rig3(S, 'stretch') : { ...S.rest };
}

/**
 * 1.10.2: the temperament's blink clock keeps running while a buddy talks, so a long utterance or a held
 * speaking state never goes a whole period without a blink (the sequencer's own blinks only land on some phrase ends).
 * Only for an utterance given by the caller (speech { seed } or { text }): the buddy's default 3 s babble loop (the frozen
 * /r/1.9.0 speaking loop) is untouched.
 *   - nominal times: the first at the buddy's blinkOffset, then one blinkPeriod after the previous blink of either kind;
 *   - each is snapped to the nearest pause between phrases within +-SPEAK_BLINK_SNAP ms (the whole blink inside the pause;
 *     a pause shorter than a blink centres the closed hold on it); with no pause in reach it blinks mid-phrase where the
 *     mouth is most closed (an MBP or a part-close), the eyes' closed hold over the closed lips;
 *   - never later than the temperament's longest period after the previous blink (calm 9 s, bright 6 s, sly 7 s), never
 *     within 1.5 s of it; a sequencer blink that comes first, or within 1.5 s after, stands in for the clock's (and when
 *     the period forces the clock's first, a sequencer blink within 1.5 s after it is dropped, as is one within 1.5 s of
 *     another across a babble's loop wrap: no double blinks);
 *   - sly winks as it does at rest (its wink share, its side), seeded per clock blink.
 * A text runs its clock only while it plays (to the end of its sequence); a babble runs it for its first hour
 * (SPEAK_CLOCK_MS). After that the resting blinks take over; they come straight from t and do not line up with the pauses.
 * Pure: the blinks are a function of the buddy and the utterance (built once, from t = 0, and cached with the speaker).
 */
export const SPEAK_BLINK_SNAP = 1000;
const SPEAK_BLINK_MIN = 1500;
/** The blink clock covers the first hour of an utterance; then the resting blinks take over. */
const SPEAK_CLOCK_MS = 3600000;
const clockedSpeech = sp => !!sp && !sp.hold && (sp.seed != null || !!(sp.text && String(sp.text)));
function speechClock(g, sp) {
  const v = speakerOf(g, sp);
  if (v.clock) return v.clock;
  const Bh = behaviour(g), seq = v.sp.seq, L = v.loop ? v.ms : Infinity, ph = seq.phrases, sb = seq.blinks;
  const C = { list: [], mute: [], prev: 0, first: true, k: 0, si: 0, end: v.loop ? Infinity : seq.ms, done: false, Bh, Tmax: TEMPERAMENT[Bh.temperament].blink[1] };
  // the pauses (mouth at rest: the sequencer's keys rest from a phrase's release to the next lead-in) near [lo, hi]
  const base = [];
  if (!ph.length) base.push([-Infinity, Infinity]);
  else if (v.loop) { for (let i = 0; i < ph.length; i++) base.push([ph[i].t1 + 70, (i + 1 < ph.length ? ph[i + 1].t0 : ph[0].t0 + L) - 50]); }
  else { base.push([-Infinity, ph[0].t0 - 50]); for (let i = 0; i + 1 < ph.length; i++) base.push([ph[i].t1 + 70, ph[i + 1].t0 - 50]); base.push([ph.at(-1).t1 + 70, Infinity]); }
  const pauses = (lo, hi) => {
    if (!v.loop || !ph.length) return base;
    const out = [];
    for (let c = Math.floor(lo / L) - 1; c <= Math.floor(hi / L) + 1; c++) for (const [a, b] of base) out.push([a + c * L, b + c * L]);
    return out;
  };
  const openAt = x => v.sp.at(v.loop ? ((x % L) + L) % L : x).open;
  const seqAt = i => (v.loop ? (sb.length ? sb[i % sb.length] + Math.floor(i / sb.length) * L : Infinity) : i < sb.length ? sb[i] : Infinity);
  const snap = (nom, lo, hi) => {
    let best = null;
    const take = b => { if (b >= lo && b <= hi && (best == null || Math.abs(b - nom) < Math.abs(best - nom) || (Math.abs(b - nom) === Math.abs(best - nom) && b < best))) best = b; };
    for (const [a, b] of pauses(lo, hi)) {
      if (b < lo - BLINK_MS || a > hi) continue;
      if (b - a >= BLINK_MS) { const x0 = Math.max(a, lo), x1 = Math.min(b - BLINK_MS, hi); if (x0 <= x1) take(Math.round(Math.min(x1, Math.max(x0, nom)))); }
      else take(Math.round((a + b) / 2 - (BLINK.close + BLINK.hold / 2)));
    }
    if (best != null) return { at: best, pause: true };
    // no pause in reach: mid-phrase, where the lips are most closed through the eyes' closed hold
    let at = null, score = Infinity;
    for (let b = Math.ceil(lo); b <= hi; b += 10) {
      const s = Math.max(openAt(b + BLINK.close - 15), openAt(b + BLINK.close + BLINK.hold / 2), openAt(b + BLINK.close + BLINK.hold + 15)) + Math.abs(b - nom) * 1e-6;
      if (s < score) { score = s; at = b; }
    }
    return { at: at == null ? Math.round(hi) : at, pause: false };
  };
  C.extend = to => {
    const until = Math.min(to, SPEAK_CLOCK_MS);
    while (!C.done && (C.first || C.prev <= until)) {
      const P = Bh.blinkPeriod, nom = C.first ? Bh.blinkOffset : C.prev + P;
      const lo = Math.max(nom - SPEAK_BLINK_SNAP, C.first ? 0 : C.prev + SPEAK_BLINK_MIN), hi = Math.min(nom + SPEAK_BLINK_SNAP, C.prev + C.Tmax);
      const c = snap(nom, lo, hi);
      while (seqAt(C.si) <= C.prev && !C.first) C.si++;
      const s = seqAt(C.si);
      if (s < c.at + SPEAK_BLINK_MIN && s - C.prev <= C.Tmax) {
        C.prev = s; C.si++; C.first = false;
        for (let x = seqAt(C.si); x < s + SPEAK_BLINK_MIN; x = seqAt(++C.si)) C.mute.push(x); // a babble's loop wrap can bring two close
        if (s > C.end) C.done = true;
        continue;
      }
      if (c.at > C.end) { C.done = true; break; }
      const wink = mix(Bh.seed ^ 0x165667b1, C.k) < Bh.wink ? (mix(Bh.seed, C.k + 7) < 0.5 ? 0 : 1) : null;
      C.list.push({ at: c.at, k: C.k, pause: c.pause, wink });
      C.k++; C.prev = c.at; C.first = false;
      // a sequencer blink too soon after this one is dropped (no double blink); it stays muted where it would show
      for (let x = seqAt(C.si); x < c.at + SPEAK_BLINK_MIN; x = seqAt(++C.si)) C.mute.push(x);
      if (C.list.length > 20000) { C.done = true; break; }
    }
  };
  v.clock = C;
  return C;
}
/**
 * 1.10.2: the blinks an utterance gets, up to `upTo` ms of speaking (at most the first hour):
 * [{ at, src: 'clock' | 'speech', pause, wink }] in time order. 'speech' blinks are the sequencer's own (already in speechAt().blink); 'clock' ones are the temperament's.
 * null for the default babble loop (no clock). For tests and tooling; pose() draws them.
 */
export function speechBlinks(g, sp, upTo) {
  if (!clockedSpeech(sp)) return null;
  upTo = Math.min(upTo, SPEAK_CLOCK_MS);
  const C = speechClock(g, sp), v = speakerOf(g, sp), L = v.loop ? v.ms : Infinity, sb = v.sp.seq.blinks;
  C.extend(upTo);
  const out = C.list.filter(b => b.at <= upTo).map(b => ({ at: b.at, src: 'clock', pause: b.pause, wink: b.wink }));
  for (let c = 0; (v.loop ? c * L : 0) <= upTo && (v.loop || c === 0); c++) for (const b of sb) { const at = v.loop ? b + c * L : b; if (at <= upTo && !C.mute.includes(at)) out.push({ at, src: 'speech', pause: true, wink: null }); }
  return out.sort((a, b) => a.at - b.at);
}
/** The clock's eye openness at ts ms into speaking: { active, mute, blink: [l, r] | null }; active while the clock runs
 * (at most the first hour; the resting blinks are off while it does), mute over a sequencer blink it dropped. */
function speechClockAt(g, sp, ts) {
  const C = speechClock(g, sp);
  C.extend(ts);
  const active = ts <= C.end && ts <= SPEAK_CLOCK_MS, mute = C.mute.some(x => ts >= x && ts < x + BLINK_MS);
  for (let i = C.list.length - 1; i >= 0; i--) {
    const b = C.list[i];
    if (b.at > ts) continue;
    if (ts - b.at >= BLINK_MS) break;
    const y = blinkOpen(ts - b.at);
    return { active, mute, blink: b.wink == null ? [y, y] : b.wink === 0 ? [y, 1] : [1, y] };
  }
  return { active, mute, blink: null };
}
/**
 * The mouth as display-list items, inside the eyes' group: the lips ({ k: 'path', fill, seal }, the eye colour, sealed
 * with a round-joined stroke as thick as the smile stroke) and, for an O, its opening on top (the face colour). It rides
 * half the look (the eyes are the pupils); under a toy's free look it stays on the face and fades if the eyes need the
 * room. Entering or leaving speaking it fades and widens from the closed line (mouthOp, over the settle).
 */
function mouthItems(g, size, p, speech) {
  const pl = mouthPlace(g, size);
  if (pl.none) return [];
  let P = speech && speech.P ? speech.P : pl.S.rest, op = Math.min(1, p.mouthOp);
  if (op < 1) P = { ...P, w: P.w * (0.5 + 0.5 * op) };
  const L = [p.look[0] * 100, p.look[1] * 100];
  let ml = mouthLook(L);
  if (L[0] || L[1]) {
    // toy free look: the mouth rides half the look; where that would bring the eyes too close it follows them further
    // (up to all the way, which keeps the fitted gap) as far as the face allows; only then does it fade
    const pts = outlinePts(fitParams(P, pl), pl.A, 8), half = pl.T / 2, caps = eyeCaps(eyeBoxes(g, size).eyes, pl.T, BLINK_WIDEN, p.eyeSc);
    const at = u => [lerp(ml[0], L[0], u), lerp(ml[1], L[1], u)], fits = m => insideFace(pl.inside, pts, pl.cx, pl.cy, half, m);
    const gapAt = m => gapTo(caps, pts, pl.cx, pl.cy, half, [L[0] - m[0], L[1] - m[1]]);
    if (gapAt(ml) < pl.G) {
      let best = 0;
      for (let k = 1; k <= 8; k++) { const m = at(k / 8); if (!fits(m)) break; best = k / 8; if (gapAt(m) >= pl.G) break; }
      ml = at(best);
    }
    if (!fits(ml)) {
      let lo = 0, hi = 1;
      for (let i = 0; i < 8; i++) { const m = (lo + hi) / 2; if (fits([ml[0] * m, ml[1] * m])) lo = m; else hi = m; }
      ml = [ml[0] * lo, ml[1] * lo];
    }
    const floor = gapFloor(pl.T, size), gap = gapAt(ml);
    if (gap < pl.G) op *= Math.max(0, Math.min(1, (gap - floor) / (pl.G - floor)));
  }
  if (op <= 0) return [];
  const m = mouthPath(P, pl), items = [{ k: 'path', d: m.d, fill: pl.lips, seal: m.sw, mouth: 'lips' }];
  if (m.hole) items.push({ k: 'path', d: m.hole, fill: pl.open, mouth: 'o' });
  return [{ k: 'g', m: mT(ml[0] - L[0], ml[1] - L[1]), op, items, mouth: true }];
}

/* ---------------------------------------------------------------- display list */

const M0 = [1, 0, 0, 1, 0, 0];
const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const mT = (x, y) => [1, 0, 0, 1, x, y];
const mR = deg => { const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r); return [c, s, -s, c, 0, 0]; };
const mS = (sx, sy = sx) => [sx, 0, 0, sy, 0, 0];
/** translate(dx, dy), then rotate and scale about (cx, cy). All in the 0..100 drawing. */
const about = (cx, cy, dx, dy, rot = 0, sx = 1, sy = sx) => [mT(dx + cx, dy + cy), mR(rot), mS(sx, sy), mT(-cx, -cy)].reduce(mul);
const isId = m => m.every((v, i) => Math.abs(v - M0[i]) < 1e-9);
/** The needs-you slot: cream with an ink "?". Fixed in both themes. */
export const ASK_SLOT = 'hsl(44 95% 84%)';
/**
 * The error slot: crimson with a paper "!". Fixed in both themes. One constant, so the
 * final token is a one-line swap. Starting token hsl(354 72% 44%) (about #C11F35).
 */
export const ERROR_RED = { h: 354, s: 72, l: 44 };
export const GLYPH_PAPER = { h: 40, s: 20, l: 97 };
const SLOT = ASK_SLOT, INK = 'hsl(30 8% 10%)';
// Drawn glyphs, not fonts: one stroke weight and cap height (top 20, stem to 60, dot at 81).
// "?" has a round terminal and a separate dot matching the "!" dot. Heavier at 18px.
const GLYPHS = {
  '!': (sw, r) => [{ k: 'stroke', d: 'M50 20L50 60', sw }, { k: 'path', d: segsD(CIRCLE(50, 81, r), 0, 0, 1) }],
  '?': (sw, r) => [{ k: 'stroke', d: 'M33 37C33 26 41 20 50 20C59 20 67 26 67 34C67 42 61 45 56 48C52 50.5 50 53 50 58L50 60', sw }, { k: 'path', d: segsD(CIRCLE(50, 81, r), 0, 0, 1) }],
};
/** The backdrop's one opaque colour: the ground, with the offline mute composited in 8-bit sRGB, as a browser would. */
function backdropFill(P, muteFill, mute) {
  if (!(mute > 0)) return css(P.ground);
  const m = muteFill.match(/hsl\(([\d.]+) ([\d.]+)% ([\d.]+)%\)/), q = c => hslToRgb(c).map(v => Math.round(v * 255));
  const G = q(P.ground), M = q({ h: +m[1], s: +m[2], l: +m[3] }), a = Math.min(1, mute);
  return `rgb(${G.map((g, i) => Math.round(M[i] * a + g * (1 - a))).join(' ')})`;
}
const TILE_D = (() => { const r = TILE_RADIUS * 100, a = `A${r} ${r} 0 0 1`; return `M${r} 0L${100 - r} 0${a} 100 ${r}L100 ${100 - r}${a} ${100 - r} 100L${r} 100${a} 0 ${100 - r}L0 ${r}${a} ${r} 0Z`; })();
/** 1.8.2 pad: the margin, as a frame over the tile: a square far past the canvas (anticlockwise), less the rounded tile (nonzero). */
const FRAME_D = 'M-300 -300L-300 400L400 400L400 -300Z' + TILE_D;

function glyphItems(cx, cy, box, sc, op, glyph, color, mini) {
  const m = mul(about(cx, cy, 0, 0, 0, sc), mul(mT(cx - box / 2, cy - box / 2), mS(box / 100)));
  const parts = GLYPHS[glyph](mini ? 19 : 15, mini ? 10.5 : 8.5);
  return { k: 'g', m, op, glyph, items: parts.map(x => (x.k === 'stroke' ? { k: 'stroke', d: x.d, stroke: color, sw: x.sw } : { k: 'path', d: x.d, fill: color, glyph: true })) };
}
const slotOf = p => (p.slotKind === 'alarm' ? { fill: css(ERROR_RED), glyph: '!', ink: css(GLYPH_PAPER) } : { fill: SLOT, glyph: '?', ink: INK });

function eyeItems(g, size, p, mini, scheme, speech = null) {
  const { eyes: E, e, sp } = eyeBoxes(g, size), col = css(g.derived.face.color), out = [];
  if (p.eyes === 'open') {
    E.forEach((b, i) => {
      // 1.7.2: drawn as a stadium at its real size (scale, foreshortening and blink folded into w, h),
      // so a closing eye keeps round caps and never gets thinner than the line stroke
      const fo = p.fore || [1, 1], cx = b.cx * 100, cy = b.cy * 100, sh = eyeShape(b.w * 100 * p.eyeSc[i] * fo[0], b.h * 100 * p.eyeSc[i] * fo[1], p.blinkY[i], lineStroke(e, size));
      if (p.wink === i) { // toy (1.6): a wink is one smile arc, in the eye colour
        const { hw, hh } = arcSize(sp, lineStroke(e, size), arcFitOf(g, size, true));
        out.push({ k: 'stroke', d: `M${r2(cx - hw)} ${r2(cy + hh / 2)}Q${r2(cx)} ${r2(cy - hh * 1.5)} ${r2(cx + hw)} ${r2(cy + hh / 2)}`, stroke: col, sw: r2(lineStroke(e, size)), eyes: 'wink' });
        return;
      }
      out.push({ k: 'eye', side: i ? 'r' : 'l', cx, cy, w: sh.w, h: sh.h, round: Math.abs(sh.w - sh.h) < 1e-9, fill: col, m: M0 });
    });
  } else {
    // arc: smile arcs in the eye colour (glad); closed: U strokes in the mute ink (offline)
    const up = p.eyes === 'arc', sw = Math.max(lineStroke(e, size), up ? 0 : 3.2), { hw, hh } = arcSize(sp, sw, arcFitOf(g, size, up));
    const d = E.map(b => { const cx = b.cx * 100, cy = b.cy * 100; return up
      ? `M${r2(cx - hw)} ${r2(cy + hh / 2)}Q${r2(cx)} ${r2(cy - hh * 1.5)} ${r2(cx + hw)} ${r2(cy + hh / 2)}`
      : `M${r2(cx - hw)} ${r2(cy - hh / 2)}Q${r2(cx)} ${r2(cy + hh * 1.5)} ${r2(cx + hw)} ${r2(cy - hh / 2)}`; }).join('');
    out.push({ k: 'stroke', d, stroke: up ? col : scheme === 'dark' ? 'hsl(0 0% 70%)' : 'hsl(0 0% 30%)', sw: r2(sw), eyes: p.eyes });
  }
  if (p.mouthOp > 0) out.push(...mouthItems(g, size, p, speech)); // 1.10: the buddy's own mouth (speaking only)
  return { k: 'g', m: mT(p.look[0] * 100, p.look[1] * 100), op: 1, items: out, face: true };
}

/** The frame at time t: { size, items, pose, meta }. A pure display list; render() and draw() consume it. */
export function frame(g, opts = {}) {
  // 1.8 crops: pad draws the tile at PAD of the canvas, so its rig is sized to the tile it actually draws
  const crop = CROPS.includes(opts.crop) ? opts.crop : 'tile', outer = sizeOr(opts.size, 36);
  const size = crop === 'pad' ? outer * PAD : outer, scheme = opts.scheme === 'dark' ? 'dark' : 'light';
  const { pose: p, meta, speech } = pose(g, crop === 'pad' ? { ...opts, size } : opts);
  const D = g.derived, P = D.palette, n = D.n, fi = D.fbI, mini = meta.mini, R = rigOf(g);
  const muteFill = `hsl(${Math.round(P.ground.h)} 7% ${scheme === 'dark' ? 24 : 79}%)`;
  const sl = slotOf(p);
  // 1.7.3 (P1-4): will the tile move (squash, stretch, tilt)? Then cutout holes are filled in the ground
  // colour on top (a hole's edge shares its plate's edge, and WebKit shows a paper hairline there)
  const moving = !mini && !isId(p.tile.m ? mul(p.tile.m, about(50, 50, p.tile.dx * 100, p.tile.dy * 100, p.tile.rot, p.tile.sc)) : about(50, 50, p.tile.dx * 100, p.tile.dy * 100, p.tile.rot, p.tile.sc));
  const holes = idx => (moving ? D.blocks.filter((b, i) => b.cut && (!idx || idx.includes(i))).map(b => ({ k: 'path', d: blockD(b, n), fill: css(P.ground), hole: true })) : []);
  const tile = [], band = seamBand(size * (p.tile.sc || 1));
  // 1.8.2 pad: the ground runs past the tile under pad's frame, so the frame's edge is the only one there (a ground edge
  // on the same line, even over its own colour, rounds 2 levels off, and the offline mute would sit across it)
  const padGround = { k: 'rect', x: -10, y: -10, w: 120, h: 120, fill: css(P.ground), ground: true };
  // 1.8.2 pad: a disc or dot cutout in a corner cell is cut by the frame, not by its plate: its hole's edge and the
  // frame's rounded corner cross in the same few pixels, and two ground-coloured edges there let the plate show through
  // (WebKit, Hatch Magpie pad). Drawn as part of the frame's one path, the circle and the corner are one edge.
  let frameCuts = null;
  if (mini) {
    const fb = D.blocks[fi], o = ((1 - MINI_INSET) / 2) * 100, sh = p.blocks[fi];
    const slotAt = (s, op) => [{ k: 'rect', x: 0, y: 0, w: 37, h: 100, fill: s.fill, op, slot: true }, glyphItems(18, 50, 62, p.glyphSc, op, s.glyph, s.ink, true)];
    if (p.slot > 0 && p.slotUnder) tile.push(...slotAt(slotOf({ slotKind: p.slotUnder }), p.slot), ...slotAt(sl, p.slot * p.slotX));
    else if (p.slot > 0) tile.push(...slotAt(sl, p.slot));
    const faceFill = css((g.variant && g.variant.mini) || fb.tone);
    const content = [
      { k: 'g', m: about(50, 50, 0, 0, sh.shRot, sh.shSc), op: sh.shOp, items: [{ k: 'path', d: segsD(PRIM_SEGS[fb.prim], o, o, MINI_INSET, fb.rot), fill: faceFill, face: true }] },
      { k: 'rect', x: 0, y: 0, w: 100, h: 100, fill: muteFill, op: p.mute, mute: true },
      eyeItems(g, size, p, true, scheme, speech),
    ];
    const c = p.content;
    tile.push({ k: 'g', m: mT(p.body[0] * 100, p.body[1] * 100), op: 1, items: [
      { k: 'rect', x: 0, y: 0, w: 100, h: 100, fill: css(P.ground), ground: true },
      { k: 'g', m: about(50, 50, c.dx * 100, c.dy * 100, c.rot, c.sc), op: c.op, items: content },
    ] });
  } else {
    const px = R.px * 100;
    const slotAt = (s, op) => [{ k: 'rect', x: px - (R.shiftL - p.partAdj) * 100 - 1, y: -10, w: (R.shiftL + R.shiftR) * 100 + 2, h: 120, fill: s.fill, op, slot: true }, glyphItems((R.gx + p.partAdj) * 100, 50, 50, p.glyphSc, op, s.glyph, s.ink, false)];
    if (p.slot > 0 && p.slotUnder) tile.push(...slotAt(slotOf({ slotKind: p.slotUnder }), p.slot), ...slotAt(sl, p.slot * p.slotX));
    else if (p.slot > 0) tile.push(...slotAt(sl, p.slot));
    const still = !p.groundInset && p.gL.every(v => v === 0) && p.gR.every(v => v === 0) && p.mute === 0
      && p.blocks.every(b => b.dx === 0 && b.dy === 0 && b.rot === 0 && b.sc === 1 && b.op === 1 && b.shRot === 0 && b.shSc === 1 && b.shOp === 1 && b.shSx === 1);
    // 1.10: the speaking bounce. When the only thing that moves is the face growing about its centre, the body is the still
    // (the face at home, merged with its same-colour neighbours) and the grown face lies on top with its eyes and mouth.
    // Every face primitive is convex about its cell centre, so the grown face covers the home face, and its edge only ever
    // lies over solid ink: drawn on its own, a face a fraction of a pixel off a neighbour's edge let the ground through.
    const grownSc = !still && !p.groundInset && p.gL.every(v => v === 0) && p.gR.every(v => v === 0) && p.mute === 0
      && p.blocks.every((b, i) => b.dx === 0 && b.dy === 0 && b.rot === 0 && (i === fi ? b.sc > 1 : b.sc === 1) && b.op === 1 && b.shRot === 0 && b.shSc === 1 && b.shOp === 1 && b.shSx === 1) ? p.blocks[fi].sc : 0;
    if (still || grownSc) {
      // nothing on the tile moves: the 1.3 body, same-fill pieces merged
      { const cov = cornerCover(D); tile.push(crop === 'pad' ? padGround : cov.some(Boolean) ? { k: 'path', d: groundD(cov), fill: css(P.ground), ground: true } : { k: 'rect', x: 0, y: 0, w: 100, h: 100, fill: css(P.ground), ground: true }); }
      if (crop === 'pad') {
        const R = TILE_RADIUS * 100, ids = D.blocks.map((b, i) => i).filter(i => {
          const b = D.blocks[i], [x0, y0, x1, y1] = cellBox(b, n);
          return b.cut && (b.prim === 'disc' || b.prim === 'dot') && (x0 < R || x1 > 100 - R) && (y0 < R || y1 > 100 - R);
        });
        if (ids.length) frameCuts = new Set(ids);
      }
      for (const q of inkGroups(D, D.blocks, null, null, { band, holes: true, edge: crop === 'pad' ? [0, 0] : null, frameCuts })) tile.push({ k: 'path', d: q.d, fill: q.fill, face: q.d.includes(blockD(D.blocks[fi], n)) });
      // (1.8.2: no hole fill. A cutout is a true hole in its plate, so no hole edge lies on a plate edge to show a hairline)
      if (grownSc) {
        const fb = D.blocks[fi], cell = 100 / n;
        tile.push({ k: 'g', m: about((fb.c + fb.w / 2) * cell, (fb.r + fb.h / 2) * cell, 0, 0, 0, grownSc), op: 1, items: [{ k: 'path', d: blockD(fb, n), fill: css(fb.tone), face: true }, eyeItems(g, size, p, false, scheme, speech)] });
      } else tile.push(eyeItems(g, size, p, false, scheme, speech));
    } else {
      const gi = (p.groundInset || 0) * 100; // toy x-ray: the ground as its own rounded piece on the paper
      if (gi > 0) tile.push({ k: 'rect', x: -1, y: -1, w: 102, h: 102, fill: css(D.art.paper), paper: true });
      // 1.7.3 (P0-1): once the two halves are within half a unit, draw one ground (no hairline seam as they close)
      if (Math.hypot(p.gR[0] - p.gL[0], p.gR[1] - p.gL[1]) < 0.005) tile.push({ k: 'g', m: mT((p.gL[0] + p.gR[0]) * 50, (p.gL[1] + p.gR[1]) * 50), op: 1, items: [gi > 0
        ? { k: 'rect', x: gi, y: gi, w: 100 - 2 * gi, h: 100 - 2 * gi, rx: Math.max(0, TILE_RADIUS * 100 - gi), fill: css(P.ground), ground: true }
        : crop === 'pad' ? padGround : (() => { // 1.7.3: the ground leaves out the corners that a (slid, unturned) block covers
          const ok = i => { const q = p.blocks[i]; return q.rot === 0 && q.sc === 1 && q.op === 1 && q.shRot === 0 && q.shSc === 1 && q.shOp === 1 && q.shSx === 1; };
          const gx = (p.gL[0] + p.gR[0]) / 2, gy = (p.gL[1] + p.gR[1]) / 2, cov = cornerCover(D, p.blocks.map(q => [q.dx - gx, q.dy - gy]), ok);
          return cov.some(Boolean) ? { k: 'path', d: groundD(cov), fill: css(P.ground), ground: true } : { k: 'rect', x: 0, y: 0, w: 100, h: 100, fill: css(P.ground), ground: true };
        })()] });
      else {
        // 1.7.3 (audit P0-1): while the slot fades out, the gap between the halves fades to the ground
        // under it (never to the page: no light seam as the halves close)
        if (p.slot < 1) tile.unshift({ k: 'rect', x: 0, y: 0, w: 100, h: 100, fill: css(P.ground), op: 1 - p.slot ** 4, under: true }); // near-opaque as soon as the slot starts to fade, and continuous at the held pose
        tile.push(
        // 1.8.2: the halves run past the tile's top and bottom like the slot under them, so the edge that cuts them (the
        // clip, or pad's frame) never lands on a half's own edge with the slot under it
        { k: 'g', m: mT(p.gL[0] * 100, p.gL[1] * 100), op: 1, items: [{ k: 'rect', x: 0, y: -10, w: px + 0.5, h: 120, fill: css(P.ground), ground: true }] },
        { k: 'g', m: mT(p.gR[0] * 100, p.gR[1] * 100), op: 1, items: [{ k: 'rect', x: px, y: -10, w: 100 - px, h: 120, fill: css(P.ground), ground: true }] });
      }
      const cell = 100 / n, bm = (i, k = 0) => { const b = D.blocks[i], q = p.blocks[i]; return about((b.c + b.w / 2) * cell, (b.r + b.h / 2) * cell, q.dx * 100, q.dy * 100, q.rot, q.sc + k); };
      // toy x-ray: a paper mat under each piece, a little larger than it, so paper shows in every gap
      if (gi > 0) D.blocks.forEach((b, i) => { if (p.blocks[i].op > 0) tile.push({ k: 'g', m: bm(i, 2 * p.groundInset), op: 1, items: [{ k: 'path', d: b.plate ? plateD(b, n) : blockD(b, n), fill: css(D.art.paper), paper: true }] }); });
      const slid = m => (Math.abs(m[0] - 1) < 1e-4 && Math.abs(m[3] - 1) < 1e-4 && Math.abs(m[1]) < 1e-4 && Math.abs(m[2]) < 1e-4 ? [m[4], m[5]] : null); // a translation (to 0.01 units over the tile), or null
      const shapeT = i => { const q = p.blocks[i]; return q.shRot !== 0 || q.shSc !== 1 || q.shOp !== 1 || q.shSx !== 1; };
      // the shape's own turn and scale about its cell centre; shSx narrows it on the screen's x (the card flip)
      const shapeM = (cx, cy, q) => (q.shSx === 1 ? about(cx, cy, 0, 0, q.shRot, q.shSc) : [mT(cx, cy), mS(q.shSc * q.shSx, q.shSc), mR(q.shRot), mT(-cx, -cy)].reduce(mul));
      // blocks that move together (same transform, no shape turn) are drawn as one merged piece
      const groups = new Map(), keyOf = i => JSON.stringify([bm(i).map(r3), p.blocks[i].op]), faceKey = shapeT(fi) ? null : keyOf(fi);
      D.blocks.forEach((b, i) => {
        if (i === fi) return;
        const key = shapeT(i) ? `solo${i}` : keyOf(i);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(i);
      });
      // 1.8.2: a face that moves with a group (no turn of its own) is drawn in it, so a same-colour neighbour is one path
      // with it (separate paths leave a hairline where they touch); the eyes still go on top, after the mute
      const faceIn = faceKey != null && groups.has(faceKey);
      if (faceIn) { const fg = groups.get(faceKey); fg.push(fi); groups.delete(faceKey); groups.set(faceKey, fg); } // drawn last, as the face was
      // 1.8.2: where each group sits now (a pure translation, or null), so a piece can run under one drawn after it
      const at = idx => (p.blocks[idx[0]].op === 1 ? slid(bm(idx[0])) : null);
      const faceAt = !faceIn && !shapeT(fi) && p.blocks[fi].op === 1 ? slid(bm(fi)) : null;
      // 1.8.2: a lone block in the face's colour that slid apart from the face (working, thinking: a group moves, the face
      // doesn't) and still touches it is drawn in the face's own path, so where the two meet (a disc face tangent to a
      // flat side: Amped Vole working) one edge is drawn, not two. Only where nothing could come between: no mute, no
      // ghost, no x-ray, inside the tile, overlapping no other block, every block at a pure translation.
      const toFace = [], toFaceAt = [], fbx = cellBox(D.blocks[fi], n), faceT = !shapeT(fi) && p.blocks[fi].op === 1 ? slid(bm(fi)) : null;
      if (faceT && !gi && !p.ghost && p.mute === 0 && D.blocks.every((b, j) => p.blocks[j].op === 1 && !shapeT(j) && slid(bm(j)))) {
        const boxAt = j => { const [x0, y0, x1, y1] = cellBox(D.blocks[j], n), u = slid(bm(j)); return [x0 + u[0], y0 + u[1], x1 + u[0], y1 + u[1]]; };
        const F = boxAt(fi), E = 1e-6;
        for (const [key, idx] of groups) {
          const i = idx[0], b = D.blocks[i];
          if (idx.length !== 1 || b.plate || b.cut || css(b.tone) !== css(D.blocks[fi].tone)) continue;
          const B = boxAt(i), u = slid(bm(i));
          if (key === faceKey && faceIn) continue; // moves with the face: already one piece
          if (B[0] < -E || B[1] < -E || B[2] > 100 + E || B[3] > 100 + E) continue;
          if (D.blocks.some((_, j) => j !== i && (() => { const O = boxAt(j); return B[0] < O[2] - E && O[0] < B[2] - E && B[1] < O[3] - E && O[1] < B[3] - E; })())) continue;
          const gap = Math.max(B[0] - F[2], F[0] - B[2], B[1] - F[3], F[1] - B[3]);
          if (gap > band + E) continue;
          toFace.push(segsD(PRIM_SEGS[b.prim], fbx[0] + (B[0] - F[0]), fbx[1] + (B[1] - F[1]), (b.w * cell) / 100, b.rot));
          groups.delete(key);
          toFaceAt.push([i, u]);
        }
      }
      const G = [...groups.entries()];
      const overOf = k => {
        const t = at(G[k][1]);
        if (!t) return [];
        const later = G.slice(k + 1).filter(([key]) => !key.startsWith('solo')).flatMap(([, idx]) => { const u = at(idx); return u ? idx.map(j => [j, [u[0] - t[0], u[1] - t[1]]]) : []; });
        const merged = faceIn && G[k][0] === faceKey ? [] : toFaceAt.map(([j, u]) => [j, [u[0] - t[0], u[1] - t[1]]]);
        return faceAt ? [...later, [fi, [faceAt[0] - t[0], faceAt[1] - t[1]]], ...merged] : [...later, ...merged];
      };
      for (const [k, [, idx]] of G.entries()) {
        const i = idx[0], b = D.blocks[i], q = p.blocks[i];
        let items;
        if (idx.length === 1 && shapeT(i)) {
          const cx = (b.c + b.w / 2) * cell, cy = (b.r + b.h / 2) * cell;
          // 1.8.2: a turning shape's plate still runs under the face where the two move together (in the plate's own path)
          const under = b.plate ? abutStrips(D, D.blocks, [i], overOf(k), [css(b.plate)], band, new Set([i]), true).map(x => x.d).join('') : '';
          items = [...(b.plate ? [{ k: 'path', d: plateD(b, n) + under, fill: css(b.plate) }] : []),
            { k: 'g', m: shapeM(cx, cy, q), op: q.shOp, items: [{ k: 'path', d: blockD(b, n), fill: css(b.tone) }] }];
        } else items = inkGroups(D, D.blocks, new Set(idx), null, { band, holes: !gi, over: overOf(k), edge: crop === 'pad' ? slid(bm(i)) : null }).map(x => { const face = idx.includes(fi) && x.d.includes(blockD(D.blocks[fi], n)); return { k: 'path', d: x.d + (face ? toFace.join('') : ''), fill: x.fill, ...(face ? { face: true } : {}), ...(x.onPlate ? { onPlate: true } : {}) }; }).concat(gi ? holes(idx) : []); // 1.8.2: only the x-ray still draws cutouts as shapes on plates
        const off = crop === 'pad' && q.op === 1 && !(idx.length === 1 && shapeT(i)) ? slid(bm(i)) : null;
        if (off && (off[0] || off[1])) {
          // 1.8.2 pad, a group pushed across the tile's edge (the part): a colour path with only the ground under it is cut
          // to the tile, so no edge of it lies just outside the rounded corner, in the frame's own pixels (WebKit showed a
          // cutout's plate there). A shape on a plate is not cut: the plate under it would show at the cut.
          const m = bm(i);
          let run = null;
          for (const it of items) {
            if (it.k === 'path' && !it.onPlate && !it.hole) { tile.push({ k: 'g', m: M0, op: 1, clip: true, items: [{ k: 'g', m, op: 1, items: [it] }] }); run = null; }
            else if (run) run.items.push(it);
            else tile.push(run = { k: 'g', m, op: 1, items: [it] });
          }
        } else tile.push({ k: 'g', m: bm(i), op: q.op, items });
      }
      const fb = D.blocks[fi], q = p.blocks[fi], mute = { k: 'rect', x: -10, y: -10, w: 120, h: 120, fill: muteFill, op: p.mute, mute: true };
      const faceShape = { k: 'g', m: shapeM((fb.c + fb.w / 2) * cell, (fb.r + fb.h / 2) * cell, q), op: q.shOp, items: [{ k: 'path', d: blockD(fb, n) + (faceIn ? '' : toFace.join('')), fill: css(fb.tone), face: true }] };
      if (p.ghost) tile.push(...(faceIn ? [] : [{ k: 'g', m: bm(fi), op: q.op, items: [faceShape] }]), mute, { k: 'g', m: bm(fi), op: 1, items: [eyeItems(g, size, p, false, scheme, speech)] });
      else tile.push(mute, { k: 'g', m: bm(fi), op: q.op, items: [...(faceIn ? [] : [faceShape]), eyeItems(g, size, p, false, scheme, speech)] });
    }
  }
  const T = p.tile;
  let items = [];
  if (opts.backdrop && crop === 'tile') items.push({ k: 'rect', x: 0, y: 0, w: 100, h: 100, fill: PAGE[scheme] });
  const tm = about(50, 50, T.dx * 100, T.dy * 100, T.rot, T.sc), TM = T.m ? mul(T.m, tm) : tm;
  // 1.7.3 (audit P1-4): the WebKit hairline under a tile transform was a cutout's hole edge (the hole
  // shares its plate's edge); while the tile moves, holes are filled in the ground colour on top (see
  // `holes` above). A per-piece seal stroke was tried and dropped: it bleeds a light line into neighbours.
  // 1.8 bleed: the corner clip is off, so the ground and blocks run edge to edge.
  // 1.8.2 pad: no clip. A clip anti-aliases every piece it cuts (ground, blocks, slot, mute) on the same rounded edge,
  // and the pieces under the top one showed through as a hairline on the margin; the margin is drawn as one frame
  // over the tile instead (the canvas less the rounded tile, in the backdrop's colour), so that edge is drawn once.
  items.push({ k: 'g', m: TM, op: 1, clip: crop === 'tile', items: tile });
  const back = backdropFill(P, muteFill, p.mute);
  const cutsD = frameCuts ? [...frameCuts].map(i => { const b = D.blocks[i], [x0, y0, x1] = cellBox(b, n), r = ((x1 - x0) / 2) * (b.prim === 'dot' ? 0.46 : 1); return segsD(CIRCLE_CCW(0, 0, r), (x0 + x1) / 2, (y0 + (x1 - x0) / 2), 1); }).join('') : '';
  if (crop === 'pad') items.push({ k: 'g', m: TM, op: 1, items: [{ k: 'path', d: FRAME_D + cutsD, fill: back, frame: true }] });
  // toy (1.6): confetti mini-blocks in the buddy's own palette, over the tile and unclipped.
  // Each is { x, y, s, rot, prim, fill, op } in tile units (prim defaults to a square); the caller caps and times them.
  const cf = opts.toy && opts.toy.confetti;
  if (cf && cf.length) items.push({ k: 'g', m: M0, op: 1, confetti: true, items: cf.map(c => ({ k: 'g', m: about(0, 0, c.x * 100, c.y * 100, c.rot || 0), op: c.op ?? 1,
    items: [{ k: 'path', d: segsD(PRIM_SEGS[c.prim] || PRIM_SEGS.square, -c.s * 50, -c.s * 50, c.s), fill: c.fill, confetti: true }] })) });
  // 1.8 crops (AVATAR-URLS.md): pad and bleed are opaque, on a backdrop of the buddy's own ground colour.
  // pad: the whole (clipped) tile at PAD of the canvas, centred. bleed: under the unclipped tile, so a pose
  // that scales or tilts the tile (offline, curious) still leaves no transparent pixel.
  if (crop !== 'tile') {
    // offline: the backdrop takes the same mute as the tile's ground, so the whole square desaturates as one (1.8.2: one
    // opaque colour, the mute already composited, so the pad frame over the tile matches it exactly)
    const bd = [{ k: 'rect', x: 0, y: 0, w: 100, h: 100, fill: back, backdrop: crop }];
    items = crop === 'pad' ? [...bd, { k: 'g', m: about(50, 50, 0, 0, 0, PAD), op: 1, pad: true, items }] : [...bd, ...items];
  }
  return { size: outer, scheme, crop, items, pose: p, meta };
}

/* ---------------------------------------------------------------- SVG and canvas backends */

const mStr = m => `matrix(${m.map(r3).join(' ')})`;
function svgItems(items, id) {
  return items.map(x => {
    const op = x.op != null && x.op !== 1 ? ` opacity="${r3(x.op)}"` : '';
    if (x.k === 'g') {
      if (x.op === 0) return '';
      const tf = isId(x.m) ? '' : ` transform="${mStr(x.m)}"`;
      const inner = svgItems(x.items, id);
      return x.clip ? `<g${tf}${op}><g clip-path="url(#${id}c)">${inner}</g></g>` : (tf || op ? `<g${tf}${op}>${inner}</g>` : inner);
    }
    if (x.op === 0) return '';
    if (x.k === 'path') return `<path${x.hole ? ' data-hole=""' : ''}${x.mouth ? ` data-mouth="${x.mouth}"` : ''} d="${x.d}" fill="${x.confetti ? xmlAttr(x.fill) : x.fill}"${x.seal ? ` stroke="${x.fill}" stroke-width="${x.seal}" stroke-linejoin="round"` : ''}${op}/>`;
    if (x.k === 'rect') return `<rect x="${r2(x.x)}" y="${r2(x.y)}" width="${r2(x.w)}" height="${r2(x.h)}"${x.rx ? ` rx="${r2(x.rx)}"` : ''} fill="${x.fill}"${op}/>`;
    if (x.k === 'stroke') return `<path d="${x.d}" fill="none" stroke="${x.stroke}" stroke-width="${x.sw}" stroke-linecap="round" stroke-linejoin="round"${x.eyes ? ` data-eyes="${x.eyes}"` : ''}/>`;
    if (x.k === 'eye') {
      const tf = isId(x.m) ? '' : ` transform="${mStr(x.m)}"`;
      return x.round
        ? `<circle data-eye="${x.side}" cx="${r2(x.cx)}" cy="${r2(x.cy)}" r="${r2(x.w / 2)}" fill="${x.fill}"${tf}/>`
        : `<rect data-eye="${x.side}" x="${r2(x.cx - x.w / 2)}" y="${r2(x.cy - x.h / 2)}" width="${r2(x.w)}" height="${r2(x.h)}" rx="${r2(Math.min(x.w, x.h) / 2)}" fill="${x.fill}"${tf}/>`;
    }
    return '';
  }).join('');
}
/** What each expression is called, for aria-label and <title>. */
export const SHOWN_LABEL = { idle: 'idle', thinking: 'thinking', working: 'working', speaking: 'speaking', 'needs-you': 'needs you', error: 'error', offline: 'offline', glad: 'glad', curious: 'curious', sheepish: 'sheepish', celebrate: 'celebrating' };
const isNeutralPose = (p, D) => JSON.stringify(p) === JSON.stringify(neutral(D));

/* ---------------------------------------------------------------- 1.8: crops and export stills */

/**
 * The crop variants (AVATAR-URLS.md §2), for render(), frame() and draw() as opts.crop:
 *   tile   the native tile: the 19% rounded square, transparent corners (the default; unchanged from 1.7)
 *   pad    the whole tile at PAD (74%) of the canvas, centred on the buddy's own ground colour, opaque: a circle
 *          crop shows the whole tile and reads as one solid disc (a 19% rounded square fits a circle at <= 79.6%)
 *   bleed  the tile with its corner clip off, edge to edge, opaque, for hosts that apply their own mask
 */
export const CROPS = ['tile', 'pad', 'bleed'];
export const PAD = 0.74;
/** Every mode a file can show, in AVATAR-URLS.md order: the 7 states, then the 3 moods. idle is the default. */
export const MODES = [...STATES, ...MOODS];
/**
 * A still's moment on the expression clock (ms). After every on-set gesture (curious sway 400, sheepish dip 420,
 * glad hop 500) and before the earliest blink (blinkOffset >= 1000), so no still ever catches a blink or a glance.
 */
export const STILL_T = 600;
/**
 * The good still of a mode (frame 0 of its export): the mode's held pose, as a list shows it (nothing loops, so
 * thinking holds its turned idea, working its slid puzzle, speaking (1.10) its closed mouth line). idle is eyes open, gaze
 * centred: exactly the 1.3 still. Pass to render() / frame() / draw() with size, crop and scheme.
 * rest: true (1.8 sign-off): the face and banner on the REST-POSE body: no tilt (curious), no shrink
 * (offline), no grow (speaking), no shake or slip (error). The seam still parts for a banner, and working's puzzle
 * still holds its slid block (both stay inside the tile). The live toy never sets rest.
 */
export function stillOptions(mode = 'idle') {
  if (!MODES.includes(mode)) throw new Error(`stillOptions: unknown mode ${mode}`);
  return { ...(MOODS.includes(mode) ? { state: 'idle', mood: mode } : { state: mode }), t: STILL_T, list: true, motion: 'full', rest: true };
}

/**
 * render(g, opts) -> SVG string. With no state, mood, event or time it is the 1.3 still,
 * byte for byte. Art mode (art: true) is a print and ignores state.
 */
export function render(g, opt = {}) {
  if (opt.art) return renderArt(g, opt);
  const F = frame(g, opt);
  if (F.crop === 'tile' && isNeutralPose(F.pose, g.derived) && !(opt.toy && opt.toy.confetti && opt.toy.confetti.length)) return renderStill(g, opt);
  const id = uid(g, `s${F.size}`), label = SHOWN_LABEL[F.meta.shown] || F.meta.shown;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${F.size}" height="${F.size}" style="overflow:visible" role="img" aria-label="${ariaLabel(g)}, ${label}" data-state="${F.meta.state}" data-shown="${F.meta.shown}">`
    + `<title>${label}</title><defs><clipPath id="${id}c"><rect width="100" height="100" rx="${TILE_RADIUS * 100}"/></clipPath></defs>`
    + svgItems(F.items, id) + '</svg>';
}

// Canvas: replays the display list. Paths use M L Q C A Z with absolute coordinates.
function tracePath(ctx, d) {
  const tok = d.match(/[MLQCAZ]|-?\d*\.?\d+(?:e-?\d+)?/g) || [];
  let i = 0, x = 0, y = 0, sx = 0, sy = 0, cmd = '';
  const num = () => +tok[i++];
  ctx.beginPath();
  while (i < tok.length) {
    if (/[MLQCAZ]/.test(tok[i])) cmd = tok[i++];
    if (cmd === 'M') { x = num(); y = num(); sx = x; sy = y; ctx.moveTo(x, y); cmd = 'L'; }
    else if (cmd === 'L') { x = num(); y = num(); ctx.lineTo(x, y); }
    else if (cmd === 'Q') { const a = num(), b = num(); x = num(); y = num(); ctx.quadraticCurveTo(a, b, x, y); }
    else if (cmd === 'C') { const a = num(), b = num(), c = num(), e = num(); x = num(); y = num(); ctx.bezierCurveTo(a, b, c, e, x, y); }
    else if (cmd === 'A') {
      // circular arc (rx = ry, no x-rotation): endpoint to centre form
      const r = num(); num(); num(); const large = num(), sweep = num(), x2 = num(), y2 = num();
      const mx = (x - x2) / 2, my = (y - y2) / 2, dd = mx * mx + my * my, rr = Math.max(r, Math.sqrt(dd));
      const k = Math.sqrt(Math.max(0, rr * rr - dd) / (dd || 1)) * (large === sweep ? -1 : 1);
      const cx = (x + x2) / 2 + k * my, cy = (y + y2) / 2 - k * mx;
      ctx.arc(cx, cy, rr, Math.atan2(y - cy, x - cx), Math.atan2(y2 - cy, x2 - cx), !sweep);
      x = x2; y = y2;
    } else if (cmd === 'Z') { ctx.closePath(); x = sx; y = sy; cmd = ''; }
    else i++;
  }
}
function drawItems(ctx, items) {
  for (const x of items) {
    if (x.op === 0) continue;
    ctx.save();
    if (x.op != null) ctx.globalAlpha *= x.op;
    if (x.k === 'g') {
      ctx.transform(...x.m);
      if (x.clip) { tracePath(ctx, TILE_D); ctx.clip(); }
      drawItems(ctx, x.items);
    } else if (x.k === 'path') { tracePath(ctx, x.d); ctx.fillStyle = x.fill; ctx.fill(); if (x.seal) { ctx.strokeStyle = x.fill; ctx.lineWidth = x.seal; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(); } }
    else if (x.k === 'rect') {
      const r = x.rx || 0;
      tracePath(ctx, r ? `M${x.x + r} ${x.y}L${x.x + x.w - r} ${x.y}A${r} ${r} 0 0 1 ${x.x + x.w} ${x.y + r}L${x.x + x.w} ${x.y + x.h - r}A${r} ${r} 0 0 1 ${x.x + x.w - r} ${x.y + x.h}L${x.x + r} ${x.y + x.h}A${r} ${r} 0 0 1 ${x.x} ${x.y + x.h - r}L${x.x} ${x.y + r}A${r} ${r} 0 0 1 ${x.x + r} ${x.y}Z` : `M${x.x} ${x.y}L${x.x + x.w} ${x.y}L${x.x + x.w} ${x.y + x.h}L${x.x} ${x.y + x.h}Z`);
      ctx.fillStyle = x.fill; ctx.fill();
    } else if (x.k === 'stroke') { tracePath(ctx, x.d); ctx.strokeStyle = x.stroke; ctx.lineWidth = x.sw; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(); }
    else if (x.k === 'eye') {
      ctx.transform(...x.m);
      const r = Math.min(x.w, x.h) / 2, L = x.cx - x.w / 2, T = x.cy - x.h / 2, R = L + x.w, B = T + x.h; // a stadium
      tracePath(ctx, x.round ? segsD(CIRCLE(x.cx, x.cy, r), 0, 0, 1) : `M${L + r} ${T}L${R - r} ${T}A${r} ${r} 0 0 1 ${R} ${T + r}L${R} ${B - r}A${r} ${r} 0 0 1 ${R - r} ${B}L${L + r} ${B}A${r} ${r} 0 0 1 ${L} ${B - r}L${L} ${T + r}A${r} ${r} 0 0 1 ${L + r} ${T}Z`);
      ctx.fillStyle = x.fill; ctx.fill();
    }
    ctx.restore();
  }
}
/** draw(ctx, g, opts): the frame at opts.t, drawn into ctx at (0, 0) and opts.size pixels square. */
export function draw(ctx, g, opts = {}) {
  const F = frame(g, opts);
  ctx.save();
  ctx.scale(F.size / 100, F.size / 100);
  drawItems(ctx, F.items);
  ctx.restore();
  return F.meta;
}
