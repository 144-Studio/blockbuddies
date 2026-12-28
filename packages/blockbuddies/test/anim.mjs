// Block Buddies 1.9 animated loops: the loop of every mode, its frames, and the gates every frame set must pass.
// Spec: designer, collection/04-animated-loops.md (2026-10-22). Drawing: render-anim.js (bb-render 1.8.0 + the
// additive opts.anim hook) through bb-raster 1.1.0, the same path as the 1.8.1 stills, so frame 0 IS the still.
// Rev 4: speaking alone is drawn by renderer 1.10.0 (render.js + mouth.js, the mouths), through the same bb-raster;
// its frame 0 is 1.10's speaking still (the closed personality line). The other nine modes are untouched.
//
//   loopPose(mode)            the hook for draw(): (still pose, ctx) -> pose at T seconds
//   frames(g, crop, size, fps) [{ T, rgba }] for one 3.0 s loop (75 frames at 25 fps, 90 at 30 fps)
//   gates: frame0Gate, loopGate, flashGate, seamGate
//
// Rules from the spec, as code:
// - every loop is LOOP_S = 3.0 s; the pose at T = 0 and outside each gesture is the 1.8.1 still, untouched (the hook
//   returns the still pose object itself), so frame 0 and the rest frames are pixel-identical to the still;
// - one gesture per mode, rest on both sides, timings exactly as the table;
// - motion uses the renderer's own curves (ANIM_INTERNALS: EASE_OUT, EASE_SWAY, EASE_SLIDE, speakAt, workAt, the
//   statePose rig, blinkOpen's cubic close and open). Each mode's legs use that mode's own renderer curve:
//     idle      blinkOpen's shape (close cubic ease-in with its 2:1 close:hold, open cubic ease-out)
//     thinking  the 1.7.3 card flip (EASE_SWAY, edge-on at the midpoint, a quarter-turn while edge-on), out and back
//     working   the list slide (EASE_SLIDE), out and back, twice
//     speaking  (1.9.0 rev 4) NOT a hook on 1.8.0: drawn by renderer 1.10.0 (render.js + mouth.js) itself, its own
//               babble loop (seed `${hash}:loop`, two phrases at 0.20-1.20 and 1.60-2.60 s, the seeded viseme
//               sequencer), so frame 0 is 1.10's speaking still (the closed personality line). See speakOptions().
//     needs-you the 12 s re-nudge's shape played once, at 25% (1 - 0.25 sin; the renderer's is 60%): designer sign-off
//               2026-10-22 (rev 3), so the "?" stays readable through the nudge (glyphGate)
//     error     the full error pose (slip + crooked blocks, statePose rest: false), in and out on EASE_OUT (the
//               renderer's change ease); the last 2% of the settle snaps home (under 0.5 px)
//     offline   scale 1 -> 0.985 -> 1 on a sine over the whole loop (the spec's own curve), redrawn every 3rd frame
//     glad      the on-set hop (-4% sin(pi EASE_OUT)), stretched to the spec's window
//     curious   the on-set sway (EASE_SWAY to 6 deg and 0.92), in and back
//     sheepish  the dip to 0.96 on EASE_OUT, in and back

import { draw as draw18, frame as frame18, stillOptions, MODES, ANIM_INTERNALS as I } from './render-anim.js';
import * as R10 from '../src/render.js';
import { mouthStyle, sequence, LOOP_MS, LOOP_WINDOWS } from '../src/mouth.js';
import { Raster } from './raster.js';
import { pixels as pixels18 } from './export.mjs';
import { seams } from './seam-check.mjs';

export const ANIM_VERSION = '1.9.0';
export const LOOP_S = 3.0;
export const FPS = { gif: 25, video: 30 };
export { MODES };

/** The renderer that draws each mode's loop: speaking is renderer 1.10.0 (mouths), every other mode 1.8.0 + the hook. */
export const SPEAK_RENDERER = R10.RENDERER_VERSION;
const isSpeak = mode => mode === 'speaking';
/** draw(ctx, g, opts) / frame(g, opts) for a mode. */
export const draw = (ctx, g, o, mode) => (isSpeak(mode) ? R10.draw(ctx, g, o) : draw18(ctx, g, o));
export const frame = (g, o, mode) => (isSpeak(mode) ? R10.frame(g, o) : frame18(g, o));
/** 1.10's speaking still, drawn as pixels() in export.mjs draws the others. */
function speakingPixels(g, crop, px) {
  const c = new Raster(px, px);
  R10.draw(c, g, { size: px, crop, scheme: 'light', ...R10.stillOptions('speaking') });
  return c.rgba();
}
/** A mode's still pixels at a crop and size: frame 0 of its loop. speaking: 1.10's speaking still (the closed line). */
export const stillPixels = (g, crop, mode, px) => (isSpeak(mode) ? speakingPixels(g, crop, px) : pixels18(g, crop, mode, px));

/**
 * The speaking loop (rev 4): renderer 1.10.0's own speaking state at t = T s, with no utterance given, so it plays the
 * buddy's babble loop (seed `${hash}:loop`, LOOP_MS 3000, LOOP_WINDOWS [200,1200] and [1600,2600] ms) through the
 * seeded viseme sequencer: stressed-only 3% face bounce (a buddy with no room for a mouth: 1.5% on every syllable), one
 * ink colour, O/U a ring, the sequencer's own phrase-boundary blinks. At T = 0 nothing has started, so the frame is the
 * speaking still (the closed personality line) pixel for pixel. motion 'active-only' drops the renderer's idle blinks
 * (seeded on a period that isn't 3 s, so they would break the loop); the sequencer's blinks stay. At the export sizes
 * (pad 128 draws its tile at 95 px) the small rig (<= 36 px) never applies; render.js applies it by size wherever it does.
 */
export function speakOptions(T, px, crop) {
  return { size: px, crop, scheme: 'light', state: 'speaking', t: T * 1000, motion: 'active-only' };
}
/** The renderer's sequencer leads each phrase's first key by 50 ms and releases 70 ms after it (mouth.js sequence keys). */
export const SPEAK_LEAD = 0.05, SPEAK_TAIL = 0.07;
/**
 * The span (s) in which a buddy's speaking loop can move: from the first phrase's lead-in to the later of the last
 * phrase's release and the end of its last blink (a blink can land just after the second phrase). Rest on both sides.
 */
export function speakSpan(g) {
  const S = mouthStyle(g.hash), q = sequence({ seed: `${g.hash}:loop`, ms: LOOP_MS, windows: LOOP_WINDOWS, tempo: S.tempo, expr: S.expr, blinkMs: R10.BLINK_MS });
  const a = q.phrases[0].t0 / 1000 - SPEAK_LEAD, z = Math.max(q.phrases.at(-1).t1 / 1000 + SPEAK_TAIL, ...q.blinks.map(b => (b + R10.BLINK_MS) / 1000));
  return [Math.round(a * 1000) / 1000, Math.round(z * 1000) / 1000];
}

const seg = (T, a, b) => Math.min(1, Math.max(0, (T - a) / (b - a)));
const inside = (T, a, b) => T > a && T < b;
const lerp = (a, b, u) => a + (b - a) * u;

/** Every mode's gesture windows (s), straight from the spec's table. Tests read them. */
export const TIMING = {
  idle: { close: [1.0, 1.12], open: [1.12, 1.28] },
  thinking: { out: [0.3, 1.0], back: [1.9, 2.6] },
  working: { beats: [[0.25, 0.85], [1.75, 2.35]] },
  speaking: { phrases: [[0.2, 1.2], [1.6, 2.6]] },
  'needs-you': { nudge: [1.0, 1.6] },
  error: { jolt: [0.2, 0.45], settle: [2.55, 3.0] },
  offline: { breath: [0, 3.0] },
  glad: { lift: [0.3, 0.95] },
  curious: { in: [0.2, 0.6], out: [2.4, 2.8] },
  sheepish: { fold: [0.2, 0.5], unfold: [2.5, 2.8] },
};
/** The tunable sizes of each gesture (renderer values unless the spec names its own). */
/**
 * offline's breath is redrawn on every BREATH_HOLD-th frame (0.1 s at 30 fps, 0.12 s at 25): at 512 its edge moves under
 * 0.3 px a step, so it still reads as one smooth breath, and its tile WebP fits 300 KB (every frame different did not).
 */
export const BREATH_HOLD = 3;
/** error's jolt and settle start and finish at this share of the full slip (see loopPose). */
export const ERROR_SNAP = 0.02;
export const AMOUNT = { thinkLookUp: 0.025, workBeat: 0.4, offlineDip: 0.015, gladLift: 0.04, curiousDeg: 6, curiousSc: 0.92, sheepish: 0.96, nudge: 0.25 };

/** The hook for one mode at T seconds: gets the still pose (the 1.8.1 still's) and returns the pose to draw. */
export function loopPose(mode, T) {
  const W = TIMING[mode];
  return (p, ctx) => {
    const { g, R, Bh } = ctx, D = g.derived;
    if (mode === 'idle') {
      if (!inside(T, W.close[0], W.open[1])) return p;
      // blinkOpen's shape at the spec's timing: close (cubic ease-in) 2/3 of the close window, then hold; open cubic ease-out
      const c = (W.close[1] - W.close[0]) * (2 / 3);
      const y = T < W.close[0] + c ? 1 - ((T - W.close[0]) / c) ** 3 : T < W.open[0] ? 0 : 1 - (1 - seg(T, W.open[0], W.open[1])) ** 3;
      p.blinkY = [p.blinkY[0] * y, p.blinkY[1] * y];
      return p;
    }
    if (mode === 'thinking') {
      const leg = inside(T, W.out[0], W.out[1]) ? 'out' : inside(T, W.back[0], W.back[1]) ? 'back' : T >= W.out[1] && T <= W.back[0] ? 'held' : null;
      if (!leg) return p;
      const v = leg === 'held' ? 1 : I.EASE_SWAY(seg(T, ...W[leg])), w = leg === 'back' ? 1 - v : v; // w: how far out (0 rest, 1 out)
      const q = D.blocks[D.think] ? p.blocks[D.think] : null;
      if (q && leg !== 'held') { q.shRot += 90 * (leg === 'out' ? (v >= 0.5 ? 1 : 0) : (v >= 0.5 ? 0 : 1)); q.shSx = Math.abs(Math.cos(Math.PI * v)); }
      else if (q) q.shRot += 90;
      p.look = [p.look[0], p.look[1] - AMOUNT.thinkLookUp * w];
      return p;
    }
    if (mode === 'working') {
      const b = W.beats.find(([a, z]) => inside(T, a, z));
      if (!b) return p;
      const u = seg(T, ...b), s0 = 0.35; // the list still holds its slide at step 0.35 (pose(): k + 0.35)
      const s = s0 + AMOUNT.workBeat * (u < 0.4 ? I.EASE_SLIDE(u / 0.4) : 1 - I.EASE_SLIDE((u - 0.4) / 0.6));
      I.workAt(R, D, s).forEach(([dx, dy], i) => { p.blocks[i].dx = dx; p.blocks[i].dy = dy; });
      return p;
    }
    if (mode === 'speaking') throw new Error('anim: speaking is drawn by renderer 1.10 (speakOptions), not a 1.8.0 hook');
    if (mode === 'needs-you') {
      if (!inside(T, ...W.nudge)) return p;
      const f = 1 - AMOUNT.nudge * Math.sin(Math.PI * seg(T, ...W.nudge)); // pose()'s re-nudge shape, once, at AMOUNT.nudge
      p.gL = [p.gL[0] * f, 0]; p.gR = [p.gR[0] * f, 0]; p.blocks.forEach(b => { b.dx *= f; });
      return p;
    }
    if (mode === 'error') {
      const u = inside(T, ...W.jolt) ? I.EASE_OUT(seg(T, ...W.jolt)) : T >= W.jolt[1] && T <= W.settle[0] ? 1 : inside(T, ...W.settle) ? 1 - I.EASE_OUT(seg(T, ...W.settle)) : 0;
      // under 2% of the slip (< 0.5 px at 512) it snaps home: the last hair of a closing gap is thinner than one of
      // the raster's 16 sub-scanlines, which would draw it as a faint line for a frame
      if (u < ERROR_SNAP) return p;
      const full = I.statePose(g, R, 'error', ctx.mini, false, ctx.size, false); // slip, crooked, dazed
      return I.lerpPose(p, full, u);
    }
    if (mode === 'offline') {
      if (!inside(T, ...W.breath)) return p;
      p.tile.sc *= 1 - AMOUNT.offlineDip * (1 - Math.cos((2 * Math.PI * T) / LOOP_S)) / 2;
      return p;
    }
    if (mode === 'glad') {
      if (!inside(T, ...W.lift)) return p;
      p.tile.dy += -AMOUNT.gladLift * Math.sin(Math.PI * I.EASE_OUT(seg(T, ...W.lift)));
      return p;
    }
    if (mode === 'curious') {
      const u = inside(T, ...W.in) ? I.EASE_SWAY(seg(T, ...W.in)) : T >= W.in[1] && T <= W.out[0] ? 1 : inside(T, ...W.out) ? 1 - I.EASE_SWAY(seg(T, ...W.out)) : 0;
      if (u <= 0) return p;
      const side = R.gazeSide || (R.fa[0] < 0.5 ? -1 : Bh.side); // moodPose()'s side
      p.tile.rot = AMOUNT.curiousDeg * side * u; p.tile.sc = lerp(1, AMOUNT.curiousSc, u);
      return p;
    }
    if (mode === 'sheepish') {
      const u = inside(T, ...W.fold) ? I.EASE_OUT(seg(T, ...W.fold)) : T >= W.fold[1] && T <= W.unfold[0] ? 1 : inside(T, ...W.unfold) ? 1 - I.EASE_OUT(seg(T, ...W.unfold)) : 0;
      if (u <= 0) return p;
      p.tile.sc *= lerp(1, AMOUNT.sheepish, u);
      return p;
    }
    throw new Error(`anim: no loop for ${mode}`);
  };
}

/** draw() options for a mode at T seconds: the 1.8.1 still's options plus the loop hook. */
export function frameOptions(mode, T, px, crop, fps) {
  if (isSpeak(mode)) return speakOptions(T, px, crop);
  if (mode === 'offline' && fps) T = (Math.floor(Math.round(T * fps) / BREATH_HOLD) * BREATH_HOLD) / fps;
  return { size: px, crop, scheme: 'light', ...stillOptions(mode), anim: loopPose(mode, T) };
}

/** The frame times of one loop at fps: n = LOOP_S * fps frames, T = i / fps. */
export const times = fps => Array.from({ length: Math.round(LOOP_S * fps) }, (_, i) => i / fps);

/**
 * The RGBA frames of one loop: [{ T, rgba }]. Frames whose display list is identical share one raster (the rest
 * frames between gestures), so they are byte-identical too.
 */
export function frames(g, mode, crop, px, fps) {
  const cache = new Map();
  return times(fps).map(T => {
    const o = frameOptions(mode, T, px, crop, fps), key = JSON.stringify(frame(g, o, mode).items);
    let rgba = cache.get(key);
    if (!rgba) { const c = new Raster(px, px); draw(c, g, o, mode); rgba = c.rgba(); cache.set(key, rgba); }
    return { T, rgba };
  });
}

/* ---------------------------------------------------------------- gates */

const eq = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
/** Pixels that differ (any channel) between two RGBA buffers. */
export function diffCount(a, b) { let n = 0; for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) n++; return n; }

/** Frame 0 vs the mode's still (1.8.1 export.mjs pixels(); speaking: 1.10's speaking still): { ok, diff }. diff must be 0. */
export function frame0Gate(g, mode, crop, px, F) {
  const still = stillPixels(g, crop, mode, px), diff = diffCount(F[0].rgba, still);
  return { ok: diff === 0, diff };
}

/** Step size between frames: mean absolute channel difference (0..255). */
export function step(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; }
/** Seamless: the step from the last frame to frame 0 is no bigger than the largest neighbouring step. */
export function loopGate(F) {
  let max = 0;
  for (let i = 0; i + 1 < F.length; i++) max = Math.max(max, step(F[i].rgba, F[i + 1].rgba));
  const wrap = step(F[F.length - 1].rgba, F[0].rgba);
  return { ok: wrap <= max + 1e-12, wrap, max };
}

/** sRGB 8-bit -> relative luminance (WCAG). */
const LIN = Array.from({ length: 256 }, (_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const lum = (px, i, bg) => {
  const a = px[i + 3] / 255, ch = k => LIN[Math.round(px[i + k] * a + bg * (1 - a))];
  return 0.2126 * ch(0) + 0.7152 * ch(1) + 0.0722 * ch(2);
};
/**
 * No flashing (spec: at most 1 luminance change over 10% of the area per second, inside WCAG 2.3.1). Per pixel, a
 * "change" is a move of relative luminance by >= 0.1 (WCAG's 10%) in one direction (a run of frames that keeps going
 * one way counts once; wobble under 0.1 never counts). WCAG's flash is a PAIR of opposing changes, so the gate reads
 * the spec as "at most one flash per second": in every 1 s window, the share of pixels that make 3 or more changes
 * (more than one there-and-back) must be <= 10%. The loop plays forever, so it is checked on the loop played twice
 * (a gesture near the end and the next loop's gesture near the start share a window). `strict` also reports the
 * literal reading (2 or more changes, i.e. any there-and-back inside 1 s) so the designer can see it; it is not gated.
 * Alpha frames are checked over each page in `pages` (0..255 grey). Every `stride`-th pixel is sampled.
 * { ok, worst, strict }.
 */
export function flashGate(F, fps, { stride = 1, pages = [255] } = {}) {
  const n = F.length, win = Math.round(fps), N = F[0].rgba.length / 4;
  let worst = 0, strict = 0;
  for (const bg of pages) {
    const idx = []; for (let k = 0; k < N; k += stride) idx.push(k);
    const f2 = new Uint32Array(2 * n), f3 = new Uint32Array(2 * n);
    const L = new Float64Array(2 * n);
    for (const k of idx) {
      for (let f = 0; f < 2 * n; f++) L[f] = lum(F[f % n].rgba, k * 4, bg);
      let ref = L[0], dir = 0; const ev = [];
      for (let f = 1; f < 2 * n; f++) {
        const d = L[f] - ref;
        if (dir === 0) { if (Math.abs(d) >= 0.1) { dir = Math.sign(d); ev.push(f); ref = L[f]; } }
        else if (Math.sign(d) === dir) ref = L[f]; // still going the same way: the same change
        else if (Math.abs(d) >= 0.1) { dir = -dir; ev.push(f); ref = L[f]; }
      }
      if (ev.length < 2) continue;
      for (let s = 0; s + win <= 2 * n; s++) { let c = 0; for (const e of ev) if (e >= s && e < s + win) c++; if (c >= 2) f2[s]++; if (c >= 3) f3[s]++; }
    }
    for (let s = 0; s < 2 * n; s++) { worst = Math.max(worst, f3[s] / idx.length); strict = Math.max(strict, f2[s] / idx.length); }
  }
  return { ok: worst <= 0.1, worst, strict };
}

/** Supersampling of the seam gate's reference render, and how far (levels) a pixel may sit from it. */
export const REF_SCALE = 4, REF_TOL = 3;
/** The frame at T drawn at REF_SCALE x the pixels with the SAME geometry (same size option), box-filtered back to px. */
export function reference(g, mode, crop, px, fps, T) {
  const k = REF_SCALE, c = new Raster(px * k, px * k);
  c.scale(k, k); draw(c, g, frameOptions(mode, T, px, crop, fps), mode);
  const hi = c.rgba(), out = new Uint8Array(px * px * 4);
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    let r = 0, gg = 0, b = 0, a = 0;
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) { const q = ((y * k + j) * px * k + x * k + i) * 4, al = hi[q + 3]; r += hi[q] * al; gg += hi[q + 1] * al; b += hi[q + 2] * al; a += al; }
    const o = (y * px + x) * 4;
    if (a) { out[o] = Math.round(r / a); out[o + 1] = Math.round(gg / a); out[o + 2] = Math.round(b / a); }
    out[o + 3] = Math.round(a / (k * k));
  }
  return out;
}
/**
 * The 1.8.1 seam scan (seam-check.mjs: specks + lines, unchanged) on every distinct frame. Moving geometry passes
 * through moments the 1.8.1 stills never did, where a real sliver lands on a pixel row or two (the seam gap meeting the
 * rounded corner, the error slot's tab as the slip settles) and the scan flags it. So every flagged pixel is checked
 * against the same frame drawn at REF_SCALE x and box-filtered back. A real sliver is in that reference too: it departs
 * from the colour around it by at least half as much (it is smoother there: 16 sub-scanlines quantise a near-level
 * edge into a flat run at 1x). A conflation seam (a raster artefact: ~25% of the colour under a shared edge) is not
 * in the reference at all, so it stays flagged. Test: mean |pixel - reference| <= max(REF_TOL, half the mean
 * |pixel - surrounding colour|), over the run's pixels and channels. { ok, bad: [{ i, T, specks, lines, first }], explained }.
 */
export function seamGate(F, px, ref = null) {
  const bad = [], done = new Set();
  let explained = 0;
  F.forEach((f, i) => {
    if (done.has(f.rgba)) return; done.add(f.rgba);
    const s = seams(f.rgba, px, px);
    if (!s.specks.length && !s.lines.length) return;
    const R = ref ? ref(f.T) : null;
    const step = { v: [0, 1], h: [1, 0], d: [1, 1], a: [1, -1] };
    const explains = (pts, C) => {
      if (!R) return false;
      let dRef = 0, dC = 0;
      for (const [x, y] of pts) { const o = (y * px + x) * 4; for (let c = 0; c < 4; c++) { dRef += Math.abs(f.rgba[o + c] - R[o + c]); dC += Math.abs(f.rgba[o + c] - C[c]); } }
      const k = pts.length * 4;
      return dRef / k <= Math.max(REF_TOL, dC / k / 2);
    };
    const specks = s.specks.filter(q => !explains([[q.x, q.y]], q.c));
    const lines = s.lines.filter(l => !explains(Array.from({ length: l.n }, (_, j) => [l.x + step[l.dir][0] * j, l.y + step[l.dir][1] * j]), l.c));
    explained += s.specks.length - specks.length + s.lines.length - lines.length;
    if (specks.length || lines.length) bad.push({ i, T: f.T, specks: specks.length, lines: lines.length, first: lines[0] || specks[0] });
  });
  return { ok: !bad.length, bad, explained };
}
/**
 * The needs-you "?" never squeezes to a sliver: its visible width (pixel columns where the glyph shows: the frame vs
 * the same frame with the glyph shrunk to nothing) on every frame, over its width at rest. { ok, worst, at, rest }.
 */
// Designer: the "?" keeps >= 80% of its rest width. At the 25% nudge the worst of the 37 prebuilt is ~81% (Dapper
// Lesath); 35% gave 70.2%, the renderer's 60% about 48%.
export const GLYPH_MIN = 0.8;
export function glyphWidth(g, mode, crop, px, fps, T) {
  const o = frameOptions(mode, T, px, crop, fps), hook = o.anim;
  const a = new Raster(px, px); draw(a, g, o, mode);
  const b = new Raster(px, px); draw(b, g, { ...o, anim: (p, c) => { p = hook(p, c) || p; p.glyphSc = 1e-4; return p; } }, mode);
  const A = a.rgba(), B = b.rgba(), cols = new Set();
  for (let i = 0; i < A.length; i += 4) if (Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]) > 48) cols.add((i / 4) % px);
  return cols.size;
}
export function glyphGate(g, crop, px, fps, min = GLYPH_MIN) {
  const rest = glyphWidth(g, 'needs-you', crop, px, fps, 0);
  let worst = 1, at = 0;
  for (const T of times(fps)) { if (!inside(T, ...TIMING['needs-you'].nudge)) continue; const w = glyphWidth(g, 'needs-you', crop, px, fps, T) / rest; if (w < worst) { worst = w; at = T; } }
  return { ok: rest > 0 && worst >= min, worst, at, rest };
}
export { eq };
