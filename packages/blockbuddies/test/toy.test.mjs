// Block Buddies toy mode tests. Run: node toy-test.mjs   (zero dependencies, synthetic events)
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { genome, hashFromId, css, deltaE, isSignalOrange } from '../src/genome.js';
import { render, frame, pose as rpose, speechLength, speechAt, mouthPlace, behaviour, blockAt, eyeBoxes, eyesClip, eyePoints, GAZE_BOW, EYE_GROW, STATES, MOODS, ERROR_RED } from '../src/render.js';
import { initToy, react, pose, status, TOY_VERSION, SAY_TAIL, shown, clampLook, foreshorten, FORE_MIN, createToy, createWall, ariaLabel, MS, KEY_FOR, KEY_LIST, SWIPE, RESUME_MS, WALL_MAX_MOVING } from '../src/toy.js';
import { mouthParams } from '../src/mouth.js';
import { lifeAt, lifeName, lifeWindow, createLife, phaseOf, LIFE_WINDOW, soloLife, soloOffset, SOLO_FIRST } from '../src/life.js';

let failed = 0, passed = 0;
function test(name, fn) {
  try { const note = fn(); passed++; console.log(`ok   ${name}${note ? `  (${note})` : ''}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.stack.split('\n').slice(0, 3).join('\n     ')}`); }
}
function assert(c, m) { if (!c) throw new Error(m); }

const SIZE = 160;
const G = Array.from({ length: 40 }, (_, i) => genome(hashFromId(`buddy-${i}`)));
const walk = (items, f) => items.forEach(x => { f(x); if (x.items) walk(x.items, f); });
const det = m => m[0] * m[3] - m[1] * m[2];

/* ---------------------------------------------------------------- a tiny driver (what createToy does, minus the DOM) */

/** A point inside block i (home position), found by sampling. */
function inside(g, i) {
  for (let k = 0; k < 400; k++) {
    const b = g.derived.blocks[i], n = g.derived.n, x = (b.c + 0.2 + 0.6 * ((k % 20) / 19) * b.w) / n, y = (b.r + 0.2 + 0.6 * (Math.floor(k / 20) / 19) * b.h) / n;
    if (blockAt(g, x, y, SIZE) === i) return [x, y];
  }
  return null;
}
const faceAt = g => inside(g, g.derived.fbI);
const other = g => g.derived.blocks.map((b, i) => i).find(i => i !== g.derived.fbI && inside(g, i));
const K = (key, shift = false) => ({ type: 'key', key, shift });

/** Run steps [[dt, event], ...] from t = 1000. Returns { s, t, log } where log samples the drive loop. */
function play(g, steps, o = {}) {
  let s = initToy(g, { size: SIZE, ...o }), t = 1000;
  const log = [];
  const sample = () => log.push({ t, s, o: pose(s, t) });
  for (const [dt, e] of steps) {
    // between inputs, drive like the DOM: rAF while animating, a timer to the next wake
    const end = t + dt;
    while (t < end) {
      const st = status(s, t);
      const next = st.anim ? t + 16 : st.wake != null ? Math.min(end, st.wake) : end;
      t = Math.min(end, Math.max(next, t + 1));
      s = react(s, { type: 'tick' }, t); if (o.sample) sample();
    }
    s = react(s, e, t); if (o.sample) sample();
  }
  return { s, t, log };
}
/** Drive until rest: rAF stops (anim false) and nothing is scheduled. Returns the frames. */
function settle(s, t, o = {}) {
  const log = [];
  for (let i = 0; i < 5000; i++) {
    const st = status(s, t);
    if (!st.anim && st.wake == null) return { s, t, log, rested: true };
    t = st.anim ? t + 16 : st.wake + 1;
    s = react(s, { type: 'tick' }, t);
    if (o.sample) log.push({ t, s, o: pose(s, t), anim: st.anim });
  }
  return { s, t, log, rested: false };
}

/** Pointer scripts for every reaction, and the key script that does the same thing. */
function scripts(g) {
  const F = faceAt(g), B = other(g), Bp = B != null ? inside(g, B) : null;
  const tap = (p, gap = 120) => [[gap, { type: 'down', x: p[0], y: p[1] }], [60, { type: 'up', x: p[0], y: p[1] }]];
  // 1.7.3: a swipe is a fast release (the throw is measured over the last 100ms), so drags let go 10ms after the last move
  const drag = (a, b) => [[100, { type: 'move', x: a[0], y: a[1] }], [20, { type: 'down', x: a[0], y: a[1] }], [60, { type: 'move', x: b[0], y: b[1] }], [10, { type: 'up', x: b[0], y: b[1] }]];
  const scrib = []; for (let k = 0; k < 45; k++) scrib.push([40, { type: 'move', x: k % 2 ? 0.3 : 0.7, y: 0.5 + (k % 3) * 0.05 }]);
  const P = {
    look: [[50, { type: 'move', x: 0.95, y: 0.4 }], [400, { type: 'move', x: 0.1, y: 0.2 }]],
    boop: [[50, { type: 'move', x: F[0], y: F[1] }], ...tap(F)],
    wink: [[50, { type: 'move', x: F[0], y: F[1] }], ...tap(F), ...tap(F, 60)],
    pull: drag([0.5, 0.5], [0.58, 0.45]),
    slide: drag([0.25, 0.5], [0.75, 0.5]),
    celebrate: drag([0.5, 0.75], [0.5, 0.3]),
    sheepish: drag([0.5, 0.3], [0.5, 0.75]),
    break: [[50, { type: 'move', x: F[0], y: F[1] }], ...tap(F), ...tap(F, 330), ...tap(F, 330), ...tap(F, 330), ...tap(F, 330)],
    dizzy: [[50, { type: 'move', x: 0.5, y: 0.5 }], ...scrib],
    startle: [[50, { type: 'move', x: 0.02, y: 0.5 }], [30, { type: 'move', x: 0.35, y: 0.5 }]],
  };
  if (Bp) P.hop = [[50, { type: 'move', x: Bp[0], y: Bp[1] }], ...tap(Bp)];
  const Kk = {
    look: [[50, K('ArrowLeft')]], boop: [[50, K(' ')]], wink: [[50, K('w')]], pull: [[50, K('p')]], slide: [[50, K('ArrowLeft', true)]],
    celebrate: [[50, K('c')]], sheepish: [[50, K('0')]], break: [0, 1, 2, 3, 4].map(() => [300, K(' ')]), dizzy: [[50, K('d')]], startle: [[50, K('s')]], hop: [[50, K('h')]],
  };
  return { P, K: Kk, F, B, Bp };
}
const LEAVE = [60, { type: 'leave' }];

/* ---------------------------------------------------------------- tests */

test('feature fingerprint 51b3fc646a663b5d is unchanged (toy mode never touches the genome)', () => {
  const fp = createHash('sha256').update(Array.from({ length: 1000 }, (_, i) => JSON.stringify(genome(hashFromId(`buddy-${i}`)).features)).join('\n')).digest('hex').slice(0, 16);
  assert(fp === '51b3fc646a663b5d', `fingerprint ${fp}`);
  return fp;
});

test('determinism: react and pose are pure functions of (genome, inputs, t)', () => {
  for (const g of G.slice(0, 20)) {
    const { P } = scripts(g);
    for (const steps of Object.values(P)) {
      const a = play(g, [...steps, LEAVE], { sample: true }), b = play(g, [...steps, LEAVE], { sample: true });
      assert(JSON.stringify(a.log.map(x => [x.s, x.o])) === JSON.stringify(b.log.map(x => [x.s, x.o])), `not deterministic ${g.hash}`);
    }
  }
  const src = readFileSync(new URL('../src/toy.js', import.meta.url), 'utf8').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '');
  const core = src.slice(0, src.indexOf('export function createToy'));
  assert(!/Math\.random|Date\.now|performance\.now|new Date|window\.|document\./.test(core), 'the core reads randomness, a clock or a global');
  // the seed: a different buddy reacts differently (sly winks, confetti layouts)
  const konami = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'].map(k => [30, K(k)]);
  const cf = g => { const r = play(g, konami); const at = r.t + MS.hop + MS.partyStagger * (g.derived.blocks.length - 1) + 200; return JSON.stringify((pose(react(r.s, { type: 'tick' }, at), at).toy || {}).confetti); };
  assert(cf(G[0]) !== cf(G[1]), 'confetti is not seeded per buddy');
});

test('every reaction returns to rest: rAF stops, nothing is scheduled, and the frame is the plain still', () => {
  let n = 0;
  for (const g of G) {
    const { P, K: Kk } = scripts(g), still = render(g, { size: SIZE });
    for (const [name, steps] of [...Object.entries(P), ...Object.entries(Kk).map(([k, v]) => [`key ${k}`, v])]) {
      const r = play(g, [...steps, LEAVE]), z = settle(r.s, r.t);
      assert(z.rested, `${name} never rests ${g.hash}`);
      assert(render(g, pose(z.s, z.t)) === still, `${name} rests in a pose that is not the still ${g.hash}`);
      assert(z.t - r.t < 6000, `${name} took ${z.t - r.t}ms to rest`);
      n++;
    }
  }
  return `${n} reaction runs over ${G.length} buddies`;
});

test('mounting rests: right after mount nothing animates and nothing is scheduled', () => {
  for (const g of G) { const st = status(initToy(g, { size: SIZE }), 50000); assert(!st.anim && st.wake == null, 'idle CPU at mount'); }
});

test('reduced motion: no tweens; each reaction is its pose held 600ms; eye-follow snaps; no confetti', () => {
  let held = 0;
  for (const g of G.slice(0, 20)) {
    const { P, K: Kk } = scripts(g);
    for (const [name, steps] of [...Object.entries(P), ...Object.entries(Kk)]) {
      const r = play(g, steps, { reduced: true, sample: true });
      const z = settle(r.s, r.t, { sample: true });
      const all = [...r.log, ...z.log];
      assert(all.every(x => !status(x.s, x.t).anim), `${name}: rAF ran under reduced motion`);
      assert(all.every(x => x.o.motion === 'still' && !(x.o.toy && x.o.toy.confetti)), `${name}: motion or confetti under reduced motion`);
      // between two state changes the drawing never moves: sample 10ms apart inside each settled span
      for (const x of z.log) {
        const svg = render(g, pose(x.s, x.t));
        for (const dt of [10, 150, 400]) { if (status(x.s, x.t).wake == null || x.t + dt < status(x.s, x.t).wake) assert(render(g, pose(x.s, x.t + dt)) === svg, `${name}: tween under reduced motion ${g.hash}`); }
      }
    }
    // a boop is its pose for 600ms, then the still
    const b = play(g, [[50, K(' ')]], { reduced: true }), still = render(g, { size: SIZE });
    assert(render(g, pose(b.s, b.t + 300)) !== still && render(g, pose(settle(b.s, b.t).s, b.t + 700)) === still, 'boop is not a held pose');
    held++;
    // eye-follow snaps: the look is fully there on the first frame
    const m = play(g, [[50, { type: 'move', x: 0.95, y: 0.3 }]], { reduced: true }), L0 = pose(m.s, m.t).toy?.look, L1 = pose(m.s, m.t + 500).toy?.look;
    assert(JSON.stringify(L0) === JSON.stringify(L1), 'eye-follow eases under reduced motion');
  }
  return `${held} buddies`;
});

test('the face fill equals the genome tone in every toy pose', () => {
  let frames = 0;
  for (const g of G) {
    const tone = css(g.derived.blocks[g.derived.fbI].tone), { P } = scripts(g);
    for (const steps of Object.values(P)) {
      const r = play(g, steps, { sample: true }), z = settle(r.s, r.t, { sample: true });
      for (const x of [...r.log, ...z.log].filter((_, i) => i % 3 === 0)) {
        const faces = []; walk(frame(g, x.o).items, it => { if (it.k === 'path' && it.face) faces.push(it.fill); });
        assert(faces.length === 1 && faces[0] === tone, `face fill ${faces} != ${tone} (${g.hash})`);
        frames++;
      }
    }
  }
  return `${frames} frames`;
});

test('new channels belong to toys: states and moods never squash, stretch, wink or move pupils on their own', () => {
  for (const g of G) for (const o of [...STATES.map(state => ({ state })), ...MOODS.map(mood => ({ mood })), { event: 'celebrate' }]) for (const t of [0, 90, 300, 1200, 5000]) {
    const p = rpose(g, { ...o, t, size: 96 }).pose;
    assert(p.tile.m == null && p.wink == null, `a state uses a toy channel ${JSON.stringify(o)}`);
  }
});

test('reserved mood channels: no toy pose uses arc eyes, tilt, down gaze or a hop except through the moods or a named play reaction', () => {
  for (const g of G) {
    const { P } = scripts(g);
    // look-only play (the wall, and plain hovering) borrows nothing: pupils and blinks only
    for (const wall of [false, true]) {
      const r = play(g, [...P.look, ...P.boop, ...P.slide, ...P.break], { wall: true, sample: true });
      if (!wall) continue;
      for (const x of [...r.log, ...settle(r.s, r.t, { sample: true }).log]) {
        const keys = Object.keys(x.o.toy || {});
        assert(keys.every(k => k === 'look' || k === 'fore' || k === 'blink' || k === 'tile'), `the wall uses ${keys} (${g.hash})`); // fore (1.7) is the look's own foreshortening; tile (1.7.3) the wall's boop squash
        if (keys.includes('tile')) assert(x.s.act && ['squash', 'carry'].includes(x.s.act.k), 'the wall moved the tile outside its boop');
        assert(!x.o.mood && !x.o.event && (x.o.state || 'idle') === 'idle', 'the wall changed expression');
      }
    }
    // in play, each borrowed channel shows only while the reaction that owns it runs
    for (const [name, steps] of Object.entries(P)) {
      const r = play(g, steps, { sample: true }), z = settle(r.s, r.t, { sample: true });
      for (const x of [...r.log, ...z.log]) {
        const F = frame(g, x.o), A = x.s.act ? x.s.act.k : null, sh = shown(x.s);
        walk(F.items, it => {
          if (it.k === 'stroke' && it.eyes === 'arc') assert(['glad', 'celebrate'].includes(sh) || (x.o.from && (x.o.from.mood === 'glad' || x.o.from.event === 'celebrate')), `arc eyes outside glad/celebrate (${name})`);
          if (it.k === 'stroke' && it.eyes === 'wink') assert(A === 'wink' || (A === 'carry' && x.s.act.carry), `a wink outside the wink (${name})`);
        });
        const m = x.o.toy && x.o.toy.tile && x.o.toy.tile.m;
        if (m && Math.abs(m[1] + m[2]) < 1e-9 && Math.abs(m[1]) > 1e-6) assert(['shake', 'dizzy', 'carry'].includes(A), `tile tilt outside shake/dizzy (${name}: ${A})`);
        const up = (x.o.toy?.blocks || []).some(b => b[1] < -1e-9);
        if (up) assert(['hop', 'party', 'slide', 'carry'].includes(A) || x.s.pz || x.s.xr.on || x.s.xr.v0, `a block lifted outside hop/party (${name}: ${A})`);
      }
    }
  }
});

test('squash and stretch: volume-preserving (sx·sy = 1); boop squash anchored at the bottom edge; at most 20% stretch', () => {
  for (const g of G) {
    const { P } = scripts(g), a = { calm: 0.7, bright: 1.15, sly: 1 }[behaviour(g).temperament];
    let minSy = 1;
    for (const steps of Object.values(P)) {
      const r = play(g, steps, { sample: true }), z = settle(r.s, r.t, { sample: true });
      for (const x of [...r.log, ...z.log]) {
        const m = x.o.toy?.tile?.m;
        if (!m) continue;
        assert(Math.abs(det(m) - 1) < 1e-6, `det ${det(m)} != 1`);
        const F2 = m[0] ** 2 + m[1] ** 2 + m[2] ** 2 + m[3] ** 2, smax = Math.sqrt((F2 + Math.sqrt(Math.max(0, F2 * F2 - 4))) / 2);
        assert(smax <= 1.2 * 1.1 + 1e-6, `stretch over 20% (with one overshoot): ${smax}`);
      }
    }
    const b = play(g, [[50, K(' ')]]);
    for (let u = 0; u < 600; u += 5) {
      const m = pose(b.s, b.t + u).toy?.tile?.m;
      if (!m) continue;
      const by = m[1] * 50 + m[3] * 100 + m[5];
      assert(Math.abs(by - 100) < 1e-6, `the squash lifts the bottom edge (${by})`);
      minSy = Math.min(minSy, m[3]);
    }
    assert(Math.abs(minSy - (1 - 0.12 * a)) < 0.004, `boop squash ${minSy}, want ${1 - 0.12 * a} (sy 0.88 x temperament)`);
  }
});

test('springs: a toy overshoots once (damping ≈ 0.6) and settles; the pull release follows {300, 21}', () => {
  for (const g of G.slice(0, 10)) {
    const r = play(g, [[50, { type: 'down', x: 0.5, y: 0.5 }], [80, { type: 'move', x: 0.62, y: 0.5 }], [40, { type: 'up', x: 0.62, y: 0.5 }]]);
    assert(r.s.act && r.s.act.k === 'release', 'no release spring');
    const k0 = r.s.act.st, ks = [];
    for (let u = 0; u <= MS.release; u += 4) { const m = pose(r.s, r.t + u).toy?.tile?.m; ks.push(m ? Math.hypot(m[0], m[1]) - 1 : 0); }
    let flips = 0, sg = 1; for (const k of ks) if (Math.abs(k) > k0 * 0.01 && Math.sign(k) !== sg) { flips++; sg = Math.sign(k); }
    assert(flips === 1, `overshoots ${flips} times`);
    assert(Math.abs(ks[ks.length - 1]) < k0 * 0.02, 'does not settle in 600ms');
  }
});

test('pupil-only motion: startle shrinks pupils to 0.7 for 300ms with a 1.08 stretch; dizzy orbits at 2 turns/s and decays over 1.2s', () => {
  for (const g of G.slice(0, 10)) {
    const { P } = scripts(g), a = { calm: 0.7, bright: 1.15, sly: 1 }[behaviour(g).temperament];
    const r = play(g, P.startle);
    assert(r.s.last === 'startle', `no startle on a fast edge entry (${r.s.last})`);
    assert(JSON.stringify(pose(r.s, r.t + 100).toy.eyeSc) === '[0.7,0.7]' && !pose(r.s, r.t + 310).toy?.eyeSc, 'pupils not 0.7 for 300ms');
    assert(Math.abs(pose(r.s, r.t + 80).toy.tile.m[3] - (1 + 0.08 * a)) < 0.002, 'startle stretch is not sy 1.08');
    const d = play(g, [[50, K('d')]]), at = u => pose(d.s, d.t + u).toy?.look || [0, 0];
    const ang = u => Math.atan2(at(u)[1], at(u)[0]);
    const turn = ((ang(125) - ang(0)) / (Math.PI * 2) + 1) % 1; // 125ms at 2 turns/s = a quarter turn
    assert(Math.abs(turn - 0.25) < 0.08 || Math.hypot(...at(0)) < 1e-9, `dizzy turns ${turn} per 125ms`);
    assert(!pose(d.s, d.t + MS.dizzy + 1).toy?.tile, 'dizzy outlasts 1.2s');
  }
});

test('wink 240ms; block party: hops in turn, then at most 12 confetti squares in its own tones, never crimson or orange, gone in 900ms', () => {
  const konami = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'].map(k => [30, K(k)]);
  for (const g of G) {
    const w = play(g, [[50, K('w')]]), wk = u => pose(w.s, w.t + u).toy?.wink;
    assert(wk(10) != null && wk(230) != null && wk(250) == null, 'wink is not 240ms');
    const r = play(g, konami);
    assert(r.s.last === 'party', 'Konami does not start the party');
    const n = g.derived.blocks.length, c0 = MS.hop + MS.partyStagger * (n - 1);
    const own = new Set(g.derived.blocks.flatMap(b => [css(b.tone), b.plate && css(b.plate)]).concat(css(g.derived.palette.ground), css(g.derived.face.color), css(g.derived.palette.ink), css(g.derived.palette.paper))); // 1.7.3: + its ink and paper
    for (let u = 0; u < c0 + MS.confetti + 50; u += 20) {
      const cf = pose(r.s, r.t + u).toy?.confetti || [];
      if (u < c0) assert(!cf.length, 'confetti before the hops end');
      assert(cf.length <= 12 && cf.every(c => c.prim === 'square' && own.has(c.fill)), 'confetti: too many, not squares, or not its own tones');
      for (const c of cf) { const [h, s2, l] = c.fill.match(/[\d.]+/g).map(Number); assert(deltaE({ h, s: s2, l }, g.derived.palette.ground) >= 20, `confetti ${c.fill} invisible on the ground (audit P1-12)`); }
      for (const c of cf) { const [h, s, l] = c.fill.match(/[\d.]+/g).map(Number); assert(!isSignalOrange({ h, s, l }) && deltaE({ h, s, l }, ERROR_RED) >= 15, 'crimson or orange confetti'); }
    }
    assert(!(pose(r.s, r.t + c0 + MS.confetti + 1).toy?.confetti), 'confetti outlasts 900ms');
  }
});

test('break: 5 boops in 2s = the error pose, then a 600ms shake of ±3° and a 400ms reassemble', () => {
  for (const g of G.slice(0, 20)) {
    const { P } = scripts(g), a = { calm: 0.7, bright: 1.15, sly: 1 }[behaviour(g).temperament];
    const r = play(g, P.break);
    assert(shown(r.s) === 'error' && r.s.last === 'break', 'no break on 5 boops');
    let maxRot = 0;
    for (let u = MS.error; u < MS.error + MS.shake; u += 5) {
      const s2 = settleTo(r.s, r.t, r.t + u), m = pose(s2, r.t + u).toy?.tile?.m;
      assert(shown(s2) === 'error', 'the shake is not in the error pose');
      if (m) maxRot = Math.max(maxRot, Math.abs((Math.atan2(m[1], m[0]) * 180) / Math.PI));
    }
    assert(maxRot <= 3 * a + 1e-6 && maxRot > 2 * a, `shake ±${maxRot}°`);
    const s3 = settleTo(r.s, r.t, r.t + MS.error + MS.shake + 10), o = pose(s3, r.t + MS.error + MS.shake + 10);
    assert(shown(s3) === 'idle' && o.settle === MS.reassemble && o.from && o.from.state === 'error', 'no 400ms reassemble from error');
  }
});
function settleTo(s, t, end) { while (t < end) { const st = status(s, t); t = Math.min(end, st.anim ? t + 16 : st.wake != null ? Math.max(st.wake, t + 1) : end); s = react(s, { type: 'tick' }, t); } return s; }

test('fix it: grab a block within 1.5s of breaking it and it stays broken as a sliding puzzle; solving it celebrates "solved in N moves"', () => {
  let solvedN = 0, none = 0;
  for (const g of G) {
    const { P, B } = scripts(g), D = g.derived;
    if (B == null) continue;
    const r = play(g, P.break), Bp = inside(g, B);
    let { s, t } = r;
    s = react(s, { type: 'down', x: Bp[0], y: Bp[1] }, (t += 500)); s = react(s, { type: 'up', x: Bp[0], y: Bp[1] }, (t += 50));
    if (!s.pz) { none++; assert(D.n * D.n === D.blocks.reduce((a, b) => a + b.w * b.h, 0), `no puzzle although the grid has a gap ${g.hash}`); continue; }
    // late grab: no puzzle
    const late = play(g, P.break);
    assert(!react(late.s, { type: 'down', x: Bp[0], y: Bp[1] }, late.t + MS.fixWindow + 10).pz, 'a grab after 1.5s starts the puzzle');
    // solve by breadth-first search, playing each move as a drag on the block where it is drawn now
    const key = p => JSON.stringify(p), home = key(D.blocks.map(b => [b.r, b.c]));
    const gone = s.pz.gone;
    const free = (pos, i, r0, c0) => { const b = D.blocks[i]; if (i === gone || r0 < 0 || c0 < 0 || r0 + b.h > D.n || c0 + b.w > D.n) return false; return D.blocks.every((o, j) => j === i || j === gone || r0 + b.h <= pos[j][0] || pos[j][0] + o.h <= r0 || c0 + b.w <= pos[j][1] || pos[j][1] + o.w <= c0); };
    const seen = new Map([[key(s.pz.pos), null]]), q = [s.pz.pos];
    while (q.length && !seen.has(home)) {
      const p = q.shift();
      D.blocks.forEach((b, i) => [[0, -1], [0, 1], [-1, 0], [1, 0]].forEach(d => {
        if (!free(p, i, p[i][0] + d[0], p[i][1] + d[1])) return;
        const np = p.map((x, j) => (j === i ? [x[0] + d[0], x[1] + d[1]] : x)), k = key(np);
        if (!seen.has(k)) { seen.set(k, [key(p), i, d]); q.push(np); }
      }));
    }
    const path = []; for (let k = home; seen.get(k); k = seen.get(k)[0]) path.unshift(seen.get(k).slice(1));
    for (const [i, d] of path) {
      t += 450; // the 400ms tween into the puzzle (and each 160ms snap) has landed
      const hp = inside(g, i), off = [(s.pz.pos[i][1] - D.blocks[i].c) / D.n, (s.pz.pos[i][0] - D.blocks[i].r) / D.n], x = hp[0] + off[0], y = hp[1] + off[1];
      s = react(s, { type: 'down', x, y }, t);
      s = react(s, { type: 'up', x: x + d[1] * 0.1, y: y + d[0] * 0.1 }, (t += 40));
      if (s.pz) { // the snap is 160ms ease-out
        const at = pose(s, t + 80).toy.blocks[i], end = pose(s, t + MS.puzzleSnap + 1).toy.blocks[i];
        assert(Math.abs(at[0] - end[0]) + Math.abs(at[1] - end[1]) > 1e-6, 'the snap is instant');
      }
    }
    assert(!s.pz && shown(s) === 'celebrate' && s.note && s.note.text === `solved in ${path.length} move${path.length === 1 ? '' : 's'}`, `solve did not celebrate (${s.note && s.note.text})`);
    assert(settle(s, t).rested, 'no rest after the solve');
    solvedN++;
  }
  return `${solvedN} puzzles solved by search; ${none} layouts without a gap (no puzzle)`;
});

test('keyboard parity: every pointer reaction has a key that does the same', () => {
  for (const g of G.slice(0, 20)) {
    const { P, K: Kk } = scripts(g);
    for (const [name, steps] of Object.entries(P)) {
      const viaPointer = play(g, steps).s.last, viaKey = play(g, Kk[name]).s.last;
      assert(viaPointer === name || (name === 'look' && viaPointer == null), `pointer script ${name} gave ${viaPointer}`);
      assert(viaKey === (name === 'look' ? 'look' : name), `key for ${name} gave ${viaKey}`);
      assert(KEY_FOR[name], `no key listed for ${name}`);
    }
    const r = play(g, [...P.break, [100, K('ArrowLeft')]]);
    assert((r.s.pz && r.s.last === 'puzzle') || g.derived.n ** 2 === g.derived.blocks.reduce((a, b) => a + b.w * b.h, 0), 'arrows after a break do not start the puzzle');
  }
  const listed = KEY_LIST.map(k => k.join(' ')).join(' | ');
  assert(!/konami|nickname|x-ray|puzzle|party/i.test(listed), 'the eggs are listed');
  return listed;
});

test('cuts: no wheel, right-click, long-press, nap, pinch, tilt, shake, spin, daydream, sound or listening', () => {
  for (const g of G.slice(0, 10)) {
    const { F } = scripts(g), base = play(g, [[50, { type: 'move', x: F[0], y: F[1] }]]);
    for (const e of [{ type: 'wheel', dy: -100 }, { type: 'tilt', x: 1, y: 1 }, { type: 'shake' }, { type: 'contextmenu' }, { type: 'pinch', k: 2 }]) {
      const s = react(base.s, e, base.t + 10);
      assert(JSON.stringify(pose(s, base.t + 10)) === JSON.stringify(pose(base.s, base.t + 10)), `${e.type} still reacts`);
    }
    // a long press (3s) is not thinking, and its release is a plain boop
    const lp = play(g, [[50, { type: 'down', x: F[0], y: F[1] }], [3000, { type: 'up', x: F[0], y: F[1] }]], { sample: true });
    assert(lp.log.every(x => shown(x.s) !== 'thinking' && shown(x.s) !== 'offline'), 'long-press thinks or naps');
    // idle for a long time: rests (no daydream)
    assert(settle(base.s, base.t).rested, 'daydreams');
  }
  const src = readFileSync(new URL('../src/toy.js', import.meta.url), 'utf8').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '');
  for (const w of ['wheel', 'deviceorientation', 'devicemotion', 'contextmenu', 'gesturestart', 'Audio', 'speechSynthesis', 'requestPermission'])
    assert(!src.includes(`'${w}'`) && !src.includes(`${w}(`), `toy.js still wires ${w}`);
  assert(!/addEventListener\(['"]key/.test(src.replace(/el\.addEventListener/g, '')), 'a page-wide key capture');
});

test('one reaction at a time: new input retargets mid-flight (continuous), never queues', () => {
  for (const g of G.slice(0, 20)) {
    const { Bp } = scripts(g);
    let r = play(g, [[50, K(' ')]]);
    const t1 = r.t + 60, before = pose(r.s, t1 - 0.001);
    const s2 = react(r.s, { type: 'key', key: 'd' }, t1);
    assert(s2.act.k === 'dizzy' && !s2.act.queue, 'not retargeted');
    const after = pose(s2, t1);
    const mA = before.toy?.tile?.m || [1, 0, 0, 1, 0, 0], mB = after.toy?.tile?.m || [1, 0, 0, 1, 0, 0];
    assert(mA.every((v, i) => Math.abs(v - mB[i]) < (i > 3 ? 0.1 : 0.002)), `the tile snaps on retarget ${mA} -> ${mB}`);
    // after the second reaction ends, nothing of the first replays
    const z = settle(s2, t1, { sample: true });
    assert(!z.log.some(x => x.t > t1 + MS.dizzy + 200 && x.s.act && x.s.act.k === 'squash'), 'the first reaction was queued');
    if (Bp) { const h = play(g, [[50, K('w')], [20, K('h')], [20, K('p')]]); assert(h.s.act.k === 'release', 'the last input does not win'); }
  }
});

test('options: wall is look-only and a click emits open; host dorkos has no break or puzzle, and a runtime state wins', () => {
  for (const g of G.slice(0, 20)) {
    const { P, F, Bp } = scripts(g);
    // 1.7.3: the wall can be booped (a squash, no expression change) and a click or Enter opens
    const w = play(g, [...P.boop, ...P.slide, [50, K(' ')], [50, K('Enter')], [50, K('c')]], { wall: true });
    assert(w.s.opens === 2 && shown(w.s) === 'idle', `wall: opens ${w.s.opens}, shown ${shown(w.s)}`);
    const d = play(g, [...P.break, ...(Bp ? [[200, { type: 'down', x: Bp[0], y: Bp[1] }], [50, { type: 'up', x: Bp[0], y: Bp[1] }]] : [])], { host: 'dorkos', sample: true });
    assert(d.log.every(x => shown(x.s) !== 'error' && !x.s.pz), 'dorkos: a fake error or a puzzle');
    let s = react(initToy(g, { size: SIZE, host: 'dorkos' }), { type: 'set', name: 'thinking' }, 1000);
    for (const [dt, e] of [...P.boop, [50, K('c')], [50, K('d')]]) s = react(s, e, 1000 + dt);
    const o = pose(s, 1500);
    assert(o.state === 'thinking' && !o.toy && shown(s) === 'thinking', 'dorkos: play overrode the runtime state');
    // on a token page the runtime state wins too, and play overlays still run on top of it
    let tp = react(initToy(g, { size: SIZE }), { type: 'set', name: 'working' }, 1000);
    tp = react(tp, K(' '), 1100);
    assert(shown(tp) === 'working', 'a boop replaced the runtime state');
  }
});

test('tab returns: one blink and a look; Shift = x-ray (8% outward, 200ms in, 150ms out); nickname waves with its name for 2s', () => {
  for (const g of G.slice(0, 20)) {
    const v = play(g, [[50, { type: 'move', x: 0.9, y: 0.2 }], [10, { type: 'leave' }], [100, { type: 'visible' }]]);
    assert(v.s.bl || (v.s.act && v.s.act.k === 'wink'), 'no blink on return');
    const x = play(g, [[50, K('Shift')]]), B = t => pose(x.s, x.t + t).toy?.blocks;
    const D = g.derived, far = D.blocks.map((b, i) => i).find(i => Math.abs((D.blocks[i].c + D.blocks[i].w / 2) / D.n - 0.5) > 0.1);
    if (far != null) {
      const want = -((D.blocks[far].c + D.blocks[far].w / 2) / D.n - 0.5) * 0.08;
      assert(Math.abs(B(MS.xIn + 1)[far][0] - want) < 1e-9 && Math.abs(B(MS.xIn + 1)[far][3] - 0.84) < 1e-9 && Math.abs(B(100)[far][0]) < Math.abs(want), 'x-ray geometry is not reached in 200ms');
      assert(Math.abs(pose(x.s, x.t + MS.xIn + 1).toy.ground - 0.04) < 1e-9, 'x-ray ground is not inset 4%');
      const off = react(x.s, { type: 'keyup', key: 'Shift' }, x.t + 400);
      assert(pose(off, x.t + 400 + MS.xOut + 1).toy?.blocks == null, 'x-ray out is not 150ms');
    }
    const named = 'Brass Otto', typed = [...'brassotto'].map(k => [40, K(k)]);
    const n = play(g, typed, { name: named });
    assert(n.s.last === 'nickname' && shown(n.s) === 'celebrate' && n.s.note && n.s.note.until - n.t === MS.note, 'nickname does not wave with its name');
    assert(!play(g, typed.slice(0, 6), { name: named }).s.last || play(g, typed.slice(0, 6), { name: named }).s.last !== 'startle', 'typing the name fires letter keys');
  }
});

test('gaze: clamped inside the face in every direction, drifts back 1.5s after the pointer leaves, with a blink', () => {
  for (const g of G) {
    for (let a = 0; a < 16; a++) {
      const L = clampLook(g, SIZE, [Math.cos(a) * 0.2, Math.sin(a) * 0.2]);
      const p = rpose(g, { size: SIZE, toy: { look: L } }).pose;
      // every eye outline point stays in the face block
      const E = frame(g, { size: SIZE, toy: { look: L } });
      let ok = true;
      walk(E.items, it => { if (it.k === 'eye') for (const [dx, dy] of [[-it.w / 2, 0], [it.w / 2, 0], [0, -it.h / 2], [0, it.h / 2]]) { const x = (it.cx + dx) / 100 + p.look[0], y = (it.cy + dy) / 100 + p.look[1]; if (blockAt(g, x, y, SIZE) !== g.derived.fbI) ok = false; } });
      assert(ok, `look ${L} leaves the face ${g.hash}`);
    }
    const r = play(g, [[50, { type: 'move', x: 0.95, y: 0.3 }], [200, { type: 'leave' }]]);
    const s1 = settleTo(r.s, r.t, r.t + MS.drift - 10), s2 = settleTo(r.s, r.t, r.t + MS.drift + 5);
    assert(pose(s1, r.t + MS.drift - 10).toy?.look && (s2.bl || (s2.act && s2.act.k === 'wink') || s2.reduced), 'no drift back with a blink at 1.5s');
  }
});

test('createToy: thumbnails and headless capture never mount; a mount is focusable, labelled, and idle at rest', () => {
  const g = G[3], el = () => ({ innerHTML: '', style: {}, attrs: {}, cls: new Set(), classList: { add(c) { this.o.cls.add(c); } }, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, addEventListener() {}, removeEventListener() {}, contains: () => false, firstElementChild: null, getBoundingClientRect: () => ({ left: 0, top: 0, width: 160, height: 160 }) });
  const old = globalThis.window;
  let rafs = 0, lastCb = null;
  try {
    globalThis.window = { navigator: { webdriver: true } };
    const e1 = el(), t1 = createToy(e1, g, { size: 160 });
    assert(!t1.mounted && e1.innerHTML === render(g, { size: 160 }), 'headless capture mounted');
    let css = '';
    const doc = { hidden: false, addEventListener() {}, removeEventListener() {}, getElementById: id => (css && id === 'bb-toy-css' ? {} : null), createElement: () => ({}), head: { appendChild(x) { css = x.textContent; } } };
    globalThis.window = { navigator: {}, performance: { now: () => 5000 }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), document: doc, requestAnimationFrame: cb => { lastCb = cb; return ++rafs; }, cancelAnimationFrame() {} };
    const e2 = el(); e2.classList.o = e2; const t2 = createToy(e2, g, { size: 36 });
    assert(!t2.mounted && e2.innerHTML === render(g, { size: 36 }), 'a thumbnail mounted');
    const e3 = el(); e3.classList.o = e3; const t3 = createToy(e3, g, { size: 200, name: 'Brass Otto' });
    assert(e3.cls.has('bb-toy') && /\.bb-toy\{border-radius:19%;outline:none[^}]*\}\.bb-toy:focus-visible\{outline:2px solid hsl\(30 8% 10%\);outline-offset:3px\}/.test(css), `focus ring css: ${css}`);
    assert(t3.mounted && e3.tabIndex === 0 && e3.attrs.role === 'application' && e3.attrs['aria-roledescription'] === 'toy', `not focusable or not an application (${e3.attrs.role}; audit P1-11)`);
    assert(e3.attrs['aria-label'] === 'Brass Otto, a Block Buddy you can play with. Space to boop, ? for keys.', `label ${e3.attrs['aria-label']}`);
    assert(rafs === 0, 'rAF requested at rest');
    t3.setState('thinking'); lastCb();
    assert(e3.attrs['aria-label'] === 'Brass Otto, a Block Buddy you can play with. Space to boop, ? for keys, showing thinking.', `label ${e3.attrs['aria-label']}`);
    t3.destroy();
  } finally { globalThis.window = old; }
});

test('aria-label: the fixed sentence, plus the expression only while it is HELD (keys 1–0, a runtime state); play never changes it', () => {
  const base = 'Brass Otto, a Block Buddy you can play with. Space to boop, ? for keys.';
  for (const g of G.slice(0, 10)) {
    const { P } = scripts(g);
    // transient play: boop, wink, dizzy, hop, slide, celebrate, sheepish swipe, break... never the label
    for (const [name, steps] of Object.entries(P)) {
      const r = play(g, steps, { sample: true });
      for (const x of [...r.log, ...settle(r.s, r.t, { sample: true }).log]) assert(ariaLabel(x.s, base) === base, `${name} changed the label to "${ariaLabel(x.s, base)}"`);
    }
    for (const [k, want] of [['1', 'idle'], ['2', 'thinking'], ['3', 'working'], ['4', 'speaking'], ['5', 'needs you'], ['6', 'error'], ['7', 'offline'], ['8', 'glad'], ['9', 'curious'], ['0', 'sheepish'], ['Enter', 'speaking']]) {
      const s = play(g, [[50, K(k)]]).s, lb = ariaLabel(s, base);
      assert(lb === (want === 'idle' ? base : `${base.slice(0, -1)}, showing ${want}.`), `key ${k}: "${lb}"`);
    }
    const held = play(g, [[50, K('2')]]);
    assert(ariaLabel(settle(held.s, held.t).s, base) === base, 'a held key expression outlives itself in the label');
    let s = react(initToy(g, { size: SIZE }), { type: 'set', name: 'thinking' }, 1000);
    s = react(s, K(' '), 1100); s = react(s, K('d'), 1200);
    assert(ariaLabel(s, base) === `${base.slice(0, -1)}, showing thinking.`, 'runtime state not in the label');
    assert(ariaLabel(react(s, { type: 'set', name: null }, 1300), base) === base, 'runtime state cleared, label kept it');
  }
});

test('keyboard break: five Spaces ~90ms apart (and with an extra boop first) show the error pose 500ms later, never glad', () => {
  for (const g of G) {
    for (const lead of [[], [[50, K(' ')]], [[50, { type: 'down', x: faceAt(g)[0], y: faceAt(g)[1] }], [40, { type: 'up', x: faceAt(g)[0], y: faceAt(g)[1] }]]]) {
      const r = play(g, [...lead, ...[0, 1, 2, 3, 4].map(() => [90, K(' ')]), [500, { type: 'tick' }]]);
      const F = frame(g, pose(r.s, r.t));
      let arc = false; walk(F.items, it => { if (it.k === 'stroke' && it.eyes === 'arc') arc = true; });
      assert(shown(r.s) === 'error' && !arc, `${lead.length} lead: shows ${shown(r.s)} (arc ${arc}) ${g.hash}`);
    }
    // more Spaces while it is broken change nothing; it still shakes back and rests
    const r = play(g, [...[0, 1, 2, 3, 4, 5, 6, 7].map(() => [90, K(' ')])]);
    assert(shown(r.s) === 'error', 'a later boop replaced the error pose');
    assert(settle(r.s, r.t).rested, 'no rest after the break');
  }
});

test('fix it on a layout with no empty cell: the break flings the smallest non-face block (falls, fades in 300ms) and that is the hole; solving pops it back with the hop', () => {
  const full = Array.from({ length: 4000 }, (_, i) => genome(hashFromId(`buddy-${i}`))).filter(g => {
    const D = g.derived; return D.n * D.n === D.blocks.reduce((a, b) => a + b.w * b.h, 0);
  }).slice(0, 8);
  assert(full.length >= 3, `only ${full.length} gapless layouts found`);
  for (const g of full) {
    const D = g.derived, I = D.blocks.map((b, i) => i).filter(i => i !== D.fbI);
    const small = I.slice().sort((a, b) => D.blocks[a].w * D.blocks[a].h - D.blocks[b].w * D.blocks[b].h || a - b)[0];
    let { s, t } = play(g, [...[0, 1, 2, 3, 4].map(() => [90, K(' ')]), [200, K('ArrowLeft')]]);
    assert(s.pz && s.pz.gone === small, `no hole: gone ${s.pz && s.pz.gone}, want ${small}`);
    const at = u => (pose(s, t + u).toy?.blocks || [])[small] || [0, 0, 1, 1, 1];
    assert(at(0)[4] === 1 && at(150)[4] > 0 && at(150)[4] < 1 && at(150)[1] > 0 && at(301)[4] === 0, 'the fling does not fall and fade over 300ms');
    assert(status(s, t + 100).anim && !status(s, t + 520).anim, 'rAF does not cover the fling and stop after');
    // solve by search with the hole, via arrow keys is ambiguous; drag each block where it is drawn
    const gone = s.pz.gone, key = p => JSON.stringify(p), home = key(D.blocks.map(b => [b.r, b.c]));
    const free = (pos, i, r0, c0) => { const b = D.blocks[i]; if (i === gone || r0 < 0 || c0 < 0 || r0 + b.h > D.n || c0 + b.w > D.n) return false; return D.blocks.every((o, j) => j === i || j === gone || r0 + b.h <= pos[j][0] || pos[j][0] + o.h <= r0 || c0 + b.w <= pos[j][1] || pos[j][1] + o.w <= c0); };
    const seen = new Map([[key(s.pz.pos), null]]), q = [s.pz.pos];
    while (q.length && !seen.has(home)) { const p = q.shift(); D.blocks.forEach((b, i) => [[0, -1], [0, 1], [-1, 0], [1, 0]].forEach(d => { if (!free(p, i, p[i][0] + d[0], p[i][1] + d[1])) return; const np = p.map((x, j) => (j === i ? [x[0] + d[0], x[1] + d[1]] : x)), k = key(np); if (!seen.has(k)) { seen.set(k, [key(p), i, d]); q.push(np); } })); }
    assert(seen.has(home), 'unsolvable');
    const path = []; for (let k = home; seen.get(k); k = seen.get(k)[0]) path.unshift(seen.get(k).slice(1));
    for (const [i, d] of path) {
      t += 450;
      const hp = inside(g, i), x = hp[0] + (s.pz.pos[i][1] - D.blocks[i].c) / D.n, y = hp[1] + (s.pz.pos[i][0] - D.blocks[i].r) / D.n;
      s = react(s, { type: 'down', x, y }, t); s = react(s, { type: 'up', x: x + d[1] * 0.1, y: y + d[0] * 0.1 }, (t += 40));
    }
    assert(!s.pz && shown(s) === 'celebrate' && s.act && s.act.k === 'pop' && s.act.i === small, 'the solve does not pop the block back');
    const b = u => (pose(s, t + u).toy?.blocks || [])[small] || [0, 0, 1, 1, 1];
    assert(b(10)[4] < 1 && b(200)[4] === 1 && b(200)[1] < 0, 'the pop is not a fade-in with the hop');
    assert(render(g, pose(settle(s, t).s, t + 5000)) === render(g, { size: SIZE }), 'not back to the still');
  }
  return `${full.length} gapless buddies`;
});

test('x-ray: the ground is its own piece inset 4% on the paper, and paper shows between the pieces (no shadows)', () => {
  for (const g of G.slice(0, 20)) {
    const x = play(g, [[50, K('Shift')]]), o = pose(x.s, x.t + 300), F = frame(g, o), D = g.derived;
    const items = []; walk(F.items, it => items.push(it));
    const paper = items.find(it => it.paper), ground = items.find(it => it.ground);
    assert(paper && paper.fill === css(D.art.paper) && ground && Math.abs(ground.x - 4) < 1e-9 && Math.abs(ground.w - 92) < 1e-9 && ground.rx === 15, 'ground is not inset 4% on paper');
    assert(items.filter(it => it.paper).length === 1 + D.blocks.length, 'no paper mat under every piece');
    const svg = render(g, o);
    assert(!/filter|shadow|blur/.test(svg), 'x-ray draws a shadow');
    // every block stays on the sheet and inside the ground's inset
    for (let i = 0; i < D.blocks.length; i++) {
      const b = D.blocks[i], q = o.toy.blocks[i], cx = (b.c + b.w / 2) / D.n + q[0], hw = (b.w / D.n / 2) * q[3];
      assert(cx - hw >= 0.04 - 1e-9 && cx + hw <= 0.96 + 1e-9, `block ${i} leaves the inset`);
    }
  }
});

/* ---------------------------------------------------------------- 1.7: one buddy, eye arcs, foreshortening, bigger eyes */

test('1.7 one buddy: mid-squash, mid-pull and mid-shake the toy draws exactly one tile, one face and one pair of eyes', () => {
  let n = 0;
  for (const g of G) {
    const { F } = scripts(g);
    const cases = [
      { steps: [[50, { type: 'move', x: F[0], y: F[1] }], [120, { type: 'down', x: F[0], y: F[1] }], [60, { type: 'up', x: F[0], y: F[1] }], [60, { type: 'tick' }]], act: 'squash' },
      { steps: [[50, { type: 'move', x: 0.5, y: 0.5 }], [20, { type: 'down', x: 0.5, y: 0.5 }], [60, { type: 'move', x: 0.62, y: 0.4 }]], act: 'pull' },
      { steps: [[50, K('d')], [200, { type: 'tick' }]], act: 'dizzy' },
    ];
    for (const c of cases) {
      const r = play(g, c.steps), o = pose(r.s, r.t);
      assert(r.s.act && r.s.act.k === c.act, `${c.act} not running (${r.s.act && r.s.act.k})`);
      if (c.act !== 'dizzy') assert(o.toy && o.toy.tile, `${c.act}: no tile transform`);
      const svg = render(g, { ...o, scheme: 'light' });
      const count = re => (svg.match(re) || []).length;
      assert(count(/<svg/g) === 1, `${c.act}: ${count(/<svg/g)} svgs`);
      assert(count(/data-eye="l"/g) === 1 && count(/data-eye="r"/g) === 1, `${c.act}: eyes drawn ${count(/data-eye=/g)} times (${g.hash})`);
      assert(count(/clip-path="url\(/g) === 1, `${c.act}: ${count(/clip-path="url\(/g)} tile layers`);
      let faces = 0, grounds = 0; walk(frame(g, o).items, it => { if (it.face && it.k === 'path') faces++; if (it.ground) grounds++; });
      assert(faces === 1 && grounds === 1, `${c.act}: ${faces} faces, ${grounds} grounds`);
      n++;
    }
  }
  return `${n} mid-reaction frames; the ABX print under the toy is covered in abx/test.mjs`;
});

/** The eye offset (toy.look) through one pointer move, every 4ms. */
function gazePath(g, from, to, o = {}) {
  let s = initToy(g, { size: SIZE, ...o });
  s = react(s, { type: 'move', ...from }, 0); s = react(s, { type: 'tick' }, 600);
  s = react(s, { type: 'move', ...to }, 700);
  const pts = []; for (let t = 700; t <= 700 + MS.gaze + 8; t += 4) { const L = (pose(s, t).toy || {}).look || [0, 0]; pts.push(L); }
  return pts;
}
const bowOf = pts => {
  const a = pts[0], b = pts[pts.length - 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let dev = 0, at = null; for (const p of pts) { const d = ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / (L || 1); if (Math.abs(d) > Math.abs(dev)) { dev = d; at = p; } }
  return { L, dev, rel: Math.abs(dev) / (L || 1), at };
};

test('1.7 eye arcs: a gaze move travels on a gentle arc (bowed off the straight line), lands on target; reduced motion snaps', () => {
  let worst = 1, best = 0, n = 0, tight = 0;
  for (const g of G) {
    for (const [from, to] of [[{ x: 0.05, y: 0.5 }, { x: 0.95, y: 0.1 }], [{ x: 0.1, y: 0.9 }, { x: 0.9, y: 0.6 }], [{ x: 0.5, y: 0.5 }, { x: 0.98, y: 0.5 }]]) {
      const pts = gazePath(g, from, to), B = bowOf(pts);
      if (B.L < 0.02) { tight++; continue; } // little room to look: the arc rides the face's edge (the clamp) and flattens
      // non-linear: the midpoint sits off the chord by a visible share of the move
      assert(B.rel > 0.08 && B.rel <= GAZE_BOW + 0.01, `bow ${B.rel.toFixed(3)} of the move (${g.hash})`);
      const end = pts[pts.length - 1], want = gazePath(g, to, to).at(-1);
      assert(Math.hypot(end[0] - want[0], end[1] - want[1]) < 1e-9, 'the arc does not land on its target');
      // inside the face throughout
      for (const p of pts) { const c = clampLook(g, SIZE, p); assert(Math.hypot(c[0] - p[0], c[1] - p[1]) < 1e-9, 'the arc leaves the face'); }
      worst = Math.min(worst, B.rel); best = Math.max(best, B.rel); n++;
    }
    // a move through the centre (key left, then key right) bows up, toward the brow
    let s = initToy(g, { size: SIZE }); s = react(s, K('ArrowLeft'), 0); s = react(s, { type: 'tick' }, 600); s = react(s, K('ArrowRight'), 700);
    const mid = (pose(s, 700 + MS.gaze).toy || {}).look;
    if (mid && clampLook(g, SIZE, [-0.05, 0])[0] < -0.01) assert(mid[1] < -1e-4, `a level move does not bow up (${mid})`);
    // reduced motion: no tween, so no arc: the very next frame is the target
    const R = gazePath(g, { x: 0.05, y: 0.5 }, { x: 0.95, y: 0.1 }, { reduced: true });
    assert(R.every(p => p[0] === R[0][0] && p[1] === R[0][1]), 'reduced motion tweens the gaze');
  }
  return `${n} moves (${tight} short moves on tight faces skipped): bow ${worst.toFixed(3)}–${best.toFixed(3)} of the move at its middle (GAZE_BOW ${GAZE_BOW}, eased)`;
});

test('1.7 foreshortening: eyes narrow toward the edge of their range along the way they look (to 80% at the edge), dots and pills', () => {
  const kinds = new Set();
  for (const g of G) {
    const ext = d => clampLook(g, SIZE, [d[0] * 0.2, d[1] * 0.2]);
    const L = ext([-1, 0]), R = ext([1, 0]), U = ext([0, -1]), D = ext([0, 1]);
    if (Math.hypot(...L) < 0.005) continue;
    const fl = foreshorten(g, SIZE, L), fu = foreshorten(g, SIZE, U), fr = foreshorten(g, SIZE, R), fd = foreshorten(g, SIZE, D);
    assert(Math.abs(fl[0] - FORE_MIN) < 0.01 && fl[1] === 1 && Math.abs(fr[0] - FORE_MIN) < 0.01, `left/right edge narrows width only: ${fl} ${fr}`);
    assert(Math.abs(fu[1] - FORE_MIN) < 0.01 && fu[0] === 1 && Math.abs(fd[1] - FORE_MIN) < 0.01, `top/bottom edge narrows height only: ${fu} ${fd}`);
    const half = foreshorten(g, SIZE, [L[0] / 2, 0]);
    assert(half[0] > 0.93 && half[0] < 1, `halfway already narrow: ${half}`);
    assert(foreshorten(g, SIZE, [0, 0]).join() === '1,1', 'at rest the eyes narrow');
    // drawn: the toy at the left edge passes fore, and the eye's transform squeezes x only
    let s = initToy(g, { size: SIZE }); s = react(s, K('ArrowLeft'), 0); const o = pose(s, 2000);
    assert(o.toy.fore && o.toy.fore[0] < 0.85, `the toy did not pass fore (${JSON.stringify(o.toy)})`);
    const eyes = []; walk(frame(g, o).items, it => { if (it.k === 'eye') eyes.push(it); });
    const B0 = eyeBoxes(g, SIZE).eyes[0]; // 1.7.2: drawn at real size (a stadium), so the narrowing is in w, not a transform
    assert(eyes.length === 2 && eyes.every(e => e.w / (B0.w * 100) < 0.85 && Math.abs(e.h / (B0.h * 100) - 1) < 1e-9), `drawn eye ${eyes.map(e => `${e.w}x${e.h}`)} vs ${B0.w * 100}x${B0.h * 100}`);
    kinds.add(g.features.eyes);
  }
  assert(kinds.has('dot') && kinds.has('pill'), `kinds tested ${[...kinds]}`);
  return `${[...kinds].join(' + ')}; FORE_MIN ${FORE_MIN}`;
});

test('1.7.1 bigger eyes: drawn 13–25% larger (EYE_GROW 1.25, refitted; median +25% at >= 48px); no clips at 18–96px in rest, states, or at any toy look extreme', () => {
  const H = Array.from({ length: 1000 }, (_, i) => genome(hashFromId(`buddy-${i}`)));
  let lo = 9, hi = 0, looks = 0;
  for (const g of H) {
    for (const z of [18, 20, 24, 28, 32, 36, 48, 64, 96]) {
      assert(!eyesClip(g, z), `eyes clip at ${z}px (${g.hash})`);
      const cls = z < 24 ? 'mini' : z < 32 ? 'small' : 'full', r = eyeBoxes(g, z).e / g.derived.face.eyes[cls].e;
      lo = Math.min(lo, r); hi = Math.max(hi, r);
    }
  }
  assert(lo >= 1.13 && hi <= EYE_GROW + 1e-9, `growth ${lo}–${hi}`);
  const big = H.map(g => eyeBoxes(g, 96).e / g.derived.face.eyes.full.e).sort((a, b) => a - b);
  assert(big[500] >= 1.249, `median growth at 96px ${big[500]}`);
  // toy look extremes, foreshortened: every eye point stays on the face block at 48 and 96
  for (const g of G) for (const z of [48, 96]) for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2, L = clampLook(g, z, [Math.cos(a) * 0.2, Math.sin(a) * 0.2]);
    const p = rpose(g, { size: z, toy: { look: L, fore: foreshorten(g, z, L) } }).pose;
    for (const pts of eyePoints(g, z, p)) for (const [x, y] of pts) assert(blockAt(g, x, y, z) === g.derived.fbI, `eye leaves the face at ${z}px looking ${k}/16 (${g.hash})`);
    looks++;
  }
  return `1,000 buddies x 9 sizes: 0 clips, growth ${lo.toFixed(3)}–${hi.toFixed(3)}; ${looks} look extremes on the face`;
});

test('1.7.2 toy blinks: 180ms (close 60, hold 30, open 90) never thinner than the stroke; reduced motion = one closed frame, no tween', () => {
  for (const g of G.slice(0, 20)) {
    let s = initToy(g, { size: SIZE }); s = react(s, { type: 'visible' }, 1000);
    if (!s.bl) continue; // a sly wink instead
    assert(s.bl.d === 180, `blink ${s.bl.d}ms`);
    assert(pose(s, 1060).toy.blink[0] === 0 && pose(s, 1085).toy.blink[0] === 0, 'not closed through the hold');
    let r = initToy(g, { size: SIZE, reduced: true }); r = react(r, { type: 'visible' }, 1000);
    assert(r.bl && r.bl.snap, 'reduced motion does not blink');
    const ys = []; for (let t = 1000; t < 1000 + MS.reducedBlink; t += 10) ys.push(pose(r, t).toy.blink[0]);
    assert(ys.every(y => y === 0), `reduced blink tweens: ${ys}`);
    const st = status(r, 1001); assert(!st.anim && st.wake === 1000 + MS.reducedBlink, `reduced blink runs rAF or never reopens (${JSON.stringify(st)})`);
    r = react(r, { type: 'tick' }, 1000 + MS.reducedBlink + 1); assert(!(pose(r, 1000 + MS.reducedBlink + 1).toy || {}).blink, 'reduced blink never reopens');
  }
});

/* ---------------------------------------------------------------- 1.7.3: feel, life sim, modes, wall */

const pullAt = (g, size, d, ang = 0) => {
  let s = initToy(g, { size }); const a = (ang * Math.PI) / 180, x0 = 0.5, y0 = 0.5;
  s = react(s, { type: 'move', x: x0, y: y0 }, 1000); s = react(s, { type: 'down', x: x0, y: y0 }, 1100);
  for (let k = 1; k <= 10; k++) s = react(s, { type: 'move', x: x0 + Math.cos(a) * d * k / 10, y: y0 + Math.sin(a) * d * k / 10 }, 1100 + k * 40);
  return s;
};
test('1.7.3 pull in tile units (audit P1-5): a 25%-of-tile drag stretches >= 12% at 160, 433 and 720px, never past 20%', () => {
  for (const g of G.slice(0, 20)) for (const size of [160, 433, 720]) {
    const s = pullAt(g, size, 0.25), st = s.act && s.act.k === 'pull' ? s.act.st : 0;
    assert(st >= 0.12 && st <= 0.2, `25% drag at ${size}px stretches ${st}`);
    const far = pullAt(g, size, 0.9).act.st; assert(far <= 0.2 + 1e-9, `a long drag stretches ${far}`);
  }
});

test('1.7.3 release (audit P1-6): a slow let-go always springs back (even past 20% of the tile); only a fast throw (> 0.8 tiles/s) swipes; a throw overshoots more', () => {
  for (const g of G.slice(0, 20)) {
    // slow: pull 40% over 400ms, hold still 300ms, let go: spring back, no slide
    let s = pullAt(g, 400, 0.4); const tUp = 1100 + 10 * 40 + 300;
    s = react(s, { type: 'tick' }, tUp - 1); s = react(s, { type: 'up', x: 0.9, y: 0.5 }, tUp);
    assert(s.act && s.act.k === 'release' && s.last === 'pull', `a slow far pull did not spring back (${s.last})`);
    let peak = 0; for (let t = tUp; t < tUp + 600; t += 8) { const m = pose(s, t).toy?.tile?.m; if (m) peak = Math.max(peak, Math.abs(m[0] - 1), Math.abs(m[3] - 1)); }
    assert(peak <= 0.2 + 1e-6 + 0.05, `release goes past 20%: ${peak}`);
    // fast: the same distance in 60ms, released at once: a slide
    let f = initToy(g, { size: 400 }); f = react(f, { type: 'move', x: 0.3, y: 0.5 }, 1000); f = react(f, { type: 'down', x: 0.3, y: 0.5 }, 1100);
    f = react(f, { type: 'move', x: 0.5, y: 0.5 }, 1130); f = react(f, { type: 'move', x: 0.7, y: 0.5 }, 1160); f = react(f, { type: 'up', x: 0.7, y: 0.5 }, 1165);
    assert(f.last === 'slide', `a fast throw did not swipe (${f.last})`);
    // a flick that stays short (< 15%) springs back, and harder than a slow let-go
    const rel = v => { let q = pullAt(g, 400, 0.1); const t1 = 1100 + 400 + (v ? 0 : 300); q = react(q, { type: 'tick' }, t1 - 1); return react(q, { type: 'up', x: 0.6, y: 0.5 }, t1).act; };
    const slow = rel(false), fast = rel(true);
    assert(slow.k === 'release' && fast.k === 'release' && Math.abs(fast.v0 || 0) > Math.abs(slow.v0 || 0), `the throw does not feed the spring (${slow.v0} vs ${fast.v0})`);
  }
  return `swipe = > ${SWIPE.speed} tiles/s and > ${SWIPE.dist * 100}% of the tile`;
});

test('1.7.3 life sim: deterministic, ~80% idle, never offline, moods only from idle, rare needs-you/error clear by themselves, temperament sets the pace, never in lockstep', () => {
  const H = Array.from({ length: 120 }, (_, i) => genome(hashFromId(`buddy-${i}`)));
  const count = {}, per = {}; let n = 0;
  for (const g of H) {
    const tp = behaviour(g).temperament; per[tp] = per[tp] || { idle: 0, all: 0 };
    let prev = null, rareAt = null;
    for (let t = 0; t < 1800000; t += 1000) {
      const x = lifeAt(g, t), nm = lifeName(x) || 'idle';
      assert(JSON.stringify(x) === JSON.stringify(lifeAt(g, t)), 'not deterministic');
      assert(nm !== 'offline', 'the sim inferred offline');
      if (x.mood) assert(x.state === 'idle', 'a mood over a busy state');
      if (nm === 'needs-you' || nm === 'error') { if (rareAt == null) rareAt = t; assert(t - rareAt <= 15000, `${nm} does not clear (${t - rareAt}ms)`); } else rareAt = null;
      assert(x.until > t, 'until is not in the future');
      count[nm] = (count[nm] || 0) + 1; per[tp].all++; if (nm === 'idle') per[tp].idle++; n++; prev = nm;
    }
  }
  const idle = count.idle / n;
  assert(idle > 0.75 && idle < 0.9, `idle share ${idle}`);
  for (const k of ['thinking', 'working', 'speaking', 'glad', 'needs-you', 'error']) assert(count[k] > 0, `never ${k}`);
  assert(per.bright.idle / per.bright.all < per.calm.idle / per.calm.all, 'bright is not busier than calm');
  // never in lockstep: across 120 buddies the change times differ
  const firsts = new Set(H.map(g => lifeAt(g, 0).until)), phases = new Set(H.map(g => phaseOf(g)));
  assert(firsts.size === H.length && phases.size === H.length, `buddies share clocks (${firsts.size} distinct)`);
  const L = createLife(H[0]); const seen = []; L.on('change', v => seen.push(v)); L.tick(0); L.pause(); L.tick(10); assert(seen.at(-1) === null, 'pause does not go idle');
  L.resume(5000, 10); assert(L.tick(4000).name === null && L.paused, 'resumed early'); L.tick(5011); assert(!L.paused, 'never resumed');
  return `idle ${(idle * 100).toFixed(1)}%; ${Object.entries(count).map(([k, v]) => `${k} ${((v / n) * 100).toFixed(1)}%`).join(', ')}`;
});

test('1.3.1 solo life: a single toy (life: true, no wall) makes its first move 3-6s after mount, seeded per buddy; it opens idle and then runs the normal day; life: { solo: false } and walls keep the shared clock', () => {
  const H = Array.from({ length: 50 }, (_, i) => genome(hashFromId(`buddy-${i}`))), firsts = [];
  for (const g of H) {
    // pure: idle at 0, first non-idle at SOLO_FIRST, deterministic, and afterwards exactly lifeAt's day shifted
    const S = soloLife(g, 0, 0), x0 = S(0);
    assert(lifeName(x0) === null && x0.until >= SOLO_FIRST[0] && x0.until <= SOLO_FIRST[1], `${g.hash}: opens ${lifeName(x0)} until ${x0.until}`);
    assert(JSON.stringify(S(x0.until)) === JSON.stringify(soloLife(g, 0, 0)(x0.until)) && soloOffset(g) === soloOffset(g), 'not deterministic');
    const off = soloOffset(g); for (let t = 0; t < 600000; t += 7000) assert(lifeName(S(t)) === lifeName(lifeAt(g, t + off)), 'solo is not the normal schedule, shifted');
    // started at any clock time (a page loaded a while ago): same first move, relative to mount
    const late = soloLife(g, 0, 12345)(12345); assert(late.until - 12345 === x0.until, 'solo depends on the page clock');
    // the DOM toy: mounted at a random page time, first change between 3 and 6s later
    const B = fakeBrowser(), old = globalThis.window; globalThis.window = B.W;
    try {
      B.advance(1000 + (firsts.length * 7919) % 50000);
      const t0 = B.now(), t = createToy(B.el(), g, { size: 160, life: true });
      let first = null;
      for (let k = 0; k < 800 && first == null; k++) { B.advance(10); if (t.name) first = B.now() - t0; }
      assert(first != null && first >= SOLO_FIRST[0] && first <= SOLO_FIRST[1] + 20, `${g.hash}: first move at ${first}ms`);
      firsts.push(first);
      t.destroy();
    } finally { B.restore(); globalThis.window = old; }
  }
  assert(new Set(firsts).size > 40, 'single toys move in lockstep');
  // opting out and walls: the shared, hash-staggered clock, untouched by 1.3.1
  const g = H.find(x => lifeName(lifeAt(x, 0)) === null && lifeAt(x, 0).until > 20000), B = fakeBrowser(), old = globalThis.window; globalThis.window = B.W;
  try {
    const a = createToy(B.el(), g, { size: 160, life: { solo: false } }), w = createToy(B.el(), g, { size: 96, wall: true, life: { seed: 0 } });
    B.advance(SOLO_FIRST[1] + 500);
    assert(a.name === null && w.name === null && a.name === lifeName(lifeAt(g, B.now())), 'opt-out or wall left the shared clock');
    a.destroy(); w.destroy();
  } finally { B.restore(); globalThis.window = old; }
  return `50 buddies: first move ${Math.min(...firsts)}..${Math.max(...firsts)}ms after mount`;
});

/** A fake browser with a controllable clock, for the DOM layer (createToy, createWall). */
function fakeBrowser() {
  let clock = 0; const timers = []; let id = 0, rafs = new Map();
  const ios = [];
  const doc = { hidden: false, L: {}, addEventListener(k, f) { (this.L[k] = this.L[k] || []).push(f); }, removeEventListener() {}, getElementById: () => ({}), createElement: () => ({}), head: { appendChild() {} } };
  const W = { navigator: {}, performance: { now: () => clock }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), document: doc,
    requestAnimationFrame: cb => { const k = ++id; rafs.set(k, cb); return k; }, cancelAnimationFrame: k => rafs.delete(k),
    IntersectionObserver: class { constructor(cb) { this.cb = cb; this.els = []; ios.push(this); } observe(el) { this.els.push(el); } disconnect() {} } };
  const st = globalThis.setTimeout, ct = globalThis.clearTimeout;
  globalThis.setTimeout = (f, ms) => { const k = ++id; timers.push({ k, at: clock + (ms || 0), f }); return k; };
  globalThis.clearTimeout = k => { const i = timers.findIndex(x => x.k === k); if (i >= 0) timers.splice(i, 1); };
  const advance = ms => { const end = clock + ms; for (;;) { timers.sort((a, b) => a.at - b.at); const x = timers[0]; if (!x || x.at > end) break; timers.shift(); clock = x.at; x.f(); const R = [...rafs]; rafs.clear(); R.forEach(([, cb]) => cb()); } clock = end; const R = [...rafs]; rafs.clear(); R.forEach(([, cb]) => cb()); };
  const el = () => { const e = { innerHTML: '', style: {}, attrs: {}, L: {}, cls: new Set(), classList: { add(c) { e.cls.add(c); } }, setAttribute(k, v) { e.attrs[k] = v; }, getAttribute(k) { return e.attrs[k]; }, addEventListener(k, f) { (e.L[k] = e.L[k] || []).push(f); }, removeEventListener() {}, contains: () => false, firstElementChild: null, getBoundingClientRect: () => ({ left: 0, top: 0, width: 160, height: 160 }), hasPointerCapture: () => false, setPointerCapture() {} }; return e; };
  return { W, doc, el, advance, ios, now: () => clock, restore() { globalThis.setTimeout = st; globalThis.clearTimeout = ct; } };
}

test('1.7.3 setMode overrides the sim through the renderer\'s own transitions; input pauses the sim; ~6s idle resumes it', () => {
  const B = fakeBrowser(), old = globalThis.window; globalThis.window = B.W;
  try {
    const g = G[0], e = B.el(), t = createToy(e, g, { size: 160, life: true }), solo = soloLife(g, 0, 0); // 1.3.1: a single toy runs its solo clock
    t.setMode('thinking'); B.advance(16);
    assert(shown(t.state) === 'thinking' && t.state.rt && t.state.rt.k.state === 'thinking', 'setMode did not set thinking');
    assert(t.state.prev && t.state.prev.k, 'setMode does not transition from the previous expression');
    B.advance(RESUME_MS + 50);
    assert(t.name === lifeName(solo(B.now())), `after ~6s idle the sim did not resume (${t.name})`);
    t.setMode('glad'); B.advance(16); assert(shown(t.state) === 'glad', 'mood mode');
    t.setMode('auto'); B.advance(16); assert(t.name === lifeName(solo(B.now())), 'auto did not hand back');
    // input pauses the sim (idle while someone plays), then it resumes
    const busy = G.find(x => { const S = soloLife(x, 0, 0); for (let q = 0; q < 600000; q += 1000) if (S(q).state === 'working' && S(q).until - q > 9000) return true; return false; }), S2 = soloLife(busy, 0, 0);
    let tw = 0; for (let q = 0; q < 600000; q += 1000) if (S2(q).state === 'working' && S2(q).until - q > 9000) { tw = q; break; }
    const B2 = fakeBrowser(); globalThis.window = B2.W;
    const E2 = B2.el(), t2 = createToy(E2, busy, { size: 160, life: true }); B2.advance(tw + 16);
    assert(t2.name === 'working', `sim not driving (${t2.name})`);
    E2.L.pointermove.forEach(f => f({ clientX: 80, clientY: 80, pointerType: 'mouse' })); B2.advance(16);
    assert(t2.name === null && shown(t2.state) === 'idle', 'input does not pause the sim');
    B2.advance(RESUME_MS - 1000); assert(t2.name === null, 'resumed before ~6s idle');
    B2.advance(1100); assert(t2.name === lifeName(S2(B2.now())), 'the sim did not resume after ~6s idle');
    B2.restore();
  } finally { B.restore(); globalThis.window = old; }
});

test('1.7.3 wall: only on-screen tiles run, at most 8 (and ~20%) show a sim state at once, never two errors, all hold while the tab is hidden', () => {
  const B = fakeBrowser(), old = globalThis.window; globalThis.window = B.W;
  try {
    const H = Array.from({ length: 60 }, (_, i) => genome(hashFromId(`wall-${i}`)));
    const items = H.map(g => ({ el: B.el(), genome: g, size: 120 })), wall = createWall({ items });
    const io = B.ios[0];
    io.cb(items.slice(0, 48).map(it => ({ target: it.el, isIntersecting: true }))); // 48 on screen, 12 off
    let maxActive = 0, maxErr = 0, sum = 0, k = 0;
    for (let step = 0; step < 900; step++) {
      B.advance(1000);
      const st = wall.stats();
      maxActive = Math.max(maxActive, st.active); maxErr = Math.max(maxErr, st.errors); sum += st.active; k++;
      assert(st.active <= Math.min(WALL_MAX_MOVING, Math.round(48 * 0.2)), `${st.active} tiles busy (cap ${st.cap})`);
      for (let i = 48; i < 60; i++) assert(!wall.toys[i].name && !wall.toys[i].animating, 'an off-screen tile runs');
    }
    assert(maxErr <= 1, `${maxErr} errors on screen`);
    assert(maxActive >= 3, `the wall barely lives (max ${maxActive} busy)`);
    B.doc.hidden = true; (B.doc.L.visibilitychange || []).forEach(f => f()); B.advance(3000);
    assert(wall.toys.every(t => !t.animating), 'a tile animates in a hidden tab');
    assert(wall.stats().active === 0, 'sim states kept while hidden');
    wall.destroy();
    return `48 visible of 60: busy max ${maxActive}, mean ${(sum / k).toFixed(1)} (cap ${WALL_MAX_MOVING}); errors max ${maxErr}`;
  } finally { B.restore(); globalThis.window = old; }
});

test('1.7.3 DOM: touch "own" arms from the first touch (P1-7); the ? card and notes sit inside the tile (P1-9); a drag never selects text (P1-8); fluid fills the frame and resizes in place (P1-10)', () => {
  const B = fakeBrowser(), old = globalThis.window; globalThis.window = B.W;
  try {
    const g = G[2], e1 = B.el(), t1 = createToy(e1, g, { size: 200 }), e2 = B.el(), t2 = createToy(e2, g, { size: 200, touch: 'own', fluid: true, name: 'Trench Trawler' });
    assert(e1.style.touchAction === 'manipulation' && e2.style.touchAction === 'none', `touch-action ${e1.style.touchAction} / ${e2.style.touchAction}`);
    let prevented = false; e2.L.pointerdown.forEach(f => f({ button: 0, pointerType: 'touch', cancelable: true, preventDefault() { prevented = true; }, clientX: 100, clientY: 100, pointerId: 1 }));
    assert(prevented, 'the first touch on an owned tile is left to the browser');
    assert(e1.L.selectstart, 'no selectstart guard');
    e2.L.keydown.forEach(f => f({ key: '?', preventDefault() {} })); B.advance(20);
    assert(/class="bb-keys"/.test(e2.innerHTML) && !/calc\(100% \+/.test(e2.innerHTML) && !/monospace/.test(e2.innerHTML), 'the ? card is still the debug card');
    for (const k of 'trenchtrawler') e2.L.keydown.forEach(f => f({ key: k, preventDefault() {} }));
    B.advance(20);
    assert(/class="bb-note">Trench Trawler</.test(e2.innerHTML), 'the nickname note is not inside the tile');
    assert(/width="100%" height="100%"/.test(e2.innerHTML), 'fluid SVG does not fill');
    const before = t2.state.n; t2.setSize(433); assert(t2.state.size === 433 && t2.state.n >= before, 'setSize lost state');
    t1.destroy(); t2.destroy();
  } finally { B.restore(); globalThis.window = old; }
});

test('1.7.3 reduced motion under the life sim: states still change, as snaps (no from-tween)', () => {
  const B = fakeBrowser(), old = globalThis.window;
  B.W.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} }); globalThis.window = B.W;
  try {
    const g = G.find(x => { for (let q = 0; q < 600000; q += 1000) if (lifeAt(x, q).state === 'working') return true; return false; });
    let tw = 0; for (let q = 0; q < 600000; q += 1000) if (lifeAt(g, q).state === 'working') { tw = q; break; }
    B.advance(tw); const t = createToy(B.el(), g, { size: 160, life: { solo: false } }); B.advance(16); // the shared clock, to land in a known working stretch
    assert(t.name === 'working' && t.state.reduced, 'reduced motion stopped the sim');
    const o = pose(t.state, B.now() + 1); assert(!o.from && o.motion === 'still', 'the change tweens under reduced motion');
    t.destroy();
  } finally { B.restore(); globalThis.window = old; }
});

test('1.4.0 mouths: each speaking stretch (Enter, a runtime state, say) is its own seeded utterance; the same inputs replay the same mouth', () => {
  assert(TOY_VERSION === 'bb-toy 1.4.1 (2026-10-22)', TOY_VERSION);
  const mouthAt = (s, t) => (render(s.g, { ...pose(s, t), scheme: 'light' }).match(/data-mouth="lips" d="([^"]+)"/) || [])[1] || '';
  for (const g of G.slice(0, 12)) {
    const a = play(g, [[50, K('Enter')]]), b = play(g, [[50, K('Enter')]]), c = play(g, [[50, K('Enter')], [3400, K('Enter')]]);
    const o1 = pose(a.s, a.t + 900), o3 = pose(c.s, c.t + 900);
    assert(o1.state === 'speaking' && o1.speech && o1.speech.seed === `${g.hash}:${Math.round(a.t)}`, `seed ${JSON.stringify(o1.speech)}`);
    assert(JSON.stringify(o1) === JSON.stringify(pose(b.s, b.t + 900)), 'not deterministic');
    assert(o3.speech.seed !== o1.speech.seed, 'a second Enter reused the utterance');
    let differs = false;
    for (let t = 300; t < 2800 && !differs; t += 20) differs = mouthAt(a.s, a.t + t).slice(0, 40) !== mouthAt(c.s, c.t + t).slice(0, 40);
    assert(differs, 'two utterances moved the mouth identically');
    const r = play(g, [[50, { type: 'set', name: 'speaking' }]]);
    assert(pose(r.s, r.t + 500).speech.seed === `${g.hash}:${Math.round(r.t)}`, 'runtime speaking is not seeded per stretch');
    for (const st of ['idle', 'thinking', 'error']) assert(!pose(play(g, [[50, { type: 'set', name: st }]]).s, 1500).speech, `${st} has speech`);
  }
});

test('1.4.0 say(text): speaks the text (lip-synced) for its length plus SAY_TAIL, then rests idle; a DorkOS runtime state still wins', () => {
  for (const g of G.slice(0, 10)) {
    const text = 'All done. The build passed, and the site is ready for you.';
    const r = play(g, [[50, { type: 'say', text }]]), o = pose(r.s, r.t + 100);
    assert(o.state === 'speaking' && o.speech.text === text, `say did not speak: ${JSON.stringify(o.speech)}`);
    const len = speechLength(g, o.speech), end = r.s.ex.until - r.t;
    assert(end === Math.max(3000, len + SAY_TAIL), `held ${end}ms for a ${len}ms text`);
    assert(pose(r.s, r.t + end - 10).state === 'speaking', 'stopped early');
    const later = react(r.s, { type: 'tick' }, r.t + end + 50);
    assert(!pose(later, r.t + end + 50).state || pose(later, r.t + end + 50).state === 'idle', 'did not rest after the text');
    const long = play(g, [[50, { type: 'say', text: 'word '.repeat(400) }]]);
    assert(pose(long.s, long.t + 10).speech.text.length <= 280, 'text not capped');
    const d = play(g, [[50, { type: 'set', name: 'working' }], [50, { type: 'say', text: 'hi there' }]], { host: 'dorkos' });
    assert(pose(d.s, d.t + 100).state === 'working', 'say beat a DorkOS runtime state');
  }
});


test('1.4.1 reduced motion: a speaking toy (Enter, runtime, say) holds the HALF-open shape, as the site does, never the wide one; it never moves', () => {
  let n = 0;
  for (const g of G.slice(0, 30)) {
    const pl = mouthPlace(g, SIZE);
    if (pl.none) continue;
    const S = pl.S, half = JSON.stringify(mouthParams(S, 'small', 1)), wide = JSON.stringify(mouthParams(S, 'aa', 1));
    for (const steps of [[[50, K('Enter')]], [[50, { type: 'set', name: 'speaking' }]], [[50, { type: 'say', text: 'All done. The build passed!' }]]]) {
      const r = play(g, steps, { reduced: true }), o0 = pose(r.s, r.t);
      assert(o0.state === 'speaking' && o0.motion === 'still' && o0.speech && o0.speech.hold === 'half', `not held: ${JSON.stringify(o0.speech)}`);
      assert(!status(r.s, r.t).anim, 'rAF runs under reduced motion');
      const svg = render(g, o0);
      for (const dt of [0, 140, 420, 1300, 2700]) {
        const o = pose(r.s, r.t + dt), P = JSON.stringify(rpose(g, o).speech.P);
        assert(P === half && P !== wide, `${g.hash.slice(0, 10)}: held ${P === wide ? 'the WIDE shape' : 'another shape'} at +${dt}ms`);
        assert(render(g, o) === svg, 'the held mouth moved under reduced motion'); n++;
      }
    }
    // and without reduced motion the same toy still lip-syncs (opens wider than half at some point)
    const f = play(g, [[50, K('Enter')]]);
    let open = 0; for (let dt = 0; dt < 2900; dt += 20) open = Math.max(open, speechAt(g, SIZE, pose(f.s, f.t + dt).speech, dt).open);
    assert(open > 0.3, 'full motion stopped talking');
  }
  return `${n} held frames`;
});

test('1.10.2 blinks while a toy talks: a runtime speaking state held 60 s blinks at least once per temperament period (calm 9 s, bright 6 s, sly 7 s), 20 buddies', () => {
  const TMAX = { calm: 9000, bright: 6000, sly: 7000 };
  let blinks = 0;
  for (const g of G.slice(0, 20)) {
    const T = TMAX[behaviour(g).temperament], r = play(g, [[50, { type: 'set', name: 'speaking' }]]);
    let closed = false, prev = r.t;
    for (let t = r.t; t <= r.t + 60000; t += 10) {
      const o = pose(r.s, t), y = Math.min(...rpose(g, o).pose.blinkY.map((v, i) => v * (o.toy && o.toy.blink ? o.toy.blink[i] : 1))), c = y < 0.5;
      assert(o.state === 'speaking', 'stopped speaking');
      if (c && !closed) { assert(t - prev <= T + 60, `${g.hash.slice(0, 10)} (${behaviour(g).temperament}): ${t - prev}ms without a blink`); prev = t; blinks++; }
      closed = c;
    }
    assert(r.t + 60000 - prev <= T, `${g.hash.slice(0, 10)}: no blink for the last ${r.t + 60000 - prev}ms`);
  }
  return `${blinks} blinks`;
});

test('a size that is not a finite number never reaches the markup: the toy falls back to its own default', () => {
  const g = G[0], evil = '1" onload="alert(1)', dims = s => s.match(/ width="([^"]*)" height="([^"]*)"/).slice(1).join();
  for (const bad of [evil, [evil], 'abc', NaN, null]) assert(initToy(g, { size: bad }).size === 160, `initToy size ${String(bad)}`);
  assert(initToy(g, { size: '200' }).size === 200, "initToy size '200'");
  // no window here, so createToy paints the plain still
  const still = (size, clientWidth) => { const el = { clientWidth, innerHTML: '' }; createToy(el, g, { size }); return el.innerHTML; };
  assert(dims(still(evil, 0)) === '160,160' && dims(still(evil, 90)) === '90,90' && !/onload/.test(still(evil, 0)), 'createToy size');
  assert(still('200', 0) === still(200, 0), "createToy size '200' differs from 200");
});

test('size: toy.js source (the minified size is reported by the build note)', () => {
  const src = readFileSync(new URL('../src/toy.js', import.meta.url), 'utf8');
  return `${(src.length / 1024).toFixed(1)} KB source`;
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
