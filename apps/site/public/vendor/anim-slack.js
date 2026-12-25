// Block Buddies Slack cut, browser-safe (bb-anim-slack 1.9.1): the /r/1.9.1 pad-speaking-128.gif for ANY genome.
// Slack custom emoji take at most 50 frames and 128 KB. This draws the 1.9.0 speaking loop (renderer 1.10's own
// babble loop, 75 ticks at 25 fps, exactly anim.mjs frames(g, 'speaking', 'pad', 128, 25)), cuts it to <= 50 held
// frames (slackCut) and encodes it with bb-gif. For the 37 prebuilt buddies the bytes equal the published
// /r/1.9.1/av/<hash>/pad-speaking-128.gif (anim-slack-test.mjs checks the sha256 of all 37).
//
// Plain ES module, no node: imports, no names list. Imports only kit modules: render.js, mouth.js, raster.js, gif.js.
//   slackGIF(genomeOrBuddy)      -> Uint8Array (GIF89a bytes); throws if a Slack cap would be broken
//   speakingFrames(g)            -> [{ T, rgba }] x 75, the 1.9.0 speaking loop at pad 128, 25 fps
//   visemeTicks(g)               -> { ticks, syllables, blinks }: ticks that must stay visible
//   slackCut(F, keepTicks)       -> { runs: [{ tick, n, rgba, keep }], merged }: <= MAX_FRAMES held frames
//   gifStats(bytes)              -> { frames, cs, trailing }: a GIF block walk
// anim-slack-1.9.1.mjs (the node /r/1.9.1 exporter, with its gates) imports all of this; this file is the one source.
import * as R10 from './render.js';
import { mouthStyle, sequence, LOOP_MS, LOOP_WINDOWS } from './mouth.js';
import { Raster } from './raster.js';
import { encodeGIF } from './gif.js';

export const ANIM_SLACK_VERSION = 'bb-anim-slack 1.9.1';
export const VER = '1.9.1', BASE = '1.9.0', MAX_FRAMES = 50, BUDGET = 128 * 1024, PX = 128, FPS = 25, TICK_CS = 4, MODE = 'speaking', CROP = 'pad';
export const LOOP_S = 3.0; // = anim.mjs LOOP_S
export const TICKS = Math.round(LOOP_S * FPS); // 75
export const FILE = `${CROP}-${MODE}-${PX}.gif`;

/** = anim.mjs speakOptions(T, px, crop): renderer 1.10's default babble loop at t = T s, idle blinks off. */
const speakOptions = (T, px, crop) => ({ size: px, crop, scheme: 'light', state: 'speaking', t: T * 1000, motion: 'active-only' });

/** The 1.9.0 speaking loop, = anim.mjs frames(g, 'speaking', crop, px, fps): identical display lists share one raster. */
export function speakingFrames(g, { px = PX, crop = CROP, fps = FPS } = {}) {
  const cache = new Map(), n = Math.round(LOOP_S * fps);
  return Array.from({ length: n }, (_, i) => {
    const T = i / fps, o = speakOptions(T, px, crop), key = JSON.stringify(R10.frame(g, o).items);
    let rgba = cache.get(key);
    if (!rgba) { const c = new Raster(px, px); R10.draw(c, g, o); rgba = c.rgba(); cache.set(key, rgba); }
    return { T, rgba };
  });
}

/** = anim.mjs step: mean absolute channel difference (0..255). */
export function step(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; }
const same = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };

/** GIF block walk (header, GCT, extensions, image descriptors): { frames: image descriptors, cs: [delays], trailing }. */
export function gifStats(b) {
  if (String.fromCharCode(...b.subarray(0, 6)) !== 'GIF89a') throw new Error('not GIF89a');
  let o = 13; const fl = b[10];
  if (fl & 0x80) o += 3 * (2 << (fl & 7));
  const skip = () => { while (b[o]) o += b[o] + 1; o++; };
  let frames = 0, pending = null; const cs = [];
  for (;;) {
    const t = b[o++];
    if (t === 0x3b) break;
    if (t === 0x21) { const l = b[o++]; if (l === 0xf9) pending = b[o + 2] | (b[o + 3] << 8); skip(); }
    else if (t === 0x2c) { const lf = b[o + 8]; o += 9; if (lf & 0x80) o += 3 * (2 << (lf & 7)); o++; skip(); frames++; cs.push(pending ?? 0); pending = null; }
    else throw new Error(`bad GIF block 0x${t.toString(16)} at ${o - 1}`);
  }
  return { frames, cs, trailing: b.length - o };
}

/** The 25 fps ticks the sequencer says must stay visible: vowel peaks, closures, blink holds. */
export function visemeTicks(g) {
  const S = mouthStyle(g.hash), q = sequence({ seed: `${g.hash}:loop`, ms: LOOP_MS, windows: LOOP_WINDOWS, tempo: S.tempo, expr: S.expr, blinkMs: R10.BLINK_MS });
  const at = ms => Math.min(Math.round(LOOP_S * FPS) - 1, Math.max(0, Math.round((ms / 1000) * FPS)));
  const ticks = new Set();
  for (const s of q.syllables) {
    const d = s.t1 - s.t0;
    ticks.add(at(s.t0 + 0.55 * d)); // the vowel: keys at 0.42 d (0.6 d after an onset) and 0.68 d
    if (s.onset) ticks.add(at(s.t0 + (4 + Math.min(35, 0.22 * d)) / 2));
  }
  for (const b of q.blinks) ticks.add(at(b + R10.BLINK_MS / 2));
  return { ticks: [...ticks].sort((a, b) => a - b), syllables: q.syllables.length, blinks: q.blinks.length };
}

/** 75 ticks -> <= MAX_FRAMES held frames [{ tick, n, rgba, keep }]. */
export function slackCut(F, keepTicks) {
  let runs = [];
  F.forEach((f, i) => { const r = runs.at(-1); if (r && same(r.rgba, f.rgba)) r.n++; else runs.push({ tick: i, n: 1, rgba: f.rgba }); });
  const runOf = t => runs.findIndex(r => t >= r.tick && t < r.tick + r.n);
  const keep = new Set([0, ...keepTicks.map(runOf)]);
  runs.forEach((r, i) => { r.keep = keep.has(i); });
  if (runs.filter(r => r.keep).length > MAX_FRAMES) throw new Error(`${runs.filter(r => r.keep).length} protected frames > ${MAX_FRAMES}`);
  const merged = runs.length;
  while (runs.length > MAX_FRAMES) {
    let bi = -1, bc = Infinity;
    for (let i = 1; i < runs.length; i++) { if (runs[i].keep) continue; const c = step(runs[i - 1].rgba, runs[i].rgba) * runs[i].n; if (c < bc) { bc = c; bi = i; } }
    runs[bi - 1].n += runs[bi].n; runs.splice(bi, 1);
    // a hold that now equals the next frame merges with it (the encoder would anyway)
    for (let i = runs.length - 1; i > 0; i--) if (same(runs[i - 1].rgba, runs[i].rgba)) { runs[i - 1].n += runs[i].n; runs[i - 1].keep ||= runs[i].keep; runs.splice(i, 1); }
  }
  return { runs, merged };
}

/** The held frames as bb-gif input. */
export const slackFrames = runs => runs.map(r => ({ rgba: r.rgba, cs: r.n * TICK_CS }));

/**
 * The Slack-safe speaking GIF for a genome (or a buddy object { g }): Uint8Array. Checks the Slack caps before it
 * returns (<= 50 image descriptors, delays sum to 300 cs, <= 128 KB). The node exporter adds the heavier gates.
 */
export function slackGIF(input) {
  const g = input && input.g ? input.g : input;
  if (!g || typeof g.hash !== 'string') throw new Error('slackGIF: pass a genome (or { g })');
  const F = speakingFrames(g);
  const { runs } = slackCut(F, visemeTicks(g).ticks);
  const gif = encodeGIF(slackFrames(runs), PX, PX);
  const st = gifStats(gif), cs = st.cs.reduce((a, b) => a + b, 0);
  if (st.frames > MAX_FRAMES || st.frames !== runs.length) throw new Error(`slackGIF: ${st.frames} frames (${runs.length} held)`);
  if (cs !== Math.round(LOOP_S * 100) || st.trailing) throw new Error(`slackGIF: ${cs} cs (trailing ${st.trailing})`);
  if (gif.length > BUDGET) throw new Error(`slackGIF: ${gif.length} B > ${BUDGET}`);
  return gif instanceof Uint8Array ? gif : new Uint8Array(gif);
}
