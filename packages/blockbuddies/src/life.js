// Block Buddies life sim (1.7.3): each buddy keeps a seeded working day, like a real agent. Pure and
// deterministic given (genome hash, seed, t). Zero dependencies beyond genome.js / render.js.
//
//   createLife(genomeOrHash, { seed, now }) -> { stateAt(t), on('change', f), pause(), resume(afterMs), paused, tick(t) }
//   lifeAt(g, t, seed) -> { state, mood, event, until }      the pure schedule
//   soloLife(g, seed, start) -> t => { state, mood, event, until }   (1.0.1) a single toy's clock: same schedule,
//                                                    shifted so the first job starts SOLO_FIRST (3-6s, seeded) after start
//
// Shape of a day: mostly idle. A "job" is thinking, then working, sometimes speaking at the end; after
// a job, sometimes a mood (glad / curious / sheepish) or a celebrate that settles into glad. Rarely a
// needs-you or an error that resolves on its own. Never offline (offline is never inferred).
// Precedence and TTL follow design/agent-usage.md: a mood shows only while the state is idle and
// lapses back to idle; busy states are short (well under their 120s TTL); needs-you and error clear.
// Temperament (renderer behaviour stream) sets the pace: calm is slower and quieter, bright busier and
// more celebratory, sly more curious and sheepish. Every buddy is phase-offset by its hash, so a wall
// never moves in lockstep. Time is ms on any monotonic clock (performance.now() in the browser).

import { stream } from './genome.js';
import { behaviour } from './render.js';

export const LIFE_VERSION = 'bb-life 1.0.1 (2026-10-21)';
/** A schedule is cut into windows; each window is generated on its own, starts and ends idle. */
export const LIFE_WINDOW = 240000;
/** Per temperament: idle gaps (ms), job odds, after-job odds, rare-event odds per window. */
export const PACE = {
  calm: { gap: [45000, 110000], speak: 0.25, mood: 0.25, celebrate: 0.06, rare: 0.25, moods: ['glad', 'glad', 'curious', 'sheepish'], busy: 0.85 },
  bright: { gap: [28000, 75000], speak: 0.45, mood: 0.35, celebrate: 0.18, rare: 0.3, moods: ['glad', 'glad', 'glad', 'curious'], busy: 1 },
  sly: { gap: [36000, 90000], speak: 0.3, mood: 0.4, celebrate: 0.08, rare: 0.35, moods: ['curious', 'sheepish', 'glad', 'curious'], busy: 0.95 },
};
const between = (R, [a, b]) => a + R() * (b - a);
const hashOf = x => (typeof x === 'string' ? x : x.hash);
/** A cache key as its own string: one built from the caller's can keep theirs alive. Longer keys than KEY_MAX aren't cached. */
const KEY_MAX = 1000, ownKey = s => JSON.parse(JSON.stringify(s));
const cache = new Map();

/** The segments of window k: [{ at, end, state, mood, event }] covering [k·W, (k+1)·W). Pure. */
export function lifeWindow(g, k, seed = 0) {
  const key = `${hashOf(g)}|${seed}|${k}`;
  if (cache.has(key)) return cache.get(key);
  const W = LIFE_WINDOW, R = stream(hashOf(g), `life.${seed}.${k}`), P = PACE[typeof g === 'string' ? 'calm' : behaviour(g).temperament] || PACE.calm;
  const segs = [], t0 = k * W, end = t0 + W;
  let t = t0;
  const push = (d, x) => { const e = Math.min(end, t + d); if (e > t) segs.push({ at: t, end: e, state: 'idle', mood: null, event: null, ...x }); t = e; };
  push(between(R, P.gap), {}); // every window opens idle
  let rareUsed = false;
  while (t < end - 4000) {
    if (!rareUsed && R() < P.rare * 0.5) {
      rareUsed = true;
      // rare: needs-you (6-14s) or error (4-9s), then it clears by itself
      if (R() < 0.6) push(between(R, [6000, 14000]), { state: 'needs-you' }); else push(between(R, [4000, 9000]), { state: 'error' });
    } else {
      // a job: think, work (sometimes in two stretches), maybe speak
      push(between(R, [1800, 6000]) * P.busy, { state: 'thinking' });
      push(between(R, [4000, 14000]) * P.busy, { state: 'working' });
      if (R() < 0.3) { push(between(R, [1200, 3500]), { state: 'thinking' }); push(between(R, [3000, 8000]) * P.busy, { state: 'working' }); }
      if (R() < P.speak) push(between(R, [1500, 4500]), { state: 'speaking' });
      const r = R();
      if (r < P.celebrate) { push(1200, { event: 'celebrate' }); push(between(R, [2500, 5000]), { mood: 'glad' }); }
      else if (r < P.celebrate + P.mood) push(between(R, [3000, 7000]), { mood: P.moods[Math.floor(R() * P.moods.length)] }); // a mood's TTL, compressed: it lapses to idle
    }
    push(between(R, P.gap), {});
  }
  if (t < end) push(end - t, {});
  if (key.length <= KEY_MAX) {
    if (cache.size > 4000) cache.clear();
    cache.set(ownKey(key), segs);
  }
  return segs;
}

/** Per-buddy phase offset (ms), from its hash, so no two buddies share a clock. */
export const phaseOf = (g, seed = 0) => Math.floor(stream(hashOf(g), `life.phase.${seed}`)() * LIFE_WINDOW);

/** The expression at t (ms): { state, mood, event, until } where `until` is when it next changes. Pure. */
export function lifeAt(g, t, seed = 0) {
  const T = t + phaseOf(g, seed), k = Math.floor(T / LIFE_WINDOW), segs = lifeWindow(g, k, seed);
  let lo = 0, hi = segs.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (segs[m].at <= T) lo = m; else hi = m - 1; }
  const s = segs[lo];
  return { state: s.state, mood: s.mood, event: s.event, until: s.end - phaseOf(g, seed) };
}
/**
 * 1.0.1 (Dorian): a single toy on a page must make its first move within 3-6s of load, or a visitor never sees
 * it live (a wall has dozens of tiles, so somebody is always busy; one buddy can idle for a minute and a half).
 * A solo life is the same seeded schedule, entered just before a job: the first non-idle segment after the
 * buddy's own phase is placed SOLO_FIRST[0]..[1] ms (seeded from the hash) after `start`, and the day then runs
 * on as normal. Every gap before a job is >= 28s, so the toy always opens idle. Walls never use this.
 */
export const SOLO_FIRST = [3000, 6000];
const soloCache = new Map();
/** The offset (ms) added to (t - start) to read a solo toy's moment off lifeAt's clock. Pure. */
export function soloOffset(g, seed = 0) {
  const key = `${hashOf(g)}|${seed}`;
  if (soloCache.has(key)) return soloCache.get(key);
  const d = SOLO_FIRST[0] + stream(hashOf(g), `life.solo.${seed}`)() * (SOLO_FIRST[1] - SOLO_FIRST[0]), P = phaseOf(g, seed);
  let off = 0;
  for (let k = Math.floor(P / LIFE_WINDOW), found = false; !found; k++) {
    const segs = lifeWindow(g, k, seed);
    for (let i = 0; i < segs.length && !found; i++) {
      const s = segs[i], before = i > 0 ? segs[i - 1] : lifeWindow(g, k - 1, seed).at(-1);
      if (s.at <= P + d || lifeName(s) == null) continue; // the first move after the buddy's own phase
      if (lifeName(before) != null || s.at - before.at < d) continue; // entered from a long enough idle
      off = Math.floor(s.at - d) - P; found = true;
    }
  }
  if (key.length <= KEY_MAX) {
    if (soloCache.size > 4000) soloCache.clear();
    soloCache.set(ownKey(key), off);
  }
  return off;
}
/** A solo toy's schedule, on the caller's clock: t => lifeAt's expression with `until` back on that clock. */
export function soloLife(g, seed = 0, start = 0) {
  const off = soloOffset(g, seed);
  return t => { const x = lifeAt(g, t - start + off, seed); return { ...x, until: x.until - off + start }; };
}

/** The name toy.setState() takes for an expression: a state, a mood, 'celebrate' or null (idle). */
export const lifeName = x => (x.state && x.state !== 'idle' ? x.state : x.event || x.mood || null);

/**
 * A running life: the pure schedule plus pause/resume. `tick(t)` reports changes to 'change'
 * listeners as names (lifeName). Paused, it reports null (idle) once and stays quiet; resume(afterMs)
 * wakes it again after that much quiet time. No timers inside: the caller ticks it (createToy does).
 */
export function createLife(g, { seed = 0, now = 0 } = {}) {
  const subs = [];
  let paused = false, wakeAt = null, last;
  const L = {
    seed,
    stateAt: t => lifeAt(g, t, seed),
    on(ev, f) { if (ev === 'change') subs.push(f); return () => { const i = subs.indexOf(f); if (i >= 0) subs.splice(i, 1); }; },
    get paused() { return paused; },
    pause() { paused = true; wakeAt = null; },
    resume(afterMs = 0, t = now) { if (afterMs <= 0) { paused = false; wakeAt = null; } else { paused = true; wakeAt = t + afterMs; } },
    /** Advance to t; returns { name, until } (the next time worth ticking at). */
    tick(t) {
      if (wakeAt != null && t >= wakeAt) { paused = false; wakeAt = null; }
      const x = paused ? null : lifeAt(g, t, seed), name = x ? lifeName(x) : null;
      if (name !== last) { last = name; subs.forEach(f => f(name)); }
      return { name, until: paused ? wakeAt : x.until };
    },
  };
  return L;
}
