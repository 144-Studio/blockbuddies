// Renderer 1.10 mouth tests (ported from the build/mouth/ prototype, run against render.js + mouth.js as shipped).
//   node build/mouth-test.mjs [buddies=1000]        (zero dependencies; the collision sweep uses worker threads)
// Designer sign-off: a mouth only while speaking (its pauses and its still show the closed personality line); every
// other mode, mood and celebrate byte-identical to 1.8.2; one ink colour, O/U a ring; quiet talkers (no visible mouth
// motion) bounce 1.5% on every syllable, everyone else 3% on stressed syllables only.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { genome, hashFromId, contrast, stream, css } from '../src/genome.js';
import * as R from '../src/render.js';
import * as OLD from './render-1.8.2.js';
import * as V101 from './render-1.10.1.js';
import { lifeAt, soloOffset } from '../src/life.js';
import { Raster } from './raster.js';
import {
  mouthStyle, mouthParams, speakShapes, outlinePts, eyeCaps, gapTo, gapFloor, insideFace, clampSide, mouthLook, fitParams,
  STYLES, MOUTH_LABEL, rig3, SMALL_RIG, holeP, jawed, simplify, sequence, speaker, SYL_MS, PHRASE_SYL, PAUSE_MS, REDUCED_HOLD,
  quietTalker, BOUNCE, QUIET_BOUNCE, mouthPath,
} from '../src/mouth.js';

const { render, frame, pose, stillOptions, mouthPlace, speechAt, speechLength, MODES, STATES, MOODS, lineStroke, eyeBoxes, behaviour, BLINK_WIDEN, blinkOpen } = R;
const SIZES = [18, 24, 32, 36, 48, 64, 96, 128];
const N = +(process.argv[2] || (isMainThread ? 1000 : workerData.n));
const H = i => hashFromId(`buddy-${i}`);
const capsOf = (g, size, T, sc = [1, 1]) => eyeCaps(eyeBoxes(g, size).eyes, T, BLINK_WIDEN, sc);
const walk = (items, f) => items.forEach(x => { f(x); if (x.items) walk(x.items, f); });
const mouthGroup = F => { let m = null; walk(F.items, x => { if (x.k === 'g' && x.mouth) m = x; }); return m; };

function sweep(i, size) {
  const g = genome(H(i)), pl = mouthPlace(g, size), S = pl.S, half = pl.T / 2, out = { bad: [], none: 0, closedTalk: 0 };
  if (pl.none) { out.none = 1; return out; }
  if (pl.jaw === 0) out.closedTalk = 1;
  const floor = gapFloor(pl.T, size), caps = capsOf(g, size, pl.T);
  const shapes = speakShapes(S, size, pl.jaw).map(P => clampSide(P, pl.A, pl.T, pl.lo, pl.hi)), pts = shapes.flatMap(P => outlinePts(P, pl.A, 24));
  const gap = gapTo(caps, pts, pl.cx, pl.cy, half);
  if (gap < floor) out.bad.push(`buddy-${i} @${size}: eye gap ${gap.toFixed(2)} < ${floor.toFixed(2)}`);
  if (!insideFace(pl.inside, pts, pl.cx, pl.cy, half)) out.bad.push(`buddy-${i} @${size}: ink leaves the face`);
  for (const [x] of pts) if (x - half < pl.lo - 1e-6 || x + half > pl.hi + 1e-6) { out.bad.push(`buddy-${i} @${size}: ink past the eye pair's outer edge`); break; }
  return out;
}

if (!isMainThread) {
  const res = { bad: [], none: {}, places: 0, full: 0, closedTalk: 0 };
  for (let i = workerData.from; i < workerData.to; i++) for (const size of SIZES) {
    const r = sweep(i, size); res.places++;
    res.bad.push(...r.bad); res.closedTalk += r.closedTalk;
    if (!r.none) res.full++; else res.none[size] = (res.none[size] || 0) + 1;
  }
  parentPort.postMessage(res);
} else {
  let failed = 0, passed = 0, skipped = 0;
  // The published-GIF test needs the name lists (src/names.js) through anim.mjs -> export.mjs.
  const { existsSync } = await import('node:fs'), HAS_NAMES = existsSync(new URL('../src/names.js', import.meta.url));
  const NO_NAMES = async name => { skipped++; console.log(`skip ${name}\n     test/names.js not present (the frozen name lists are kept out of the public repo)`); };
  const test = async (name, fn) => { try { const note = await fn(); passed++; console.log(`ok   ${name}${note ? `  (${note})` : ''}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); } };
  const assert = (c, msg) => { if (!c) throw new Error(msg); };
  const EXPRS = [...STATES.map(state => ({ state })), ...MOODS.map(mood => ({ mood })), { event: 'celebrate' }];
  const NON = EXPRS.filter(x => x.state !== 'speaking');

  await test('versions: bb-render 1.10.2; genome v1 frozen (feature fingerprint 51b3fc646a663b5d)', () => {
    assert(R.RENDERER_VERSION === 'bb-render 1.10.2 (2026-10-22)', R.RENDERER_VERSION);
    const fp = createHash('sha256').update(Array.from({ length: 1000 }, (_, i) => JSON.stringify(genome(H(i)).features)).join('\n')).digest('hex').slice(0, 16);
    assert(fp === '51b3fc646a663b5d', `fingerprint moved: ${fp}`);
    return fp;
  });
  await test('every non-speaking still is byte-identical to 1.8.2: 9 modes x 3 crops x 18/24/36/96/512px x light/dark, buddy-0..149 (+ 5 variants)', () => {
    let n = 0;
    for (let i = 0; i < 150; i++) for (const v of [undefined, ...(i < 30 ? [1, 2, 3, 4, 5] : [])]) {
      const g = genome(H(i), v ? { variant: v } : undefined);
      for (const m of MODES) if (m !== 'speaking') for (const crop of ['tile', 'pad', 'bleed']) for (const size of [18, 24, 36, 96, 512]) for (const scheme of ['light', 'dark']) {
        const o = { ...stillOptions(m), size, crop, scheme };
        assert(render(g, o) === OLD.render(g, o), `buddy-${i} ${m} ${crop} ${size} ${scheme} moved`); n++;
      }
    }
    for (let i = 0; i < 30; i++) { const g = genome(H(i)); assert(render(g, { art: true, size: 1000, token: 3 }) === OLD.render(g, { art: true, size: 1000, token: 3 }), 'art moved'); }
    return `${n} stills`;
  });
  await test('every non-speaking LIVE frame is byte-identical to 1.8.2 (loops, blinks, glances, moods, celebrate, toy hover, reduced motion, transitions not touching speaking)', () => {
    let n = 0;
    for (let i = 0; i < 40; i++) {
      const g = genome(H(i));
      for (const x of NON) for (const size of [18, 36, 64, 128]) for (const o of [{}, { hover: true, motion: 'active-only' }, { motion: 'still' }]) for (let t = 0; t <= 12500; t += 625) {
        const q = { ...x, size, t, ...o }; assert(render(g, q) === OLD.render(g, q), `buddy-${i} ${JSON.stringify(q)}`); n++;
      }
      for (const a of NON) for (const b of NON) if (a !== b) for (const t of [0, 60, 130, 199]) {
        const q = { ...b, from: { ...a, t: 300 }, size: 96, t }; assert(render(g, q) === OLD.render(g, q), `transition ${JSON.stringify(q)}`); n++;
      }
    }
    return `${n} frames`;
  });
  await test(`mouth stream is its own label (${MOUTH_LABEL}); behaviour() unchanged by reading it`, () => {
    for (let i = 0; i < 200; i++) { const g = genome(H(i)), b0 = JSON.stringify(behaviour(g)); mouthStyle(g.hash); assert(JSON.stringify(behaviour(g)) === b0, 'behaviour moved'); }
    assert(stream(H(0), MOUTH_LABEL)() !== stream(H(0), 'behaviour')(), 'mouth stream equals behaviour stream');
  });
  await test('determinism: style, sequence, speech frames and SVG bytes repeat exactly; seeds give different utterances', () => {
    for (let i = 0; i < 50; i++) {
      const g = genome(H(i));
      assert(JSON.stringify(mouthStyle(g.hash)) === JSON.stringify(mouthStyle(g.hash)), 'style');
      for (let t = 0; t < 3000; t += 33) for (const sp of [undefined, { seed: `${g.hash}:7` }, { text: 'Done! All tests pass.' }]) {
        const o = { state: 'speaking', size: 96, t, speech: sp };
        assert(render(g, o) === render(genome(H(i)), { ...o }), `frame ${t}`);
      }
    }
    const qa = sequence({ seed: 'x', text: 'Done! All tests pass.' }), qb = sequence({ seed: 'x', text: 'Done! All tests pass.' });
    assert(JSON.stringify(qa) === JSON.stringify(qb), 'text sequence');
    assert(JSON.stringify(sequence({ seed: 'y', ms: 3000 })) !== JSON.stringify(sequence({ seed: 'z', ms: 3000 })), 'different seeds give the same utterance');
  });
  await test('style weights over 20,000 buddies are within the table', () => {
    const c = {}; for (let i = 0; i < 20000; i++) { const s = mouthStyle(H(i)).style; c[s] = (c[s] || 0) + 1; }
    for (const k of Object.keys(STYLES)) assert(c[k] > 0.4 * STYLES[k].weight * 200 && c[k] < 1.9 * STYLES[k].weight * 200, `${k} ${c[k]}`);
    return Object.entries(c).map(([k, v]) => `${k} ${(v / 200).toFixed(1)}%`).join(' ');
  });
  await test('only speaking has a mouth (still and live); no capsule rect is left; the speaking still is the closed personality line', () => {
    let lines = 0, n = 0;
    for (let i = 0; i < 200; i++) for (const size of [18, 24, 36, 96]) {
      const g = genome(H(i));
      for (const x of NON) for (const t of [600, 1400]) assert(!/data-mouth/.test(render(g, { ...x, size, t, hover: true })), `${JSON.stringify(x)} has a mouth`);
      const F = frame(g, { ...stillOptions('speaking'), size }), M = mouthGroup(F), pl = mouthPlace(g, size);
      let rects = 0; walk(F.items, x => { if (x.k === 'rect' && x.mouth) rects++; }); assert(!rects, 'old capsule left in');
      n++;
      if (pl.none) { assert(!M, 'a no-room buddy drew a mouth'); continue; }
      const want = mouthPath(pl.S.rest, pl);
      assert(M && M.items[0].d === want.d && want.P.bu === 0 && want.P.bl === 0, `still is not the closed line buddy-${i} @${size}`);
      assert(M.items.length === 1, 'the still has an opening');
      lines++;
    }
    return `${lines}/${n} speaking stills show the closed line; the rest have no room`;
  });
  await test('stroke = the smile stroke, round joins, eye colour (>= 3:1 on the face); the O opening is the face colour', () => {
    for (let i = 0; i < 300; i++) for (const size of [18, 36, 96]) {
      const g = genome(H(i)), { e } = eyeBoxes(g, size), T = lineStroke(e, size), fb = g.derived.blocks[g.derived.fbI];
      const pl = mouthPlace(g, size);
      if (pl.none) continue;
      const svg = render(g, { ...stillOptions('speaking'), size });
      const mm = svg.match(/<path data-mouth="lips" d="[^"]+" fill="([^"]+)" stroke="([^"]+)" stroke-width="([\d.]+)" stroke-linejoin="round"\/>/);
      assert(mm, `no round-joined mouth path buddy-${i} @${size}`);
      assert(mm[1] === mm[2] && mm[1] === css(g.derived.face.color), 'mouth is not one ink in the eye colour');
      assert(Math.abs(+mm[3] - +T.toFixed(2)) < 1e-9, `stroke ${mm[3]} != smile stroke ${T}`);
      assert(contrast(g.derived.face.color, fb.tone) >= 3, 'eye/mouth colour under the 3:1 floor');
      if (size === 96 && pl.jaw === 1) assert(pl.open === css(fb.tone), 'opening is not the face tone');
    }
  });
  await test('draw() through bb-raster (the export path) paints the mouth: the speaking still has a closed line\'s worth more eye-colour ink than idle, 60 buddies @128', () => {
    const ink = (g, o) => { const c = new Raster(128, 128); R.draw(c, g, { size: 128, ...o }); return c.rgba(); };
    const dark = (g, px) => { const c = new Raster(1, 1); c.fillStyle = css(g.derived.face.color); c.fillRect(0, 0, 1, 1); const e = c.rgba(); let n = 0; for (let i = 0; i < px.length; i += 4) if (Math.abs(px[i] - e[0]) + Math.abs(px[i + 1] - e[1]) + Math.abs(px[i + 2] - e[2]) <= 6 && px[i + 3] === 255) n++; return n; };
    let checked = 0;
    for (let i = 0; i < 60; i++) {
      const g = genome(H(i)), pl = mouthPlace(g, 128);
      if (pl.none) continue;
      const extra = dark(g, ink(g, stillOptions('speaking'))) - dark(g, ink(g, stillOptions('idle')));
      const want = 0.5 * 2 * pl.A * pl.S.rest.w * pl.T * (128 / 100) ** 2 * (pl.cls === 'full' ? 1 : 0.55);
      assert(extra >= want, `buddy-${i}: the drawn mouth has ${extra} px of ink, want >= ${want.toFixed(0)}`);
      checked++;
    }
    return `${checked} buddies`;
  });
  await test('O/U is a ring (an opening inside the lip, drawn), a touch taller than wide, wherever the jaw is full (96px)', () => {
    let rings = 0, n = 0;
    for (let i = 0; i < 500; i++) {
      const g = genome(H(i)), pl = mouthPlace(g, 96);
      if (pl.none || pl.jaw < 1) continue;
      n++;
      const P = fitParams(mouthParams(pl.S, 'oo', 1), pl), pts = outlinePts(P, pl.A, 24), xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      assert(Math.max(...ys) - Math.min(...ys) > Math.max(...xs) - Math.min(...xs), `buddy-${i}: O is wider than tall`);
      if (holeP(P, pl.A, pl.T)) rings++;
    }
    assert(rings === n, `${n - rings} of ${n} O shapes have no opening`);
    // and the renderer draws it: some live frame of a text full of o's shows the opening
    const g = genome(H(0)); let seen = false;
    for (let t = 0; t < 2500 && !seen; t += 10) seen = /data-mouth="o"/.test(render(g, { state: 'speaking', size: 128, t, speech: { text: 'Oh, who knew? Two moons, too soon.' } }));
    assert(seen, 'no ring drawn in a live O');
    return `${rings} rings at 96px`;
  });
  await test('side clamp and containment on live speech: 300 buddies @36/64/128, every 20ms of a 3s babble', () => {
    let frames = 0;
    for (let i = 0; i < 300; i++) for (const size of [36, 64, 128]) {
      const g = genome(H(i)), pl = mouthPlace(g, size);
      if (pl.none) continue;
      const caps = capsOf(g, size, pl.T), floor = gapFloor(pl.T, size);
      for (let t = 0; t < 3000; t += 20) {
        const P = fitParams(speechAt(g, size, { seed: `${g.hash}:side`, ms: 3000 }, t).P, pl), pts = outlinePts(P, pl.A, 16);
        for (const [x] of pts) assert(x - pl.T / 2 >= pl.lo - 1e-6 && x + pl.T / 2 <= pl.hi + 1e-6, `buddy-${i} @${size} t${t}: past the eye pair`);
        assert(gapTo(caps, pts, pl.cx, pl.cy, pl.T / 2) >= floor, `buddy-${i} @${size} t${t}: eye gap`);
        assert(insideFace(pl.inside, pts, pl.cx, pl.cy, pl.T / 2), `buddy-${i} @${size} t${t}: leaves the face`);
        frames++;
      }
    }
    return `${frames} frames`;
  });
  await test(`small rig (<= ${SMALL_RIG}px): steps >= 1px and every syllable alternates in the rendered speech`, () => {
    let three = 0, two = 0, one = 0, quiet = 0, n = 0;
    for (let i = 0; i < 400; i++) for (const size of [24, 32, 36]) {
      const g = genome(H(i)), pl = mouthPlace(g, size);
      n++;
      if (quietTalker(pl)) { quiet++; continue; }
      const h = w => { const ys = outlinePts(fitParams(rig3(pl.S, w), pl), pl.A, 16).map(p => p[1]); return ((Math.max(...ys) - Math.min(...ys)) * size) / 100; };
      if (pl.rig === 3) { three++; assert(h('half') - h('closed') >= 1 && h('open') - h('half') >= 1, `buddy-${i} @${size}: step < 1px`); }
      else if (pl.rig === 2) { two++; assert(h('open') - h('closed') >= 1, `buddy-${i} @${size}: < 1px`); }
      else one++;
      if (i < 60 && pl.rig >= 2) {
        const sp = { seed: `${g.hash}:s` }, q = sequence({ seed: sp.seed, ms: 6000, tempo: pl.S.tempo, expr: pl.S.expr });
        for (const s of q.syllables) {
          const seen = new Set();
          for (let t = s.t0; t < s.t1; t += 4) { const P = speechAt(g, size, sp, t).P; seen.add(P.bl === 0 ? 'closed' : P.bl >= 1.4 ? 'open' : 'half'); }
          assert(seen.has('closed') && seen.size >= 2, 'a syllable does not alternate');
          if (s.stress) assert(seen.has('open'), 'a stressed syllable never opens');
        }
      }
    }
    const p = x => ((x / n) * 100).toFixed(1) + '%';
    return `${n} buddy-sizes @24/32/36: three ${p(three)}, two ${p(two)}, stretch ${p(one)}, quiet (bounce only) ${p(quiet)}`;
  });
  await test('face bounce: 3% on stressed syllables only; a quiet talker (no room for a line, or no visible motion) 1.5% on every syllable', () => {
    let quietSeen = 0, loudSeen = 0;
    for (let i = 0; i < 400; i++) for (const size of [24, 36, 96]) {
      const g = genome(H(i)), pl = mouthPlace(g, size), qt = quietTalker(pl), fi = g.derived.fbI, mini = size < 24;
      if (qt) quietSeen++; else if (i > 40) continue; else loudSeen++;
      const sp = { seed: `${g.hash}:b`, ms: 4000 }, q = sequence({ seed: sp.seed, ms: 4000, tempo: pl.S.tempo, expr: pl.S.expr });
      let peak = 0;
      for (let t = 0; t < 4000; t += 8) {
        const { pose: p } = pose(g, { state: 'speaking', size, t, hover: true, speech: sp }), sc = mini ? p.content.sc : p.blocks[fi].sc;
        const s = q.syllables.find(s => t >= s.t0 && t < s.t1);
        if (!s || (!qt && !s.stress)) assert(Math.abs(sc - 1) < 1e-12, `bounce outside a ${qt ? '' : 'stressed '}syllable buddy-${i} @${size} t${t}`);
        assert(sc - 1 <= (qt ? QUIET_BOUNCE : BOUNCE) + 1e-12, `bounce ${sc} too big`);
        peak = Math.max(peak, sc - 1);
      }
      assert(peak > (qt ? QUIET_BOUNCE : BOUNCE) * 0.8, `no bounce buddy-${i} @${size} (${peak})`);
    }
    return `${quietSeen} quiet buddy-sizes, ${loudSeen} loud checked`;
  });
  await test('<= 32px: the rest line is short (mini shorter still) and has no skew', () => {
    for (let i = 0; i < 300; i++) {
      const g = genome(H(i)), S = mouthStyle(g.hash);
      for (const size of [18, 24, 32]) {
        const pl = mouthPlace(g, size);
        if (pl.none) continue;
        const P = simplify(jawed(S.rest, pl.jaw), pl.cls);
        assert(P.s === 0 && P.bl === 0 && P.w <= S.rest.w * (size < 24 ? 0.55 : 0.7) + 1e-9, 'not a short line');
      }
    }
  });
  await test('sequencer: syllables 90-180ms (x stress, x final), phrases 3-9, pauses 200-600ms, keys sorted, blinks >= 1.5s apart', () => {
    for (let i = 0; i < 300; i++) {
      const S = mouthStyle(H(i)), q = sequence({ seed: `${H(i)}:${i}`, ms: 8000, tempo: S.tempo, expr: S.expr });
      assert(q.phrases.length >= 2, 'too few phrases');
      for (let p = 0; p < q.phrases.length; p++) {
        const syl = q.syllables.filter(s => s.phrase === p);
        assert(syl.length >= PHRASE_SYL[0] && syl.length <= PHRASE_SYL[1], `phrase of ${syl.length}`);
        syl.forEach((s, j) => { const base = (s.t1 - s.t0) / (s.stress ? 1.2 : 1) / (j === syl.length - 1 ? 1.35 : 1); assert(base >= SYL_MS[0] * 0.85 - 1e-6 && base <= SYL_MS[1] * 1.1 + 1e-6, `syllable ${base}`); });
        if (p) { const gap = q.phrases[p].t0 - q.phrases[p - 1].t1; assert(gap >= PAUSE_MS[0] - 1e-6 && gap <= PAUSE_MS[1] + 1e-6, `pause ${gap}`); }
      }
      for (let k = 1; k < q.keys.length; k++) assert(q.keys[k].t > q.keys[k - 1].t, 'keys not strictly increasing');
      for (let k = 1; k < q.blinks.length; k++) assert(q.blinks[k] - q.blinks[k - 1] >= 1500, 'blinks too close');
    }
  });
  await test('no pops: the lips move smoothly (every outline point, per 4ms), start and end on the closed line; the default loop is seamless', () => {
    let worst = 0;
    for (let i = 0; i < 200; i++) {
      const S = mouthStyle(H(i)), sp = speaker(sequence({ seed: `${H(i)}:p`, ms: 4000, tempo: S.tempo, expr: S.expr }), S, { blink: blinkOpen });
      assert(JSON.stringify(sp.at(0).P) === JSON.stringify(S.rest), 'does not start at rest');
      let prev = outlinePts(sp.at(0).P, 1, 12);
      for (let t = 4; t <= 4000; t += 4) { const pts = outlinePts(sp.at(t).P, 1, 12); pts.forEach((p, j) => { worst = Math.max(worst, Math.hypot(p[0] - prev[j][0], p[1] - prev[j][1])); }); prev = pts; }
      assert(JSON.stringify(sp.at(3999).P) === JSON.stringify(S.rest), 'does not end at rest');
      const g = genome(H(i));
      assert(JSON.stringify(speechAt(g, 96, undefined, 0).P) === JSON.stringify(speechAt(g, 96, undefined, 3000).P), 'the 3s loop does not close');
    }
    assert(worst < 0.2, `a lip point jumped ${worst.toFixed(3)} A in 4ms`);
    return `fastest lip point ${worst.toFixed(3)} A per 4ms`;
  });
  await test(`reduced motion (motion: 'still'): the mouth snaps between <= 3 shapes held >= ${REDUCED_HOLD}ms; no bounce, no blinks; the pose never moves`, () => {
    for (let i = 0; i < 100; i++) for (const size of [36, 96]) {
      const g = genome(H(i)), seen = new Set(), p0 = JSON.stringify(pose(g, { state: 'speaking', size, t: 0, hover: true, motion: 'still' }).pose);
      let last = null, since = 0;
      for (let t = 0; t < 5000; t += 10) {
        const r = pose(g, { state: 'speaking', size, t, hover: true, motion: 'still', speech: { seed: `${g.hash}:r` } });
        assert(JSON.stringify(r.pose) === p0, 'the pose moved under reduced motion');
        const k = JSON.stringify(r.speech.P);
        seen.add(k);
        if (k !== last) { if (last !== null && t > REDUCED_HOLD) assert(since >= REDUCED_HOLD - 10, `held ${since}ms`); last = k; since = 0; } else since += 10;
      }
      assert(seen.size <= 3, `${seen.size} shapes`);
    }
  });
  await test('transitions into and out of speaking: the mouth fades and widens from the closed line over the settle (eased like every pose channel, monotone within 0.06, < 0.25 per 8ms; leaving for error it also yields to the grown, swinging eyes)', () => {
    for (let i = 0; i < 60; i++) {
      const g = genome(H(i));
      if (mouthPlace(g, 96).none) continue;
      for (const [a, b] of [['idle', 'speaking'], ['speaking', 'idle'], ['thinking', 'speaking'], ['speaking', 'error']]) {
        let prev = a === 'speaking' ? 1 : 0;
        for (let t = 0; t <= 200; t += 8) {
          const M = mouthGroup(frame(g, { state: b, from: { state: a, t: 900 }, size: 96, t })), op = M ? M.op : 0;
          assert(Math.abs(op - prev) < 0.25 && (b === 'speaking' ? op >= prev - 0.06 : op <= prev + 0.06), `${a}->${b} mouth op jumps ${prev} -> ${op} at ${t}`);
          prev = op;
        }
        assert(prev === (b === 'speaking' ? 1 : 0), `${a}->${b} ends at ${prev}`);
      }
    }
  });
  await test('toy free look: the mouth stays on the face and fades when the eyes need the room (100 buddies, 160px, 48 looks)', () => {
    let faded = 0, n = 0;
    for (let i = 0; i < 100; i++) {
      const g = genome(H(i)), size = 160, pl = mouthPlace(g, size);
      if (pl.none) continue;
      const floor = gapFloor(pl.T, size);
      for (let k = 0; k < 48; k++) {
        const a = (k / 16) * Math.PI * 2, r = [0.02, 0.04, 0.06][k % 3], look = [Math.cos(a) * r, Math.sin(a) * r];
        const F = frame(g, { state: 'speaking', size, t: 900, hover: true, motion: 'active-only', toy: { look } }), M = mouthGroup(F);
        n++;
        if (!M) { faded++; continue; }
        const L = F.pose.look.map(v => v * 100), ml = [M.m[4] + L[0], M.m[5] + L[1]];
        const P = fitParams(speechAt(g, size, undefined, 900 - 0).P, pl), pts = outlinePts(P, pl.A, 8);
        assert(insideFace(pl.inside, pts, pl.cx, pl.cy, pl.T / 2, ml), `buddy-${i} look ${look}: mouth leaves the face`);
        if (M.op > 0.999) assert(gapTo(capsOf(g, size, pl.T, F.pose.eyeSc), pts, pl.cx, pl.cy, pl.T / 2, [L[0] - ml[0], L[1] - ml[1]]) >= floor - 1e-6, `buddy-${i}: full mouth under the eyes`);
        if (M.op < 0.999) faded++;
      }
    }
    return `${n} looks, ${faded} faded`;
  });
  await test('say(text): speechLength covers the text, deterministic, lip-syncs (opens), ends on the closed line', () => {
    for (let i = 0; i < 30; i++) {
      const g = genome(H(i)), sp = { text: 'Hello! I finished the build, and every test passed.' }, ms = speechLength(g, sp);
      assert(ms > 1500 && ms < 8000 && ms === speechLength(g, sp), `length ${ms}`);
      let open = 0;
      for (let t = 0; t < ms; t += 16) open = Math.max(open, speechAt(g, 96, sp, t).open);
      assert(open > 0.3, 'never opens');
      assert(JSON.stringify(speechAt(g, 96, sp, ms + 50).P) === JSON.stringify(mouthStyle(g.hash).rest), 'does not end at rest');
    }
  });

  // ---------------------------------------------------------------- 1.10.2
  const TMAX = { calm: 9000, bright: 6000, sly: 7000 };
  const LONG = 'Hello there! I finished the build, and every test passed. Now let me tell you a rather long story about blocks, buddies, mouths and blinking, because a buddy that talks for a while should still blink like a living thing does, every few seconds, without fail.';
  await test('1.10.2 vs the frozen 1.10.1 (render-1.10.1.js): speaking stills, the default babble loop (full / active-only / still) and a resting one-space utterance are byte-identical', () => {
    let n = 0;
    for (let i = 0; i < 120; i++) {
      const g = genome(H(i));
      for (const size of [18, 24, 36, 96, 512]) for (const crop of ['tile', 'pad']) { const o = { ...stillOptions('speaking'), size, crop }; assert(render(g, o) === V101.render(g, o), `buddy-${i} speaking still ${crop} ${size} moved`); n++; }
      for (const motion of ['full', 'active-only', 'still']) for (const size of [36, 96]) for (let t = 0; t <= 9000; t += i < 20 ? 30 : 330) {
        const o = { state: 'speaking', size, t, motion, hover: true };
        assert(render(g, o) === V101.render(g, o), `buddy-${i} default loop ${motion} ${size} t=${t} moved`); n++;
      }
      for (const motion of ['full', 'active-only']) { const o = { state: 'speaking', size: 96, t: 2000, motion, speech: { text: ' ' } }; assert(render(g, o) === V101.render(g, o), `buddy-${i} one-space rest tile (${motion}) moved`); n++; }
    }
    return `${n} renders`;
  });
  await (HAS_NAMES ? test : NO_NAMES)('1.10.2 /r/1.9.0 speaking loop is frozen: re-rendered 3 s loops re-encode to the published bytes (pad-speaking-128/256.gif sha256, 8 buddies; frame 0 == the speaking still)', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const A = await import('./anim.mjs'), { encodeGIF } = await import('./gif.js');
    const D = new URL('./published/r/1.9.0/av/', import.meta.url), hs = readdirSync(D).sort();
    const pick = [0, 5, 9, 14, 18, 23, 28, 36].map(k => hs[k]);
    let n = 0;
    for (const h of pick) {
      const idx = JSON.parse(readFileSync(new URL(`${h}/index.json`, D), 'utf8')), g = genome(h);
      assert(R.speechBlinks(g, undefined, 60000) === null, 'the default loop got a blink clock');
      for (const px of [128, 256]) {
        const F = A.frames(g, 'speaking', 'pad', px, 25), want = idx.files.find(f => f.path === `pad-speaking-${px}.gif`).sha256;
        assert(A.diffCount(F[0].rgba, A.stillPixels(g, 'pad', 'speaking', px)) === 0, `${h.slice(0, 10)} ${px}: frame 0 != the speaking still`);
        const got = createHash('sha256').update(encodeGIF(F.map(f => ({ rgba: f.rgba, cs: 4 })), px, px)).digest('hex');
        assert(got === want, `${h.slice(0, 10)} pad-speaking-${px}.gif: ${got.slice(0, 12)} != published ${want.slice(0, 12)}`); n++;
      }
    }
    return `${n} GIFs match published/r/1.9.0`;
  });
  await test('1.10.2 blink clock: 60 s of continuous speaking (a held babble) and a 280-char say, 200 buddies: no gap over the temperament\'s longest period (calm 9 s, bright 6 s, sly 7 s); blinks in pauses or on closed lips; seeded', () => {
    let clock = 0, inPause = 0, mid = 0, midOpen = 0, worst = 0, winks = 0, slyClock = 0;
    for (let i = 0; i < 200; i++) {
      const g = genome(H(i)), Bh = behaviour(g), T = TMAX[Bh.temperament];
      for (const sp of [{ seed: `${g.hash}:held` }, { seed: `${g.hash}:say`, text: LONG.slice(0, 280) }]) {
        const end = sp.text ? speechLength(g, sp) : 60000, L = R.speechBlinks(g, sp, 60000);
        assert(JSON.stringify(L) === JSON.stringify(R.speechBlinks(g, { ...sp }, 60000)), 'not deterministic');
        let prev = 0;
        for (const b of L) {
          if (b.at > end) break;
          worst = Math.max(worst, (b.at - prev) / T);
          assert(b.at - prev <= T, `buddy-${i} (${Bh.temperament}) ${sp.text ? 'say' : 'babble'}: ${b.at - prev}ms without a blink before ${b.at}`);
          if (prev) assert(b.at - prev >= 1500, `buddy-${i}: two blinks ${b.at - prev}ms apart`);
          prev = b.at;
          if (b.src !== 'clock') continue;
          clock++; if (Bh.temperament === 'sly') { slyClock++; if (b.wink != null) winks++; } else assert(b.wink == null, 'a wink off sly');
          const o = Math.max(...[45, 75, 105].map(d => speechAt(g, 96, sp, b.at + d).open));
          if (b.pause) { inPause++; assert(o < 1e-9, `buddy-${i}: a pause blink over an open mouth (${o})`); } else { mid++; midOpen = Math.max(midOpen, o); }
        }
        if (!sp.text) assert(end - prev <= T, `buddy-${i}: ${end - prev}ms without a blink at the end`);
      }
    }
    assert(inPause / clock > 0.95, `only ${inPause}/${clock} clock blinks in pauses`);
    assert(midOpen < 0.35, `a mid-phrase blink over an open mouth (${midOpen.toFixed(2)})`);
    assert(winks > 0.15 * slyClock && winks < 0.45 * slyClock, `sly winks ${winks}/${slyClock}`);
    return `${clock} clock blinks: ${inPause} in pauses, ${mid} mid-phrase (lips open <= ${midOpen.toFixed(2)}); worst gap ${(worst * 100).toFixed(0)}% of the period max; sly winks ${winks}/${slyClock}`;
  });
  await test('1.10.2 blink clock is what pose() draws: 24 buddies x 60 s (160px, active-only and full): every blink onset is a listed blink; gaps <= period max', () => {
    let seen = 0;
    for (let i = 0; i < 24; i++) {
      const g = genome(H(i)), Bh = behaviour(g), T = TMAX[Bh.temperament], sp = { seed: `${g.hash}:held` };
      const L = R.speechBlinks(g, sp, 60000), starts = new Set(L.map(b => b.at));
      for (const motion of ['active-only', 'full']) {
        let closed = false, prev = 0;
        for (let t = 0; t <= 60000; t += 10) {
          const y = Math.min(...pose(g, { state: 'speaking', size: 160, t, motion, hover: true, speech: sp }).pose.blinkY), c = y < 0.5;
          if (c && !closed) {
            assert([...starts].some(a => t - a >= 0 && t - a <= 60), `buddy-${i} ${motion}: a blink at ${t} not on the clock`);
            assert(t - prev <= T + 60, `buddy-${i} ${motion}: ${t - prev}ms gap`); prev = t; seen++;
          }
          closed = c;
        }
        assert(60000 - prev <= T, `buddy-${i} ${motion}: no blink for the last ${60000 - prev}ms`);
      }
    }
    return `${seen} drawn blinks`;
  });
  // Runs checks (JS expressions) in their own processes, with a time limit; g is buddy-1.
  const inOwnProcess = cases => {
    const src = f => JSON.stringify(new URL(`../src/${f}.js`, import.meta.url).href);
    for (let k = 0; k < 8; k++) {
      const list = cases.filter((_, i) => i % 8 === k);
      const code = `import { render, speechLength, speechBlinks } from ${src('render')}; import { sequence } from ${src('mouth')}; import { genome, hashFromId } from ${src('genome')}; const g = genome(hashFromId('buddy-1')), bad = [];\n${list.map(c => `if (!(${c})) bad.push(${JSON.stringify(c)});`).join('\n')}\nconsole.log(JSON.stringify(bad));`;
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { timeout: 30000, encoding: 'utf8' });
      assert(!r.error && r.status === 0, `${r.error ? r.error.code : r.stderr.slice(0, 300)} in: ${list.join(' | ').slice(0, 600)}`);
      assert(r.stdout.trim() === '[]', r.stdout.slice(0, 600));
    }
    return `${cases.length} cases`;
  };
  await test('speech.ms: a finite number up to 600,000; anything else counts as not given', () => {
    const len = (ms, o = "seed: 'a'") => `speechLength(g, { ${o}, ms: ${ms} })`, text = "text: 'Hi there.'";
    return inOwnProcess([
      ...Object.entries({ Infinity: 6000, '-Infinity': 6000, NaN: 6000, "'Infinity'": 6000, "'abc'": 6000, "''": 6000, null: 6000, undefined: 6000, 0: 6000, '-5': 1000, 999: 1000, 1000: 1000, "'3000'": 3000,
        599999: 599999, 600000: 600000, 600001: 600000, "'600001'": 600000, '1e9': 600000, 'Number.MAX_VALUE': 600000 }).map(([ms, want]) => `${len(ms)} === ${want}`),
      ...['Infinity', '-Infinity', 'NaN', "'abc'", '-5', '0', 'undefined'].map(ms => `${len(ms, text)} === speechLength(g, { ${text} })`),
      ...Object.entries({ 599999: 599999, 600000: 600000, 600001: 600000, '1e9': 600000 }).map(([ms, want]) => `${len(ms, text)} === ${want}`),
      ...['Infinity', 'NaN', '-5', "'abc'", '1e9'].map(ms => `render(g, { state: 'speaking', size: 96, t: 500, speech: { seed: 'a', ms: ${ms} } }).startsWith('<svg')`),
    ]);
  });
  await test('speech.ms: render.js and mouth.js have the same limit', () => {
    const limit = f => (readFileSync(new URL(`../src/${f}.js`, import.meta.url), 'utf8').match(/^const SPEECH_MAX_MS = (\d+);/m) || [])[1];
    assert(limit('render') === '600000' && limit('mouth') === '600000', `render.js ${limit('render')}, mouth.js ${limit('mouth')}`);
    assert(R.speechLength(genome(H(1)), { seed: 'a', ms: 1e9 }) === 600000 && sequence({ seed: 'a', ms: 1e9 }).ms === 600000, 'the limit is not applied');
  });
  await test('speech.ms: valid lengths talk exactly as in 1.10.1', () => {
    const text = { text: 'Hi there.' };
    for (let i = 0; i < 20; i++) for (const o of [{ seed: 'a' }, text]) for (const ms of [-5, 0, 1000, 2500, '3000', 6000, 45000, 600000]) for (const t of [0, 333, 1700, 5200]) {
      const b = genome(H(i)), sp = { ...o, ms };
      assert(JSON.stringify(speechAt(b, 96, sp, t)) === JSON.stringify(V101.speechAt(b, 96, sp, t)), `buddy-${i} ms ${ms} t ${t} differs from 1.10.1`);
    }
  });
  await test('speech and time numbers: a value that is not finite counts as not given, and a very large one still draws', () => {
    const sp = "speech: { seed: 'a' }", talk = `state: 'speaking', size: 96, ${sp}`;
    const same = (a, b) => `JSON.stringify(${a}) === JSON.stringify(${b})`, clean = o => `!/NaN|Infinity/.test(render(g, { ${o} }))`;
    const cases = [
      ...['Infinity', 'NaN', "'abc'", '-Infinity'].map(v => same(`sequence({ seed: 'a', ms: ${v} })`, "sequence({ seed: 'a' })")),
      ...['600001', '1e9', "'1e9'"].map(v => same(`sequence({ seed: 'a', ms: ${v} })`, "sequence({ seed: 'a', ms: 600000 })")),
      ...['Infinity', 'NaN', "'abc'"].map(v => same(`sequence({ seed: 'a', tempo: ${v} })`, "sequence({ seed: 'a' })")),
      ...['Infinity', '1e9'].map(v => `speechLength(g, { seed: 'a', ms: ${v} }) <= 600000`),
      ...['Infinity', '1.78e12'].map(v => same(`speechBlinks(g, { seed: 'a' }, ${v})`, "speechBlinks(g, { seed: 'a' }, 3600000)")),
      ...['Infinity', '-Infinity', 'NaN', "'abc'"].flatMap(v => [...STATES.map(s => `state: '${s}'`), ...MOODS.map(m => `mood: '${m}'`)].map(o => `render(g, { size: 96, ${sp}, ${o}, t: ${v} }) === render(g, { size: 96, ${sp}, ${o}, t: 0 })`)),
      ...['1e12', '1.78e12', 'Number.MAX_SAFE_INTEGER'].flatMap(v => [clean(`${talk}, t: ${v}`), ...STATES.map(s => clean(`state: '${s}', size: 96, t: ${v}`))]),
      clean(`state: 'idle', size: 96, t: 100, from: { ${talk}, t: Infinity }`),
    ];
    return inOwnProcess(cases);
  });
  await test('speech limits: many long utterances and long seeds fit in a small heap, and draw the same afterwards', () => {
    const src = f => JSON.stringify(new URL(`../src/${f}.js`, import.meta.url).href);
    const code = `import { render, speechLength } from ${src('render')}; import { genome, hashFromId } from ${src('genome')};
      const g = genome(hashFromId('buddy-1')), draw = () => render(g, { state: 'speaking', size: 96, t: 4321, speech: { seed: 'a' } }), before = draw();
      for (let i = 0; i < 100; i++) speechLength(g, { seed: 'm' + i, ms: 600000 });
      for (let i = 0; i < 150; i++) speechLength(g, { seed: String(i).padEnd(2e6, 'x') });
      console.log(draw() === before);`;
    const r = spawnSync(process.execPath, ['--max-old-space-size=200', '--input-type=module', '-e', code], { timeout: 60000, encoding: 'utf8' });
    assert(!r.error && r.status === 0 && r.stdout.trim() === 'true', r.error ? r.error.code : `exit ${r.status} ${r.stdout.trim()} ${r.stderr.slice(0, 200)}`);
  });
  await test("caches: none of them keeps the caller's whole string, not even through a short piece of it", () => {
    const src = f => JSON.stringify(new URL(`../src/${f}.js`, import.meta.url).href);
    // large strings can sit outside the heap, so external memory counts too
    const code = `import { render, speechLength } from ${src('render')}; import { genome, hashFromId } from ${src('genome')};
      import { mouthStyle } from ${src('mouth')}; import { lifeAt, soloOffset } from ${src('life')};
      const h = hashFromId('buddy-1'), g = genome(h), held = () => { gc(); gc(); const m = process.memoryUsage(); return (m.heapUsed + m.external) / 1e6; };
      let n = 0; // every string is new: 5 MB each
      const big = (head = '') => Buffer.from((head + 'v' + n++ + '-').padEnd(5e6, 'x')).toString('latin1'), cut = () => big().slice(0, 40), cutHash = () => big(hashFromId('h' + n)).slice(0, 66);
      const talk = (v, speech) => render(v, { state: 'speaking', size: 96, t: 500, speech });
      const cases = {
        'text': () => talk(g, { text: big() }), 'text, cut': () => talk(g, { text: cut() }),
        'seed': () => talk(g, { seed: big() }), 'seed, cut': () => talk(g, { seed: cut() }), 'speechLength seed, cut': () => speechLength(g, { seed: cut() }),
        'variant': () => talk(genome(h, { variant: big() })), 'variant, cut': () => talk(genome(h, { variant: cut() })),
        'life seed': () => lifeAt(g, 5000, big()), 'life seed, cut': () => lifeAt(g, 5000, cut()), 'life hash, cut': () => lifeAt(cutHash(), 5000),
        'solo seed': () => soloOffset(g, big()), 'solo seed, cut': () => soloOffset(g, cut()),
        'genome hash, cut': () => talk(genome(cutHash())), 'mouthStyle hash, padded': () => mouthStyle(hashFromId('p' + n++).padEnd(5e6, ' ')), 'mouthStyle hash, cut': () => mouthStyle(cutHash()),
      };
      talk(g); lifeAt(g, 5000); soloOffset(g);
      const out = {};
      for (const [k, f] of Object.entries(cases)) { const before = held(); for (let i = 0; i < 20; i++) f(); out[k] = Math.round(held() - before); }
      console.log(JSON.stringify(out));`;
    const r = spawnSync(process.execPath, ['--expose-gc', '--input-type=module', '-e', code], { timeout: 120000, encoding: 'utf8' });
    assert(!r.error && r.status === 0, r.error ? r.error.code : r.stderr.slice(0, 200));
    const out = Object.entries(JSON.parse(r.stdout)), bad = out.filter(([, mb]) => mb >= 40);
    assert(out.length === 15 && !bad.length, `20 strings of 5 MB: ${bad.map(([k, mb]) => `${k} held ${mb} MB`).join('; ')}`);
    return `${out.length} ways, 20 strings of 5 MB each: at most ${Math.max(...out.map(x => x[1]))} MB held`;
  });
  await test('caches: an id, seed or hash too long to cache still gives the same answer every time', () => {
    const long = 'x'.repeat(5000), g = genome(H(1)), v = genome(H(1), { variant: long }), draw = () => render(v, { state: 'speaking', size: 96, t: 4321 });
    assert(draw() === draw(), 'variant');
    assert(JSON.stringify(lifeAt(g, 5000, long)) === JSON.stringify(lifeAt(g, 5000, long)) && soloOffset(g, long) === soloOffset(g, long), 'life');
    assert(JSON.stringify(mouthStyle(H(1).padEnd(5000, ' '))) === JSON.stringify(mouthStyle(H(1))), 'mouthStyle');
  });
  await test('speech limits: the speaker cache holds at most 512, and one too big to keep leaves the others in place', () => {
    const { set } = Map.prototype, g = genome(H(1));
    let cache = null, most = 0;
    Map.prototype.set = function (k, v) { const r = set.call(this, k, v); if (typeof k === 'string' && k.startsWith(`${g.hash}|cache-`)) { cache = this; most = Math.max(most, this.size); } return r; };
    try {
      R.speechLength(g, { seed: 'cache-a' });
      const key = [...cache.keys()].find(k => k.startsWith(`${g.hash}|cache-a|`)), kept = cache.get(key), size = cache.size;
      assert(kept, 'a normal speaker is not cached');
      R.speechLength(g, { seed: 'cache-big'.padEnd(6000001, 'x') });
      assert(cache.get(key) === kept && cache.size === size, 'an oversized speaker changed the cache');
      for (let i = 0; i < 1100; i++) R.speechLength(g, { seed: `cache-${i}`, ms: 1000 });
      assert(most === 512, `the cache held ${most}`);
    } finally { Map.prototype.set = set; }
  });
  await test('speech limits: sequence() reads the first 2,000 characters and the first 2,000 windows', () => {
    const text = 'Hi there. '.repeat(1000), windows = Array.from({ length: 5000 }, (_, i) => [i * 300, i * 300 + 200]), same = (a, b) => JSON.stringify(sequence(a)) === JSON.stringify(sequence(b));
    for (const ms of [0, 3000, 600000]) {
      assert(same({ seed: 'a', text, ms }, { seed: 'a', text: text.slice(0, 2000), ms }), `text, ms ${ms}`);
      assert(same({ seed: 'a', windows, ms }, { seed: 'a', windows: windows.slice(0, 2000), ms }), `windows, ms ${ms}`);
    }
    for (const [t, s] of [[12345, '12345'], [['Hi there', 'now'], 'Hi there,now']]) assert(same({ seed: 'a', text: t }, { seed: 'a', text: s }), `text ${s} as a ${typeof t}`);
    assert(sequence({ seed: 'a', windows, ms: 600000 }).phrases.length === 2000, 'windows are not capped at 2,000');
    assert(!same({ seed: 'a', text: text.slice(0, 1990), ms: 0 }, { seed: 'a', text: text.slice(0, 2000), ms: 0 }), 'text is cut before 2,000');
  });
  await test('speech and time numbers: normal ones give the same output as 1.11.0 (pinned)', () => {
    const talk = createHash('sha256'), blinks = createHash('sha256'), seq = createHash('sha256'), text = 'Hi there. All tests pass!';
    for (let i = 0; i < 20; i++) {
      const g = genome(H(i));
      for (const t of [0, 333, 1700, 5200, 60000, 1800000, 3599000, 3599999, 3600000]) talk.update(render(g, { state: 'speaking', size: 96, t, speech: { seed: 'a' } }));
      blinks.update(JSON.stringify(R.speechBlinks(g, { seed: 'a' }, 3600000)));
    }
    for (const o of [{}, { ms: 0 }, { ms: null }, { ms: '3000' }, { ms: -5 }, { ms: 1000 }, { ms: 45000 }, { ms: 600000 }, { text }, { text, ms: 0 }, { text: 'Hi', ms: 9000 }, { ms: 6000, tempo: 0.8 },
      { ms: 6000, tempo: 1.3, expr: 1.1 }, { ms: 6000, tempo: '1.2' }, { ms: 6000, tempo: 0 }, { ms: 3000, windows: [[120, 1300], [1700, 2700]] }]) seq.update(JSON.stringify(sequence({ seed: 'a', ...o })));
    assert(talk.digest('hex') === '9d1fea68ea1a59497a30402e840e90101aa7365be003031f0e4943490f32f532', 'speaking renders moved');
    assert(blinks.digest('hex') === '8106a4812c447a86df10e9b4e5bcd310b7b2a2af97d897fd6a863a0258980e40', 'blinks moved');
    assert(seq.digest('hex') === '6217f12d83c285811df494ea787994e89c544aa6b82a3d49960a57388a32e1f1', 'sequences moved');
  });
  await test('seeded speech past an hour: every buddy still blinks within its longest blink period', () => {
    let worst = 0;
    const speech = { seed: 'q1' }; // a babble with no blinks of its own, so only the resting ones can show
    for (let i = 0; i < 20; i++) for (const from of [3600001, 1.78e12]) {
      const g = genome(H(i)), max = { calm: 9000, bright: 6000, sly: 7000 }[behaviour(g).temperament];
      for (let t = 0; t < 6000; t += 20) assert(speechAt(g, 96, speech, t).blink === 1, `buddy-${i}: this babble blinks by itself`);
      let wait = 0;
      while (wait <= max && Math.min(...pose(g, { state: 'speaking', size: 96, t: from + wait, speech }).pose.blinkY) >= 0.5) wait += 20;
      assert(wait <= max, `buddy-${i} from ${from}: no blink in ${max} ms`);
      worst = Math.max(worst, wait / max);
    }
    return `longest wait ${Math.round(worst * 100)}% of the period`;
  });
  await test("1.10.2 speech { hold: 'half' }: one half-open shape (the reduced player's unstressed shape; the small rig's half), no bounce, no blinks, never moves", () => {
    for (let i = 0; i < 100; i++) for (const size of [24, 36, 96, 160]) {
      const g = genome(H(i)), pl = mouthPlace(g, size), S = pl.S;
      const want = pl.none ? S.rest : size > SMALL_RIG ? mouthParams(S, 'small', 1) : pl.rig >= 2 ? rig3(S, 'half') : pl.rig === 1 ? rig3(S, 'stretch') : S.rest;
      const svg = render(g, { state: 'speaking', size, t: 0, hover: true, motion: 'still', speech: { hold: 'half' } });
      for (const t of [0, 140, 700, 2900, 15000]) {
        const r = pose(g, { state: 'speaking', size, t, hover: true, motion: 'still', speech: { hold: 'half' } });
        assert(JSON.stringify(r.speech.P) === JSON.stringify(want) && r.speech.blink === 1 && r.speech.bounce === 0, `buddy-${i} @${size}: not the half shape`);
        assert(render(g, { state: 'speaking', size, t, hover: true, motion: 'still', speech: { hold: 'half' } }) === svg, 'the held shape moved');
      }
      if (size > SMALL_RIG && !pl.none) assert(JSON.stringify(want) !== JSON.stringify(mouthParams(S, 'aa', 1)), 'half is the wide shape');
    }
  });
  await test(`collision sweep: ${N} buddies x ${SIZES.join('/')}px x every speaking shape: gap >= max(T/2, 1px), inside the face, inside the eye pair`, async () => {
    const W = Math.max(1, Math.min(8, availableParallelism() - 1)), per = Math.ceil(N / W), file = fileURLToPath(import.meta.url);
    const parts = await Promise.all(Array.from({ length: W }, (_, w) => new Promise((res, rej) => {
      const wk = new Worker(file, { workerData: { from: w * per, to: Math.min(N, (w + 1) * per), n: N } });
      wk.on('message', res); wk.on('error', rej);
    })));
    const bad = parts.flatMap(p => p.bad), places = parts.reduce((a, p) => a + p.places, 0), full = parts.reduce((a, p) => a + p.full, 0);
    const none = {}; for (const p of parts) for (const k in p.none) none[k] = (none[k] || 0) + p.none[k];
    assert(!bad.length, `${bad.length} problems, e.g.\n     ${bad.slice(0, 8).join('\n     ')}`);
    return `${places} buddy-sizes; a speaking mouth in ${((full / places) * 100).toFixed(1)}%; no room: ${SIZES.map(z => `${z}px ${(((none[z] || 0) / N) * 100).toFixed(1)}%`).join(', ')}`;
  });
  console.log(`\n${passed} passed, ${failed} failed${skipped ? `, ${skipped} skipped` : ''}`);
  process.exit(failed ? 1 : 0);
}
