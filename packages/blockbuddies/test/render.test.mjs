// Block Buddies genome v1 tests. Run: node test.mjs   (zero dependencies)
import { createHash } from 'node:crypto';
import {
  FEATURES, RESERVED, SHAPE_WEIGHTS, PAGE_LIGHT, PAGE_DARK, FLOOR_TONE, FLOOR_EYE, FLOOR_GROUND,
  genome, makeGenome, traits, traitLine, hashFromId, sha256Hex, contrast, css, deltaE,
  HUES, SIGNAL_ORANGE, SIGNAL_DE, VARIANT_LABEL, VARIANT_MIN_DE, variantSlot,
} from '../src/genome.js';
import { render, eyesClip, signature36, RENDERER_VERSION, risoPlan, frame, pose, draw, behaviour, resolveExpression, STATES, MOODS, EVENTS, PRECEDENCE, ERROR_RED, GLYPH_PAPER, ASK_SLOT, eyePoints, eyeBoxes, lineStroke, eyeShape, blinkOpen, BLINK, BLINK_MS, BLINK_WIDEN, blockAt, arcSize, textWidth, fitText, CAPTION_FIT, seamBand } from '../src/render.js';
import { WORDMARK_A } from './wordmark.js';
// The frozen v1 name lists ship as src/names.js (1.11.0). If they're ever absent, the caption-fit test skips.
const NAMES = await import('../src/names.js').catch(() => null);
const { LIST_A = [], LIST_B = [], display: nameDisplay, MAX_MINT_LENGTH } = NAMES ?? {};
import { readFileSync } from 'node:fs';

let failed = 0, passed = 0, skipped = 0;
const skip = why => name => { skipped++; console.log(`skip ${name}\n     ${why}`); };
const NO_NAMES = skip('test/names.js not present (the frozen name lists are kept out of the public repo)');
function test(name, fn) {
  try { const note = fn(); passed++; console.log(`ok   ${name}${note ? `  (${note})` : ''}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const H = n => Array.from({ length: n }, (_, i) => hashFromId(`buddy-${i}`));
const H1k = H(1000), H20k = H(20000);
const G20k = H20k.map(h => genome(h));
const strip = g => JSON.stringify(g);
const pct = x => (x * 100).toFixed(2) + '%';

// The freeze guard: a fingerprint of all features of buddy-0..999. If this moves, v1 moved.
// Re-pinned 2026-10-17 (pre-freeze, designer review): 88060fba1a2ad10b -> 51b3fc646a663b5d
// (new face weights; riso registration moved out of the genome into the renderer).
const GOLDEN = '51b3fc646a663b5d';
// The render fingerprint: RENDERER_VERSION + sha256 of the 36px light avatar and the art-mode SVG
// of buddy-0..999, decimals rounded to 2 places first. Moves whenever the drawn output moves.
// Re-pinned 2026-10-17 for 1.6: art only (cutouts are holes in their plate; clean drops the paper under the ground). 36px avatars unchanged (977fdcfc78d7b875).
// Re-pinned 2026-10-21 for 1.7: eyes drawn EYE_GROW (1.18) larger, refitted to the same incircle share
// (every buddy grows 10-18%), and art marks its tile and eyes data-bb="tile" (pixels unchanged there).
// Re-pinned 2026-10-21 for 1.7.1: EYE_GROW 1.18 -> 1.25 (designer: about +25% diameter at >= 48px; refit caps 149/1000 at 1.14-1.20).
// 1.7.2 (blinks as stadiums): stills and default art are unchanged, so only the version moves (hash b99b63ad56a20003 kept).
// 1.7.3: stills and clean prints moved: the ground leaves out block-covered corners (audit P1-1 fringe fix).
// 1.8.0: stills and prints are byte-identical to 1.7.3 (crops are opt-in, the crossfade only touches transitions), so
// only the version moves; the hash 1b93808e92f665e2 is kept. The round-o wordmark is a caption mark, not in this fingerprint.
// 1.8.2: avatars moved (browser seams: a plate stops short of its shape's flat edges, a cutout is its plate less its
// shape, abutting colours run under each other); 550 of the 1,000 36px stills changed, 18px minis and every art print are
// byte-identical to 1.8.0. The export stays on the frozen render-1.8.0.js (export-test.mjs).
// 1.10.0: mouths, speaking only. The 36px idle avatars and every art print are byte-identical to 1.8.2, so the hash
// 1fe8733680a118c1 is kept and only the version moves; what moved is pinned on its own in SPEAK_GOLDEN below.
// 1.10.2: the temperament's blink clock during a given utterance and speech { hold: 'half' }; stills, avatars, prints and the
// default babble loop are byte-identical to 1.10.1, so both hashes are kept and only the version moves.
const RENDER_GOLDEN = 'bb-render 1.10.2 (2026-10-22):1fe8733680a118c1';
// 1.10.0: the speaking fingerprint: the speaking still at 18/36/96px and live speaking frames (96px, t = 0..3000 every
// 150ms, the default babble loop) of buddy-0..199. Moves whenever the mouth, the sequencer or the speaking pose moves.
const SPEAK_GOLDEN = 'bb-render 1.10.2 (2026-10-22):4afba4b204dd4cde';

/* ---------------------------------------------------------------- inputs */

test('sha256 matches node:crypto (ascii, empty, long, unicode)', () => {
  for (const s of ['abc', '', 'a'.repeat(1000), 'héllo 🐝 agent', 'buddy-42', '01JAGENTULID0000000000000']) {
    const want = createHash('sha256').update(s, 'utf8').digest('hex');
    assert(sha256Hex(s) === want, `sha256("${s.slice(0, 20)}") = ${sha256Hex(s)}, want ${want}`);
  }
  assert(hashFromId('abc') === '0xba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'hashFromId("abc")');
});

test('rejects anything that is not 0x + 64 hex', () => {
  for (const bad of ['0x12', 'buddy-1', '0x' + 'g'.repeat(64), '']) {
    let threw = false; try { genome(bad); } catch { threw = true; }
    assert(threw, `accepted "${bad}"`);
  }
  assert(strip(genome(H1k[0].toUpperCase().replace('0X', '0x'))) === strip(genome(H1k[0])), 'case-insensitive');
});

/* ---------------------------------------------------------------- determinism */

test('determinism: same hash -> identical genome, traits and SVG (1,000 hashes)', () => {
  for (const h of H1k) {
    const a = genome(h), b = genome(h);
    assert(strip(a) === strip(b), `genome differs for ${h}`);
    assert(strip(traits(a)) === strip(traits(b)), `traits differ for ${h}`);
    for (const o of [{ size: 18 }, { size: 36 }, { art: true, size: 400, token: 7 }])
      assert(render(a, o) === render(b, o), `svg differs for ${h}`);
  }
});

test('freeze fingerprint of features for buddy-0..999', () => {
  const fp = createHash('sha256').update(H1k.map(h => JSON.stringify(genome(h).features)).join('\n')).digest('hex').slice(0, 16);
  if (GOLDEN.startsWith('__')) return `fingerprint ${fp} (not pinned yet)`;
  assert(fp === GOLDEN, `fingerprint ${fp} != pinned ${GOLDEN}: a v1 feature moved`);
  return `pinned ${fp}`;
});

/* ---------------------------------------------------------------- stream independence */

const DUMMY = { name: 'dummy', label: 'bb.dummy', layer: 'avatar', trait: 'Dummy', options: ['a', 'b', 'c'], weights: [5, 3, 1] };
const withoutDummy = g => { const f = { ...g.features }; delete f.dummy; return JSON.stringify({ f, d: g.derived }); };

test('stream independence: adding a feature (front, middle, end) leaves every other feature identical (1,000 hashes)', () => {
  const tables = {
    front: [DUMMY, ...FEATURES],
    middle: [...FEATURES.slice(0, 7), DUMMY, ...FEATURES.slice(7)],
    end: [...FEATURES, DUMMY],
  };
  for (const [where, T] of Object.entries(tables)) {
    const gx = makeGenome(T);
    for (const h of H1k) assert(withoutDummy(gx(h)) === withoutDummy(genome(h)), `adding a feature at the ${where} moved ${h}`);
  }
});

test('stream independence: re-tuning one feature\'s weights moves only that feature (1,000 hashes)', () => {
  for (const name of ['scheme', 'eyes', 'gaze', 'print', 'hue']) {
    const T = FEATURES.map(F => (F.name === name ? { ...F, weights: F.weights.map((w, i) => (i === 0 ? w * 3 : w)) } : F));
    const gx = makeGenome(T);
    let moved = 0;
    for (const h of H1k) {
      const a = gx(h).features, b = genome(h).features;
      for (const k of Object.keys(b)) {
        if (k === name) { if (strip(a[k]) !== strip(b[k])) moved++; continue; }
        assert(strip(a[k]) === strip(b[k]), `re-tuning ${name} moved ${k} for ${h}`);
      }
    }
    assert(moved > 0, `re-tuning ${name} moved nothing: test is not exercising it`);
  }
});

test('stream labels are unique and carry no version', () => {
  const labels = [...FEATURES.map(F => F.label), VARIANT_LABEL];
  assert(new Set(labels).size === labels.length, 'duplicate stream label');
  for (const l of labels) assert(!/v\d|ver/i.test(l), `label "${l}" carries a version`);
});

/* ---------------------------------------------------------------- weights */

test('weights: every weighted feature matches its table within 4 sigma (20,000 hashes)', () => {
  const N = G20k.length, lines = [];
  for (const F of FEATURES) {
    if (F.draw) continue;
    const sum = F.weights.reduce((a, b) => a + b, 0);
    F.options.forEach((o, i) => {
      const p = F.weights[i] / sum, obs = G20k.filter(g => g.features[F.name] === o).length / N;
      const tol = Math.max(4 * Math.sqrt((p * (1 - p)) / N), 0.001);
      assert(Math.abs(obs - p) <= tol, `${F.name}=${o}: ${pct(obs)} vs ${pct(p)} (tol ${pct(tol)})`);
    });
    lines.push(F.name);
  }
  return `${lines.length} features`;
});

test('weights: face shape (big / 2x2), big1 placement, plate share 30-38%', () => {
  for (const [cls, isBig] of [['faceBig', true], ['faceSmall', false]]) {
    const pool = G20k.filter(g => g.derived.face.big === isBig), sum = SHAPE_WEIGHTS[cls].reduce((a, b) => a + b[1], 0);
    for (const [p, w] of SHAPE_WEIGHTS[cls]) {
      const exp = w / sum, obs = pool.filter(g => g.derived.face.prim === p).length / pool.length;
      const tol = 4 * Math.sqrt((exp * (1 - exp)) / pool.length);
      assert(Math.abs(obs - exp) <= tol, `${cls} ${p}: ${pct(obs)} vs ${pct(exp)}`);
    }
  }
  const b1 = G20k.filter(g => g.features.layout === 'big1');
  for (const [cell, exp] of [[0, 0.25], [2, 0.5], [4, 0.25]]) {
    const obs = b1.filter(g => g.features.placement[0] === cell).length / b1.length;
    assert(Math.abs(obs - exp) <= 4 * Math.sqrt((exp * (1 - exp)) / b1.length), `big1 placement ${cell}: ${pct(obs)}`);
  }
  let nonFace = 0, plated = 0;
  for (const g of G20k) for (const b of g.derived.blocks) if (!b.face) { nonFace++; if (b.plate) plated++; }
  const share = plated / nonFace;
  assert(share >= 0.3 && share <= 0.38, `plate share ${pct(share)} outside 30-38%`);
  return `plate share ${pct(share)}`;
});

test('rules: one face, no plate on the face, at most one plate, a turnable thinker exists', () => {
  for (const g of G20k) {
    const D = g.derived, faces = D.blocks.filter(b => b.face);
    assert(faces.length === 1 && D.blocks[D.fbI].face, `face count ${g.hash}`);
    assert(!faces[0].plate, `plate on face ${g.hash}`);
    assert(D.blocks.filter(b => b.plate).length <= 1, `two plates ${g.hash}`);
    assert(D.n === 3 ? D.blocks[D.fbI].big : D.fbI === D.blocks.reduce((m, b, i, a) => (b.r * 2 + b.c < a[m].r * 2 + a[m].c ? i : m), 0), `face placement ${g.hash}`);
    const t = D.blocks[D.think];
    assert(t && !t.face && ['quarter', 'half', 'arch', 'triangle', 'leaf'].includes(t.prim), `thinker ${g.hash}`);
  }
});

/* ---------------------------------------------------------------- contrast */

test('contrast floors hold for every output (20,000 hashes): ground >= 3:1 on both pages, tones >= 1.75:1, eyes >= 3:1', () => {
  let minTone = 99, minEye = 99, minGround = 99;
  for (const g of G20k) {
    const D = g.derived, P = D.palette;
    const cg = Math.min(contrast(P.ground, PAGE_LIGHT), contrast(P.ground, PAGE_DARK));
    minGround = Math.min(minGround, cg);
    assert(cg >= FLOOR_GROUND, `ground ${cg.toFixed(2)} ${g.hash}`);
    const tones = [...P.T, ...D.blocks.flatMap(b => [b.cut ? null : b.tone, b.plate]), ...D.art.tones.flatMap(t => [t.tone === P.ground ? null : t.tone, t.plate])].filter(Boolean);
    for (const t of tones) {
      const c = contrast(t, P.ground); minTone = Math.min(minTone, c);
      assert(c >= FLOOR_TONE, `tone ${c.toFixed(2)} on ground ${g.hash}`);
    }
    for (const b of D.blocks) if (b.cut) assert(contrast(b.plate, P.ground) >= FLOOR_TONE, `cutout ${g.hash}`);
    const ce = contrast(D.face.color, D.blocks[D.fbI].tone); minEye = Math.min(minEye, ce);
    assert(ce >= FLOOR_EYE, `eyes ${ce.toFixed(2)} on face ${g.hash}`);
  }
  return `min ground ${minGround.toFixed(2)}, min tone ${minTone.toFixed(2)}, min eye ${minEye.toFixed(2)}`;
});

test('Signal buddies carry the exact brand orange and still hold the floors', () => {
  const sig = G20k.filter(g => g.features.signal);
  assert(sig.length > 100, `only ${sig.length} signal buddies`);
  for (const g of sig) assert(g.derived.palette.T[0].h === 24 && g.derived.palette.T[0].l === 55, `orange moved ${g.hash}`);
  return `${sig.length} of 20,000`;
});

/* ---------------------------------------------------------------- reserved states */

test('no reserved state appears: names, labels, options, traits; eyes are dot|pill; blocks sit square on the grid', () => {
  const bad = s => RESERVED.find(w => String(s).toLowerCase().includes(w));
  for (const F of FEATURES) {
    for (const s of [F.name, F.label, F.trait, ...(F.options || [])]) assert(!bad(s), `feature ${F.name}: "${s}" uses reserved "${bad(s)}"`);
  }
  for (const g of G20k) {
    for (const [k, v] of Object.entries(traits(g))) assert(!bad(k) && !bad(v), `trait ${k}: ${v}`);
    assert(['dot', 'pill'].includes(g.features.eyes), `eye type ${g.features.eyes}`);
    for (const b of g.derived.blocks) {
      assert(Number.isInteger(b.rot) && b.rot >= 0 && b.rot < 4, `rotation ${b.rot} (turned) ${g.hash}`);
      assert(Number.isInteger(b.r) && Number.isInteger(b.c), `off-grid block (slid) ${g.hash}`);
    }
    const gz = g.derived.face.gaze; assert(Math.hypot(gz[0], gz[1]) <= 0.03, `gaze too far ${g.hash}`);
  }
  for (const h of H1k.slice(0, 300)) {
    for (const o of [{ size: 18 }, { size: 36 }, { art: true, size: 400 }]) {
      const svg = render(genome(h), o);
      const eyes = [...svg.matchAll(/<(circle|rect) data-eye="[lr]"([^>]*)\/>/g)];
      assert(eyes.length === 2, `${eyes.length} eyes in ${h}`);
      const dims = eyes.map(m => (m[2].match(/ (?:r|width|height)="[^"]+"/g) || []).join(''));
      assert(dims[0] === dims[1], `unequal eyes (dazed) in ${h}`);
      assert(!/mouth|closed|dazed/i.test(svg), `state element in ${h}`);
    }
  }
});

/* ---------------------------------------------------------------- the brand orange */

test('Vermilion and Ochre stay >= dE 15 (OKLab) from the brand orange, as ground and as tones, in every scheme', () => {
  const seen = {}, worst = {};
  for (const g of G20k) {
    const f = g.features;
    if (f.signal || !['Vermilion', 'Ochre'].includes(f.hue)) continue;
    const P = g.derived.palette;
    for (const [role, c] of [['ground', P.ground], ['tone0', P.T[0]], ['tone1', P.T[1]]]) {
      const k = `${f.hue}/${f.scheme}/${role}`, d = deltaE(c, SIGNAL_ORANGE);
      seen[k] = 1; worst[f.hue] = Math.min(worst[f.hue] ?? 99, d);
      assert(d >= SIGNAL_DE, `${k} is dE ${d.toFixed(1)} from orange (${g.hash})`);
    }
  }
  assert(Object.keys(seen).length === 2 * 4 * 3, `only ${Object.keys(seen).length} of 24 family/scheme/role cells seen`);
  for (const name of ['Vermilion', 'Ochre']) assert(deltaE(HUES[name], SIGNAL_ORANGE) >= SIGNAL_DE, `${name} base colour`);
  return `min dE Vermilion ${worst.Vermilion.toFixed(1)}, Ochre ${worst.Ochre.toFixed(1)}`;
});

test('no non-Signal ground or tone comes within dE 15 of the brand orange (all families, 20,000 hashes)', () => {
  let min = 99;
  for (const g of G20k) {
    const P = g.derived.palette, f = g.features;
    for (const [i, c] of [P.ground, ...P.T].entries()) {
      if (f.signal && i === 1) continue; // Signal's tone 0 is the orange itself
      const d = deltaE(c, SIGNAL_ORANGE); min = Math.min(min, d);
      assert(d >= SIGNAL_DE, `${f.hue}/${f.scheme} colour ${i} dE ${d.toFixed(1)} (${g.hash})`);
    }
  }
  return `min dE ${min.toFixed(1)}`;
});

/* ---------------------------------------------------------------- eyes */

test('zero eye clips at 18, 28, 36 and art (1,000 hashes): the eyes sit inside the face incircle', () => {
  for (const h of H1k) {
    const g = genome(h);
    for (const s of [18, 28, 36]) assert(!eyesClip(g, s), `eyes clip at ${s}px for ${h} (${g.derived.face.prim} face)`);
    assert(!eyesClip(g, 1000, { art: true }), `eyes clip in art for ${h}`);
  }
  let minE = 9; for (const g of G20k) minE = Math.min(minE, g.derived.face.eyes.full.e * 36);
  return `smallest eye at 36px ${minE.toFixed(2)}px over 20,000`;
});

/* ---------------------------------------------------------------- teammate variants */

const VARIANTS = ['01JSESSION0000000000000001', 'chat-b', 'session 3', 'ünïcode 🐝', '5'];
const SAMPLE_OPTS = [{ size: 18 }, { size: 36 }, { art: true, size: 300, token: 1 }];
// Ids in SVGs include the variant (so teammates can share a page); normalise them to compare.
const noIds = svg => svg.replace(/\bbb[0-9a-f]{10}[0-9a-z]*?(?=(a\d+|x[ld])\w*)/g, 'ID');
// Same-fill pieces share one <path>, so compare (subpath, fill) pairs plus everything that isn't a path.
const PATH = /<path d="([^"]*)" fill="([^"]*)"([^>]*)\/>/g;
// fill-rule is dropped: since 1.6 a cutout is an even-odd hole in its plate, and the flag sits on whichever merged path holds it
const pairs = svg => [...svg.matchAll(PATH)].flatMap(m => m[1].split(/(?=M)/).map(sp => `${sp}|${m[2]}|${m[3].replace(' fill-rule="evenodd"', '')}`));
const rest = svg => svg.replace(PATH, '');

test('variant: base fingerprint unchanged and the base buddy is identical with variant undefined, null or empty', () => {
  const fp = createHash('sha256').update(H1k.map(h => JSON.stringify(genome(h, { variant: 'x' }).features)).join('\n')).digest('hex').slice(0, 16);
  assert(fp === GOLDEN, `features moved under a variant: ${fp}`);
  for (const h of H1k) {
    const base = genome(h), b = strip(base);
    for (const opts of [undefined, {}, { variant: undefined }, { variant: null }, { variant: '' }]) {
      const g = genome(h, opts);
      assert(strip(g) === b && !('variant' in g), `base differs with ${JSON.stringify(opts)} for ${h}`);
      for (const o of SAMPLE_OPTS) assert(render(g, o) === render(base, o), `base svg differs for ${h}`);
    }
  }
  return `pinned ${fp}`;
});

test('variant: exactly one tone on exactly one non-face block changes; in the SVG exactly one subpath changes fill (1,000 x 5)', () => {
  let nullSlots = 0, risoSkipped = 0;
  for (const h of H1k) {
    const base = genome(h), slot = variantSlot(base);
    for (const v of VARIANTS) {
      const g = genome(h, { variant: v }), V = g.variant;
      assert(strip(g.features) === strip(base.features), `features moved for ${h}/${v}`);
      assert(strip(traits(g)) === strip(traits(base)), `traits moved for ${h}/${v}`);
      assert(!JSON.stringify(traits(g)).includes(v) && !('variant' in g.features), `variant leaked into traits for ${h}`);
      if (!V.block && V.block !== 0) { nullSlots++; assert(!slot && strip(g.derived) === strip(base.derived), `null slot changed ${h}`); continue; }
      assert(V.block === slot.block && V.prop === slot.prop, `slot is not stable for ${h}/${v}`);
      assert(!base.derived.blocks[V.block].face, `variant on the face block ${h}`);
      // The genome: blank out the one tone (avatar block + its art copy); everything else must match.
      const blank = x => { const d = JSON.parse(JSON.stringify(x.derived)); d.blocks[V.block][V.prop] = 'X'; d.art.tones[V.block][V.prop] = 'X'; return JSON.stringify(d); };
      assert(blank(g) === blank(base), `more than one tone changed for ${h}/${v}`);
      assert(strip(g.derived.blocks[V.block][V.prop]) !== strip(base.derived.blocks[V.block][V.prop]), `tone did not change ${h}/${v}`);
      // The SVGs: identical except one fill attribute.
      for (const o of SAMPLE_OPTS) {
        if (o.art && g.features.print === 'riso') { risoSkipped++; continue; } // riso has its own test below
        if (o.size === 18 && !V.mini) { assert(noIds(render(g, o)) === noIds(render(base, o)), `18px moved for ${h}`); continue; }
        const A = noIds(render(g, o)), B = noIds(render(base, o));
        assert(rest(A) === rest(B), `svg outside the block paths differs for ${h}/${v} ${JSON.stringify(o)}`);
        const count = xs => xs.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map());
        const ca = count(pairs(A)), cb = count(pairs(B));
        const added = [...ca].filter(([x, c]) => c > (cb.get(x) || 0)).map(([x]) => x);
        const removed = [...cb].filter(([x, c]) => c > (ca.get(x) || 0)).map(([x]) => x);
        // A cutout's plate (art, 1.6) is the plate square plus the cutout as its hole: two subpaths, one region.
        const T = o.art ? g.derived.art.tones[V.block] : g.derived.blocks[V.block];
        const holed = o.art && V.prop === 'plate' && css(T.tone) === css(g.derived.palette.ground);
        const want = holed ? 2 : 1;
        // 1.8.2 (browser seams): a live plate may be several subpaths (a triangle's plate gives back its tip slivers), and
        // where the block abuts a neighbour its colour may run seamBand(size) under it. All of them must stay inside the
        // block's own cell grown by that band, so the variant still recolours exactly its own block.
        if (!o.art && o.size >= 24) {
          const b = g.derived.blocks[V.block], k = 100 / g.derived.n, B = seamBand(o.size) + 0.011;
          const box = [b.c * k - B, b.r * k - B, (b.c + b.w) * k + B, (b.r + b.h) * k + B];
          const inside = x => [...x.split('|')[0].matchAll(/([MLA])([^MLAZ]*)/g)].every(([, c, a]) => { const v = a.trim().split(/[\s,]+/).map(Number), X = v[v.length - 2], Y = v[v.length - 1]; return X >= box[0] && X <= box[2] && Y >= box[1] && Y <= box[3]; });
          // a band elsewhere may change sides (the paint order of the colours moved), but stays a band: a rectangle seamBand wide
          const band = x => { const d = x.split('|')[0]; if (/[^ML\d. Z-]/.test(d)) return false; const v = d.match(/-?\d*\.?\d+/g).map(Number), xs = v.filter((_, k) => k % 2 === 0), ys = v.filter((_, k) => k % 2); return Math.abs(Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) - seamBand(o.size)) < 0.02; };
          const ok = x => inside(x) || band(x);
          assert(added.length >= 1 && removed.length >= 1 && added.every(ok) && removed.every(ok), `${added.length}/${removed.length} subpaths changed for ${h}/${v} ${JSON.stringify(o)}, not all inside the block's cell + band`);
          assert(added.some(x => x.split('|')[1] === css(V.tone)), `nothing changed to the variant tone ${h}/${v} ${JSON.stringify(o)}`);
          continue;
        } else assert(added.length === want && removed.length === want, `${added.length}/${removed.length} subpaths changed for ${h}/${v} ${JSON.stringify(o)}`);
        const geo = xs => xs.map(x => x.split('|')[0]).sort().join('');
        assert(geo(added) === geo(removed) && added.every(x => x.split('|')[1] === css(V.tone)), `the changed subpath is not the variant tone ${h}/${v}`);
      }
    }
  }
  return `${nullSlots} of 5,000 had no eligible block (Signal orange on the only non-face block); riso art skipped ${risoSkipped}x`;
});

// Riso art split into drum layers: { ink -> layer string }, plus everything outside the layers.
const LAYER = /<g data-ink="([^"]*)"[\s\S]*?<\/g><\/g>/g;
const layers = svg => new Map([...svg.matchAll(LAYER)].map(m => [m[1], m[0]]));
const outsideLayers = svg => svg.replace(LAYER, '');
// Take a piece's path data out of a drum (fills and holes), then drop masks nothing uses any more.
const without = (layer, d) => {
  let x = layer.split(d).join('').replace(/ fill-rule="evenodd"/g, '').replace(/<path d="" [^>]*\/>/g, '');
  // a knockout mask left with no holes does nothing: drop it and its reference
  for (const m of [...x.matchAll(/<mask id="([^"]*ko[^"]*)"[^>]*><rect [^>]*\/><\/mask>/g)]) x = x.replace(m[0], '').split(` mask="url(#${m[1]})"`).join('');
  x = x.replace(/<mask id="([^"]*)"[\s\S]*?<\/mask>/g, (m, id) => (x.includes(`url(#${id})`) ? m : ''));
  // hole order inside a mask doesn't change the print: compare holes as a set
  return x.replace(/(<mask id="[^"]*ko[^"]*"[^>]*><rect [^>]*\/>)((?:<path [^>]*\/>)*)(<\/mask>)/g, (m, a, holes, z) => a + (holes.match(/<path [^>]*\/>/g) || []).sort().join('') + z);
};
const asRiso = g => ({ ...g, derived: { ...g.derived, art: { ...g.derived.art, print: 'riso' } } });

test('variant, riso: only the varied ink, its new drum and the knockout/trap under that block change; every other drum is identical (1,000 x 5)', () => {
  let checked = 0, under = 0;
  for (const h of H1k) {
    const base = asRiso(genome(h));
    for (const v of VARIANTS) {
      const g0 = genome(h, { variant: v }), V = g0.variant;
      if (V.tone == null) continue;
      const g = asRiso(g0);
      for (const scheme of ['light', 'dark']) {
        const o = { art: true, size: 300, token: 1, scheme };
        const A = noIds(render(g, o)), B = noIds(render(base, o));
        assert(outsideLayers(A) === outsideLayers(B), `riso: something outside the drums moved for ${h}/${v}`);
        const plan = risoPlan(base, { fullBleed: base.derived.art.mount !== 'poster-margin' });
        const pi = plan.pieces.findIndex(p => p.block === V.block && p.prop === V.prop), piece = plan.pieces[pi];
        const bt = piece.ink, vt = css(V.tone);
        const underInks = new Set(piece.under.map(q => plan.pieces[q].ink));
        const LA = layers(A), LB = layers(B);
        for (const [ink, lb] of LB) {
          if (ink === bt) { // the varied ink loses just this piece (and the holes of what sits on it)
            const tops = plan.pieces.filter(p => p.under.includes(pi)).map(p => p.d);
            const strip = x => [piece.d, ...tops].reduce(without, x);
            const rest = strip(lb);
            if (LA.has(ink)) assert(strip(LA.get(ink)) === rest, `riso: base-ink drum changed beyond the piece ${h}/${v}`);
            else assert(!/<path d="M[^"]*" fill="/.test(rest.replace(/<mask[\s\S]*?<\/mask>/g, '')), `riso: base-ink drum vanished with other pieces on it ${h}/${v}`);
          } else if (underInks.has(ink)) { // only the hole (and trap) under the varied block may change
            under++;
            // holes of same-ink shapes that don't sit on this drum are outside its area: they change nothing
            const offDrum = plan.pieces.filter(p => p.ink === bt && !p.under.some(q => plan.pieces[q].ink === ink)).map(p => p.d);
            // 1.6: a cutout on the varied plate is left out of that plate's hole, so it moves with the plate's hole
            offDrum.push(...plan.pieces.filter(p => p.own && p.under.includes(pi)).map(p => p.d));
            const strip = x => [piece.d, ...offDrum].reduce(without, x);
            assert(LA.has(ink) && strip(LA.get(ink)) === strip(lb), `riso: drum under the block changed beyond its knockout ${h}/${v}`);
          } else { // unrelated drum: its fills identical; its mask may only lose this block from the ink's joined hole
            const fillsOf = x => [...x.matchAll(/<path d="[^"]*" fill="hsl[^"]*"[^>]*>/g)].map(m => m[0]).join('');
            assert(LA.has(ink) && fillsOf(LA.get(ink)) === fillsOf(lb) && without(LA.get(ink), piece.d) === without(lb, piece.d), `riso: unrelated drum ${ink} changed for ${h}/${v}`);
          }
        }
        assert(LA.has(vt) && LA.get(vt).includes(`<path d="${piece.d}`) || LA.get(vt)?.includes(piece.d), `riso: the new drum doesn't carry the block ${h}/${v}`);
        for (const ink of LA.keys()) assert(LB.has(ink) || ink === vt, `riso: unexpected new drum ${ink} for ${h}/${v}`);
        checked++;
      }
    }
  }
  return `${checked} teammate riso renders checked (every buddy forced to riso, light and dark); ${under} under-drums changed only at the knockout`;
});

test('riso: touching same-ink shapes share one drum piece and one hole, so no trap band or sliver on their shared edge (1,000 forced to riso)', () => {
  // Two shapes touch when their blocks share a grid edge. Being on one drum, they must be one
  // fill path in their layer, and one hole path (eroded as a whole) in every mask under them.
  let touching = 0;
  for (const h of H1k) {
    const g = asRiso(genome(h)), D = g.derived;
    for (const mount of ['full-bleed', 'poster-margin']) {
      const gm = { ...g, derived: { ...D, art: { ...D.art, mount } } };
      const plan = risoPlan(gm, { fullBleed: mount === 'full-bleed' }), svg = render(gm, { art: true, size: 300 });
      const fillPaths = [...svg.matchAll(/<path d="([^"]*)" fill="(hsl[^"]*)"/g)];
      const holePaths = [...svg.matchAll(/<path d="([^"]*)" fill="#000"(?: filter="[^"]*")?\/>/g)].map(m => m[1]);
      const shapes = plan.pieces.filter(p => p.block != null && !p.own);
      for (let a = 0; a < shapes.length; a++) for (let b = a + 1; b < shapes.length; b++) {
        const A = shapes[a], B = shapes[b];
        if (A.ink !== B.ink || A.block === B.block) continue;
        const ba = D.blocks[A.block], bb = D.blocks[B.block];
        const share = (ba.c + ba.w === bb.c || bb.c + bb.w === ba.c) && ba.r < bb.r + bb.h && bb.r < ba.r + ba.h
          || (ba.r + ba.h === bb.r || bb.r + bb.h === ba.r) && ba.c < bb.c + bb.w && bb.c < ba.c + ba.w;
        if (!share) continue;
        touching++;
        const fp = fillPaths.filter(m => m[1].includes(A.d) || m[1].includes(B.d));
        assert(fp.length === 1 && fp[0][1].includes(A.d) && fp[0][1].includes(B.d), `same-ink shapes print as separate pieces (${h}, ${mount})`);
        const hp = holePaths.filter(d => d.includes(A.d) || d.includes(B.d));
        assert(hp.every(d => d.includes(A.d) && d.includes(B.d)), `same-ink shapes knock out as separate holes (${h}, ${mount})`);
        // the trap is an erosion of the joined hole, never a stroke on each shape's outline
        assert(![...svg.matchAll(/<mask[\s\S]*?<\/mask>/g)].some(m => /stroke/.test(m[0])), `stroke-based trap in ${h}`);
      }
    }
  }
  return `${touching} touching same-ink pairs checked`;
});

test('print never changes the face colour: the face fill equals the genome tone in riso, letterpress and clean (1,000)', () => {
  for (const h of H1k) {
    const g = genome(h), D = g.derived, tone = css(D.blocks[D.fbI].tone);
    // (The frozen genome's art tones swap the poster paper tone onto 83 of these faces; the renderer prints the genome tone instead.)
    for (const print of ['riso', 'letterpress', 'clean']) {
      for (const mount of ['full-bleed', 'poster-margin']) {
        const gp = { ...g, derived: { ...D, art: { ...D.art, print, mount } } };
        const plan = risoPlan(gp, { fullBleed: mount === 'full-bleed' }), fi = plan.pieces.findIndex(p => p.face), face = plan.pieces[fi];
        const svg = render(gp, { art: true, size: 300 });
        const holders = [...svg.matchAll(/<path d="([^"]*)" fill="([^"]*)"/g)].filter(m => m[1].includes(face.d) && m[2] !== "#000" && m[2] !== "none"); // #000 holes and shadows, none = trap strokes
        assert(holders.length === 1 && holders[0][2] === tone, `${print}: the face is filled ${holders.map(m => m[2]).join(',')} not ${tone} (${h})`);
        if (print === 'riso') {
          for (const q of face.under) {
            assert(plan.pieces[q].ink === face.ink || plan.pieces[q].knock.some(x => x.piece === fi), `riso: ink under the face is not knocked out (${h})`);
          }
        }
      }
    }
  }
  return '6,000 renders (3 prints x 2 mounts); every ink under the face is knocked out in riso (trap band at the edge only)';
});

test('variant: tones meet the floors (1.75:1 on ground, 3:1 under the eyes) and are never the brand orange (1,000 x 5)', () => {
  let minG = 99, minE = 99, minO = 99, n = 0;
  for (const h of H1k) for (const v of VARIANTS) {
    const g = genome(h, { variant: v }), V = g.variant;
    if (!V.tone) continue;
    n++;
    const cg = contrast(V.tone, g.derived.palette.ground), ce = contrast(V.tone, g.derived.face.color), dO = deltaE(V.tone, SIGNAL_ORANGE);
    minG = Math.min(minG, cg); minE = Math.min(minE, ce); minO = Math.min(minO, dO);
    assert(cg >= FLOOR_TONE, `variant tone ${cg.toFixed(2)} on ground ${h}/${v}`);
    assert(ce >= FLOOR_EYE, `eyes ${ce.toFixed(2)} on variant tone ${h}/${v}`);
    assert(dO >= SIGNAL_DE, `variant tone dE ${dO.toFixed(1)} from orange ${h}/${v}`);
    assert(!(V.tone.h === SIGNAL_ORANGE.h && V.tone.s === SIGNAL_ORANGE.s), `exact orange ${h}`);
  }
  return `${n} tones: min ground ${minG.toFixed(2)}, min eye ${minE.toFixed(2)}, min dE to orange ${minO.toFixed(1)}`;
});

test('variant: 100% of teammates are >= dE 12 (OKLab) from the base tone, avatar, art and 18px face (20,000 x 5)', () => {
  let n = 0, noSlot = 0, orangeFace = 0, min = 99;
  for (const base of G20k) {
    const D = base.derived;
    for (const v of VARIANTS) {
      const V = genome(base.hash, { variant: v }).variant;
      if (!variantSlot(base)) { noSlot++; assert(!V.tone, `tone without a slot ${base.hash}`); continue; }
      assert(V.tone, `no teammate tone for ${base.hash}/${v}`);
      n++;
      const ds = [deltaE(V.tone, D.blocks[V.block][V.prop]), deltaE(V.tone, D.art.tones[V.block][V.prop])];
      if (V.mini) ds.push(deltaE(V.tone, D.blocks[D.fbI].tone)); else orangeFace++;
      const d = Math.min(...ds); min = Math.min(min, d);
      assert(d >= VARIANT_MIN_DE, `teammate dE ${d.toFixed(1)} from base ${base.hash}/${v}`);
    }
  }
  return `${n} teammates, min dE ${min.toFixed(1)}; exempt: ${pct(noSlot / 100000)} Signal-only (no block), ${pct(orangeFace / 100000)} orange face keeps base 18px`;
});

test('variant: different variants of the same buddy differ (share of pairs, 1,000 x 5)', () => {
  let pairs = 0, differ = 0, bigDiff = 0;
  for (const h of H1k) {
    const T = VARIANTS.map(v => genome(h, { variant: v }).variant.tone).filter(Boolean);
    for (let i = 0; i < T.length; i++) for (let j = i + 1; j < T.length; j++) {
      pairs++; if (css(T[i]) !== css(T[j])) differ++; if (deltaE(T[i], T[j]) >= 10) bigDiff++;
    }
  }
  const share = differ / pairs;
  assert(share >= 0.9, `only ${pct(share)} of teammate pairs differ`);
  return `${pct(share)} of ${pairs} pairs differ; ${pct(bigDiff / pairs)} by dE >= 10`;
});

test('variant: the 18px mini differs between variants', () => {
  let pairs = 0, differ = 0, noMini = 0;
  for (const h of H1k) {
    const S = VARIANTS.map(v => genome(h, { variant: v })).filter(g => g.variant.mini).map(g => noIds(render(g, { size: 18 })));
    if (S.length < VARIANTS.length) noMini++;
    for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) { pairs++; if (S[i] !== S[j]) differ++; }
    const base = noIds(render(genome(h), { size: 18 }));
    for (const s of S) assert(s !== base, `18px teammate identical to base ${h}`);
  }
  const share = differ / pairs;
  assert(share >= 0.9, `only ${pct(share)} of 18px teammate pairs differ`);
  return `${pct(share)} of ${pairs} pairs differ at 18px; ${noMini} of 1,000 buddies keep the base mini (Signal-orange face)`;
});

/* ---------------------------------------------------------------- render */

test('renders valid SVG at 18, 36 and full scale, light and dark (1,000 hashes)', () => {
  for (const h of H1k) {
    const g = genome(h);
    for (const o of [{ size: 18 }, { size: 36, scheme: 'dark', backdrop: true }, { art: true, size: 300, scheme: 'light', token: 1 }, { art: true, size: 300, scheme: 'dark', animate: true }]) {
      const s = render(g, o);
      assert(s.startsWith('<svg') && s.endsWith('</svg>'), `bad svg ${h}`);
      assert(!/NaN|undefined|null/.test(s), `bad value in svg ${h}`);
    }
  }
});

test('render fingerprint: RENDERER_VERSION + 36px avatar and art SVGs of buddy-0..999', () => {
  const norm = svg => svg.replace(/-?\d+\.\d+/g, m => (+m).toFixed(2));
  const hsh = createHash('sha256');
  for (const h of H1k) { const g = genome(h); hsh.update(norm(render(g, { size: 36 }))); hsh.update(norm(render(g, { art: true }))); }
  const fp = `${RENDERER_VERSION}:${hsh.digest('hex').slice(0, 16)}`;
  assert(fp === RENDER_GOLDEN, `render fingerprint ${fp} != pinned ${RENDER_GOLDEN}: the drawn output moved (bump RENDERER_VERSION and re-pin)`);
  return `pinned ${fp}`;
});

test('1.10 speaking fingerprint: RENDERER_VERSION + speaking stills (18/36/96px) and live speaking frames of buddy-0..199', () => {
  const norm = svg => svg.replace(/-?\d+\.\d+/g, m => (+m).toFixed(2));
  const hsh = createHash('sha256');
  for (const h of H1k.slice(0, 200)) {
    const g = genome(h);
    for (const size of [18, 36, 96]) hsh.update(norm(render(g, { size, state: 'speaking', t: 600, list: true, rest: true })));
    for (let t = 0; t <= 3000; t += 150) hsh.update(norm(render(g, { size: 96, state: 'speaking', t })));
  }
  const fp = `${RENDERER_VERSION}:${hsh.digest('hex').slice(0, 16)}`;
  if (SPEAK_GOLDEN.startsWith('__')) return `speaking fingerprint ${fp} (not pinned yet)`;
  assert(fp === SPEAK_GOLDEN, `speaking fingerprint ${fp} != pinned ${SPEAK_GOLDEN}: the mouth moved (bump RENDERER_VERSION and re-pin)`);
  return `pinned ${fp}`;
});

test('art: eyes are flat ink in every print (no filter, mask or texture on or over them)', () => {
  for (const h of H1k.slice(0, 300)) {
    const svg = render(genome(h), { art: true });
    const i = svg.lastIndexOf('<g fill="'), eyes = svg.slice(i);
    assert(/data-eye="l"/.test(eyes) && !/filter|mask|opacity|blend/.test(eyes.split('</svg>')[0].replace(/<text[\s\S]*$/, '')), `eyes not flat in ${h}`);
    const after = svg.slice(svg.indexOf('data-eye="r"')).replace(/<text[^>]*>[^<]*<\/text>/g, '');
    assert(!/<path|<rect width/.test(after), `something drawn over the eyes in ${h}`);
  }
});

/* ---------------------------------------------------------------- 1.4: states, moods, behaviour */

const EXPRS = [...STATES.map(state => ({ state })), ...MOODS.map(mood => ({ mood })), { event: 'celebrate' }];
const H200 = H1k.slice(0, 200);
const walk = (items, f, op = 1) => items.forEach(x => { const o = op * (x.op ?? 1); f(x, o); if (x.items) walk(x.items, f, o); });

test('1.4: the idle still at t = 0 is the 1.3 output byte for byte (and stays so between blinks)', () => {
  let between = 0;
  for (const h of H1k) {
    const g = genome(h);
    for (const size of [18, 28, 36, 96]) {
      const still = render(g, { size });
      assert(render(g, { size, state: 'idle', t: 0 }) === still && render(g, { size, t: 0, motion: 'still' }) === still, `idle t=0 differs from 1.3 ${h}`);
      const B = behaviour(g);
      if (B.blinkOffset > 600) { between++; assert(render(g, { size, t: B.blinkOffset - 500 }) === still, `idle between blinks moved ${h}`); }
    }
  }
  return `1,000 buddies x 4 sizes: the avatar still is unchanged since 1.3`;
});

test('1.4: render is pure and deterministic in t (no Math.random, no clock reads)', () => {
  const src = readFileSync(new URL('../src/render.js', import.meta.url), 'utf8').split('\n').filter(l => !/^\s*(\/\/|\*)/.test(l)).join('\n'); // code, not comments
  assert(!/Math\.random|Date\.now|new Date|performance\.now|requestAnimationFrame|document\.|window\./.test(src), 'render.js reads randomness, a clock or a global');
  for (const h of H1k.slice(0, 60)) {
    const g = genome(h), g2 = genome(h);
    for (const o of EXPRS) for (const t of [0, 133, 1700, 8450, 12350, 30001]) for (const size of [18, 96]) {
      const a = render(g, { ...o, t, size }), b = render(g2, { ...o, t, size });
      assert(a === b && JSON.stringify(frame(g, { ...o, t, size })) === JSON.stringify(frame(g2, { ...o, t, size })), `not deterministic ${h} ${JSON.stringify(o)} t=${t}`);
    }
  }
});

test('1.4: every state, mood and celebrate renders at 18/36/96, light and dark; canvas draw replays it', () => {
  const calls = { n: 0 };
  const ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : () => { calls.n++; }), set: (o, k, v) => { o[k] = v; return true; } });
  ctx.globalAlpha = 1;
  for (const h of H200) {
    const g = genome(h);
    for (const o of EXPRS) for (const size of [18, 36, 96]) for (const scheme of ['light', 'dark']) for (const t of [0, 250, 5000]) {
      const svg = render(g, { ...o, size, scheme, t });
      assert(svg.startsWith('<svg') && svg.endsWith('</svg>') && !/NaN|undefined|null|Infinity/.test(svg), `bad svg ${h} ${JSON.stringify(o)} ${size}`);
      if (t === 250 && scheme === 'light') draw(ctx, g, { ...o, size, t });
    }
  }
  assert(calls.n > 0, 'canvas draw made no calls');
  return `${calls.n} canvas calls`;
});

test('1.4: precedence offline > error > needs-you > speaking > working > thinking > mood > idle', () => {
  assert(PRECEDENCE.join() === 'offline,error,needs-you,speaking,working,thinking,mood,idle', 'precedence order');
  const runtime = PRECEDENCE.filter(s => s !== 'mood' && s !== 'idle');
  for (const s of runtime) for (const mood of [null, ...MOODS]) for (const event of [null, 'celebrate']) {
    const r = resolveExpression({ state: s, mood, event });
    assert(r.shown === s && r.mood === null && r.event === null, `${s} must beat ${mood}/${event}`);
  }
  for (const mood of MOODS) assert(resolveExpression({ mood }).shown === mood && resolveExpression({ state: 'idle', mood }).shown === mood, `mood over idle ${mood}`);
  assert(resolveExpression({ event: 'celebrate', mood: 'sheepish' }).shown === 'celebrate' && resolveExpression({ event: 'celebrate' }).mood === 'glad', 'celebrate resolves to glad');
  assert(resolveExpression({}).shown === 'idle' && resolveExpression({ state: 'bogus', mood: 'bogus' }).shown === 'idle', 'unknown input is idle');
  const g = genome(H1k[0]);
  assert(frame(g, { state: 'offline', mood: 'glad', size: 96, t: 900 }).pose.eyes === 'closed', 'offline beats glad in the pose');
});

test('1.4: a mood never changes a fill and never touches the seam, the mouth or block positions', () => {
  for (const h of H200) {
    const g = genome(h);
    for (const mood of MOODS) for (const size of [18, 36, 96]) for (const t of [0, 120, 350, 2000, 9000]) {
      const a = pose(g, { mood, size, t }).pose, b = pose(g, { size, t }).pose;
      assert(JSON.stringify(a.blocks) === JSON.stringify(b.blocks), `${mood} moved a block ${h}`);
      assert(JSON.stringify([a.gL, a.gR, a.slot, a.mute, a.body, a.content]) === JSON.stringify([b.gL, b.gR, b.slot, b.mute, b.body, b.content]), `${mood} touched the seam ${h}`);
      assert(a.mouthOp === 0 && b.mouthOp === 0, `${mood} opened the mouth ${h}`);
      const fills = svg => [...svg.matchAll(/(?:fill|stroke)="(hsl[^"]*)"/g)].map(m => m[1]);
      const fa = new Set(fills(render(g, { mood, size, t }))), fb = new Set(fills(render(g, { size, t })));
      for (const c of fa) assert(fb.has(c), `${mood} used a colour the buddy doesn't have (${c}) ${h}`);
      const blockFills = svg => [...svg.matchAll(/<path d="[^"]*" fill="(hsl[^"]*)"/g)].map(m => m[1]).sort().join();
      assert(blockFills(render(g, { mood, size, t })) === blockFills(render(g, { size, t })), `${mood} changed a block fill ${h}`);
    }
  }
});

test('1.4: list mode never loops (<= 32px or list: true); working slides once per 8s, needs-you nudges once per 12s', () => {
  for (const h of H1k.slice(0, 80)) {
    const g = genome(h);
    for (const o of EXPRS) for (const size of [18, 32, 96]) {
      const opts = { ...o, size, list: size === 96 };
      let prev = null;
      for (let t = 500; t <= 26000; t += 50) {
        const q = pose(g, { ...opts, t }).pose; delete q.blinkY; const cur = JSON.stringify(q);
        const window = (o.state === 'working' && t >= 8000 && t % 8000 <= 1050) || (o.state === 'needs-you' && t >= 12000 && t % 12000 <= 750) || (o.event && t < 800);
        if (prev && !window) assert(cur === prev, `${JSON.stringify(o)} moves in list mode at ${size}px t=${t} (${h})`);
        prev = cur;
        assert(!pose(g, { ...opts, t }).meta.looping, `list mode reports looping ${h}`);
      }
    }
  }
  const g = genome(H1k[3]);
  assert(JSON.stringify(pose(g, { state: 'thinking', size: 96, t: 600 }).pose) !== JSON.stringify(pose(g, { state: 'thinking', size: 96, t: 1300 }).pose), 'the full loop should run at 96px');
  assert(pose(g, { state: 'thinking', size: 32, hover: true, t: 600 }).meta.looping, 'hover lets a list avatar loop');
  return 'sampled every 50ms to 26s; only blinks and the 8s / 12s windows change';
});

test('1.4: reduced motion keeps every pose and glyph and drops only movement', () => {
  for (const h of H1k.slice(0, 100)) {
    const g = genome(h);
    for (const o of EXPRS) for (const size of [18, 96]) {
      const ps = [0, 140, 1300, 8300, 12200].map(t => JSON.stringify(pose(g, { ...o, size, t, motion: 'still', entrance: true, from: { state: 'error' } }).pose));
      assert(ps.every(x => x === ps[0]), `still mode moves ${h} ${JSON.stringify(o)}`);
      const svg = render(g, { ...o, size, motion: 'still' });
      if (o.state === 'needs-you') assert(svg.includes('hsl(44 95% 84%)'), `needs-you lost its glyph slot under reduced motion ${h}`);
    }
  }
});

test('1.5: face fill = the genome tone in every state and mood, and the face stays (offline is a ghost under the mute)', () => {
  for (const h of H1k) {
    const g = genome(h), D = g.derived, tone = css(D.blocks[D.fbI].tone);
    for (const o of EXPRS) for (const size of [18, 36, 96]) {
      const F = frame(g, { ...o, size, t: 2000 });
      const faces = []; walk(F.items, (x, op) => { if (x.k === 'path' && x.face) faces.push({ fill: x.fill, op }); });
      assert(faces.length >= 1 && faces.length <= (o.state === 'speaking' ? 2 : 1) && faces.every(f => f.fill === tone), // 1.10: a speaking bounce lays the grown face over its home block, same tone
         `face fill ${faces.map(f => f.fill)} != ${tone} (${h} ${JSON.stringify(o)} ${size})`);
      assert(faces[0].op > 0, `face hidden in ${JSON.stringify(o)} ${h}`);
    }
  }
});

test('1.4: behaviour is a renderer stream, not a trait; temperament split near 50/35/15', () => {
  const c = { calm: 0, bright: 0, sly: 0 };
  for (const g of G20k.slice(0, 5000)) {
    const b = behaviour(g); c[b.temperament]++;
    assert(!('behaviour' in g.features) && !JSON.stringify(traits(g)).match(/calm|bright|sly|assemble|unfold/), `behaviour leaked into the genome ${g.hash}`);
  }
  for (const [k, w] of [['calm', 0.5], ['bright', 0.35], ['sly', 0.15]]) assert(Math.abs(c[k] / 5000 - w) < 0.03, `${k} ${c[k]}`);
  return `calm ${c.calm} · bright ${c.bright} · sly ${c.sly} of 5,000`;
});

test('reserved mood channels: no genome v1 output uses arc eyes, tilt, down gaze or a hop (20,000 base + variants)', () => {
  const MOOD_WORDS = /\b(arc|smile|tilt|tilted|down|hop|hops|glad|curious|sheepish|celebrate)\b/i;
  for (const [i, base] of G20k.entries()) {
    for (const g of i < 2000 ? [base, genome(base.hash, { variant: 'chat-b' })] : [base]) {
      const f = g.features, D = g.derived;
      assert(['dot', 'pill'].includes(f.eyes), `eye channel ${f.eyes}`);
      assert(f.gaze !== 'down' && D.face.gaze[1] <= 0, `down gaze ${g.hash}`);
      assert(D.blocks.every(b => Number.isInteger(b.rot)) && !('tilt' in f) && !('tilt' in D), `tilt ${g.hash}`);
      assert(!JSON.stringify(traits(g)).match(MOOD_WORDS) && !Object.keys(f).some(k => MOOD_WORDS.test(k)), `mood word in the genome ${g.hash}`);
      if (i < 1000) {
        const p = pose(g, { size: 96, t: 0 }).pose;
        assert(p.eyes === 'open' && p.tile.rot === 0 && p.look[1] === 0 && p.blocks.every(b => b.dy === 0), `the base render uses a mood channel ${g.hash}`);
      }
    }
  }
});

/* ---------------------------------------------------------------- 1.5 */

// rotations (degrees) are scaled by 1/25 so one threshold reads both: 0.08 of the tile ~ 2 degrees
const numDiff = (a, b, k = '') => (typeof a === 'number' ? Math.abs(a - b) / (/rot/i.test(k) ? 25 : 1) : a && typeof a === 'object' ? Math.max(0, ...Object.keys(a).map(j => numDiff(a[j], b[j], /^\d+$/.test(j) ? k : j))) : 0);

test('1.5: an interrupt mid-transition is continuous (from carries its elapsed time)', () => {
  let worst = 0;
  for (const h of H1k.slice(0, 150)) {
    const g = genome(h);
    for (const size of [18, 96]) for (const [a, b] of [['working', 'error'], ['needs-you', 'offline'], ['thinking', 'speaking'], ['error', 'idle']]) for (const ta of [40, 100, 180]) {
      const A = { state: a, from: { state: 'idle' } };
      const before = pose(g, { ...A, size, t: ta }).pose;
      const at0 = pose(g, { state: b, from: { ...A, t: ta }, size, t: 0 }).pose;
      assert(numDiff(before, at0) < 1e-9, `interrupt ${a}->${b} jumps by ${numDiff(before, at0)} (${h}, ${size}px, t=${ta})`);
      for (let t = 0; t < 260; t += 4) {
        const d = numDiff(pose(g, { state: b, from: { ...A, t: ta }, size, t }).pose, pose(g, { state: b, from: { ...A, t: ta }, size, t: t + 4 }).pose);
        worst = Math.max(worst, d);
        assert(d < 0.12, `a ${d.toFixed(3)} jump within 4ms after the interrupt (${h} ${a}->${b})`);
      }
    }
  }
  return `largest 4ms step after an interrupt: ${worst.toFixed(4)} (tile units / degrees)`;
});

test('1.5: corner rule: in art mode all ink sits inside the 19% rounded tile; the sheet is square', () => {
  const stripGroup = (svg, start) => { // remove the <g ...> element that begins at `start`, nested groups included
    let depth = 0, i = start;
    const re = /<g\b[^>]*>|<\/g>/g; re.lastIndex = start;
    for (let m; (m = re.exec(svg));) { depth += m[0] === '</g>' ? -1 : 1; if (!depth) return svg.slice(0, start) + svg.slice(re.lastIndex); }
    return svg;
  };
  for (const h of H1k) {
    const g = genome(h), D = g.derived;
    for (const print of ['riso', 'letterpress', 'clean']) for (const mount of ['full-bleed', 'poster-margin']) {
      const gp = { ...g, derived: { ...D, art: { ...D.art, print, mount } } };
      const svg = render(gp, { art: true, size: 300 });
      const cid = (svg.match(/<clipPath id="([^"]*t)"><rect width="100" height="100" rx="19"\/><\/clipPath>/) || [])[1];
      assert(cid, `no rounded 19% tile clip (${print}/${mount}, ${h})`);
      const at = svg.indexOf(`<g clip-path="url(#${cid})"`);
      assert(at > 0, `ink not under the rounded clip (${print}/${mount}, ${h})`);
      let rest = stripGroup(svg, at).replace(/<defs>[\s\S]*?<\/defs>/, '').replace(/<text[^>]*>[^<]*<\/text>/g, '');
      rest = rest.replace(/<(circle|rect) data-eye[^>]*\/>/g, '').replace(/<g fill="[^"]*"( class="[^"]*")?>/g, '<g>'); // the eyes: checked against the rounded tile below
      const tones = new Set([css(D.palette.ground), ...D.blocks.flatMap(b => [css(b.tone), b.plate && css(b.plate)].filter(Boolean)), ...D.art.tones.flatMap(t => [css(t.tone), t.plate && css(t.plate)].filter(Boolean))]);
      for (const m of rest.matchAll(/fill="([^"]*)"/g)) assert(!tones.has(m[1]) || m[1] === css(D.art.paper), `ink ${m[1]} outside the rounded tile (${print}/${mount}, ${h})`);
      assert(/^<svg[^>]*>(<style>[\s\S]*?<\/style>)?<defs>[\s\S]*?<\/defs><rect width="100" height="100" fill=/.test(svg), `the sheet is not a full square (${print}/${mount}, ${h})`);
    }
    assert(!eyesClip(g, 1000), `art eyes leave the rounded tile (${h})`);
  }
  return '1,000 x 3 prints x 2 mounts: only paper, fibres, eyes and the caption outside the rounded clip';
});

test('1.5: needs-you shows an ink "?" on cream, error a paper "!" on red in the same slot; both are labelled', () => {
  for (const h of H1k.slice(0, 200)) {
    const g = genome(h);
    for (const size of [18, 36, 96]) {
      const ask = render(g, { state: 'needs-you', size, t: 1000 }), err = render(g, { state: 'error', size, t: 1000 });
      const sw = size < 24 ? 19 : 15;
      assert(ask.includes(`fill="${ASK_SLOT}"`) && ask.includes('d="M33 37C33 26') && ask.includes(`stroke-width="${sw}"`) && !ask.includes('d="M50 20L50 60"'), `needs-you glyph wrong (${h}, ${size})`);
      assert(err.includes(`fill="${css(ERROR_RED)}"`) && err.includes('d="M50 20L50 60"') && err.includes(`stroke="${css(GLYPH_PAPER)}"`) && !err.includes('M33 37C33 26'), `error glyph wrong (${h}, ${size})`);
      assert(/aria-label="[^"]*, needs you"/.test(ask) && ask.includes('<title>needs you</title>'), `needs-you label (${h})`);
      assert(/aria-label="[^"]*, error"/.test(err) && err.includes('<title>error</title>'), `error label (${h})`);
    }
    // error parts AND slips, and holds still (only needs-you nudges)
    const pe = pose(g, { state: 'error', size: 96, t: 13000 }).pose, pe2 = pose(g, { state: 'error', size: 96, t: 12100 }).pose;
    assert(pe.gL[0] < 0 && pe.gR[0] > 0 && pe.gL[1] !== 0 && pe.slot === 1 && JSON.stringify(pe.blocks) === JSON.stringify(pe2.blocks), `error must part, slip and hold (${h})`);
  }
});

test('1.5.1: the error red: the dE floor applies to Signal only; close buddy tones accepted and counted; UI inks exempt', () => {
  assert(contrast(GLYPH_PAPER, ERROR_RED) >= 4.5, `paper "!" on red ${contrast(GLYPH_PAPER, ERROR_RED).toFixed(2)}`);
  assert(contrast(ERROR_RED, PAGE_LIGHT) >= 3 && contrast(ERROR_RED, PAGE_DARK) >= 3, 'red against the pages');
  const dSig = deltaE(ERROR_RED, SIGNAL_ORANGE);
  assert(dSig >= 15, `red is dE ${dSig.toFixed(1)} from Signal`);
  // Every buddy tone (ground, block tones, plates, art tones) of 20,000: count the ones under the floor, by family.
  const near = {}; let n = 0, min = 99;
  for (const g of G20k) {
    const D = g.derived;
    const tones = [D.palette.ground, ...D.blocks.flatMap(b => [b.tone, b.plate].filter(Boolean)), ...D.art.tones.flatMap(t => [t.tone, t.plate].filter(Boolean))];
    const d = Math.min(...tones.map(c => deltaE(c, ERROR_RED))); min = Math.min(min, d);
    if (d < 15) { n++; near[g.features.hue] = (near[g.features.hue] || 0) + 1; }
  }
  return `paper ! ${contrast(GLYPH_PAPER, ERROR_RED).toFixed(2)}:1, pages ${contrast(ERROR_RED, PAGE_LIGHT).toFixed(2)} / ${contrast(ERROR_RED, PAGE_DARK).toFixed(2)}, Signal dE ${dSig.toFixed(1)}. `
    + `KNOWN: ${n} of 20,000 buddies have a tone under the floor (min dE ${min.toFixed(1)}): ${Object.entries(near).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`;
});

test('1.5.1: zero eye clips in the needs-you and error held poses at 18/28/36/96 (tile edge and rounded corner count; >= half an eye clear at 28+)', () => {
  const inTile = ([x, y], m) => { // inside the rounded tile shrunk by m
    const lo = m, hi = 1 - m, rr = Math.max(0, 0.19 - m);
    if (x < lo - 1e-6 || x > hi + 1e-6 || y < lo - 1e-6 || y > hi + 1e-6) return false;
    const cx = x < lo + rr ? lo + rr : x > hi - rr ? hi - rr : null, cy = y < lo + rr ? lo + rr : y > hi - rr ? hi - rr : null;
    return cx == null || cy == null || Math.hypot(x - cx, y - cy) <= rr + 1e-6;
  };
  let worst = 9;
  for (const h of H1k) {
    const g = genome(h);
    for (const state of ['needs-you', 'error']) for (const size of [18, 28, 36, 96]) {
      const p = pose(g, { state, size, t: 3000 }).pose;
      if (size < 24) { // the mini: eyes through the content transform and the body slide; must stay on the tile
        const c = p.content, a = (c.rot * Math.PI) / 180;
        for (const e of eyeBoxes(g, size).eyes) for (let k = 0; k < 24; k++) {
          const t = (k / 24) * 2 * Math.PI, x = e.cx + p.look[0] + Math.cos(t) * e.w / 2 - 0.5, y = e.cy + p.look[1] + Math.sin(t) * e.h / 2 - 0.5;
          const pt = [0.5 + (x * Math.cos(a) - y * Math.sin(a)) * c.sc + c.dx + p.body[0], 0.5 + (x * Math.sin(a) + y * Math.cos(a)) * c.sc + c.dy + p.body[1]];
          assert(inTile(pt, 0), `mini eye leaves the tile (${state}, ${h})`);
        }
        continue;
      }
      const m = eyeBoxes(g, size).eyes[0].w * Math.max(...p.eyeSc) / 2;
      for (const pts of eyePoints(g, size, p)) for (const pt of pts) {
        assert(inTile(pt, m * 0.999), `eye within half an eye of the tile edge (${state}, ${size}px, ${h})`);
        worst = Math.min(worst, Math.min(pt[0], 1 - pt[0], pt[1], 1 - pt[1]) / m);
      }
      // ...and the eyes look toward the slot
      const D = g.derived, fx = D.face.at[0] + p.blocks[D.fbI].dx, gx = D.partX + (0.3 - 2 * (D.partX > 0.5 ? 0.17 : D.partX < 0.5 ? 0.13 : 0.15)) / 2 + p.partAdj;
      assert(Math.sign(p.look[0] + D.face.gaze[0]) === Math.sign(gx - fx) || Math.abs(gx - fx) < 1e-6, `eyes look away from the slot (${state}, ${size}px, ${h})`);
    }
  }
  return `1,000 x 2 states x 4 sizes: 0 clips; nearest eye to an edge ${worst.toFixed(2)} eye-halves`;
});

/* ---------------------------------------------------------------- 1.6: art seams and captions */

const asPrint = (g, print, mount) => ({ ...g, derived: { ...g.derived, art: { ...g.derived.art, print, mount } } });
const HSL_FILLS = /<(?:path|rect)\b[^>]*?\bfill="(hsl[^"]*)"/g;
test('1.6: no two same-fill shapes are emitted separately in any print (a cutout is a hole in its plate)', () => {
  let cuts = 0;
  for (const h of H1k) {
    const g0 = genome(h), D = g0.derived, ground = css(D.palette.ground);
    if (D.art.tones.some(t => t.plate && css(t.tone) === ground)) cuts++;
    for (const print of ['clean', 'letterpress', 'riso']) for (const mount of ['full-bleed', 'poster-margin']) {
      const g = asPrint(g0, print, mount), svg = render(g, { art: true });
      if (print === 'riso') {
        for (const [ink, layer] of layers(svg)) {
          const n = layer.split(`fill="${ink}"`).length - 1;
          assert(n === 1, `riso drum ${ink} prints ${n} separate pieces (${h} ${mount})`);
        }
        continue;
      }
      const at = svg.indexOf('t)"', svg.indexOf('clip-path="url(#')), tile = svg.slice(at, svg.indexOf('</g></g>', at));
      let fills = [...tile.matchAll(HSL_FILLS)].map(m => m[1]);
      if (print === 'letterpress' && fills[0] === css(D.art.paper)) fills = fills.slice(1); // the paper the press prints on, wholly under the ground
      assert(fills[0] === ground, `tile does not start with the ground (${h} ${print})`);
      const dup = fills.find((f, i) => fills.indexOf(f) !== i);
      assert(!dup, `fill ${dup} emitted as separate pieces (${h} ${print} ${mount})`);
    }
  }
  return `1,000 x 3 prints x 2 mounts; ${cuts} buddies have a cutout, all drawn as a hole in their plate`;
});

test('1.6: caption { title, subline }: poster margin sets the title larger above the subline, the wordmark stays right; full bleed has no text', () => {
  const texts = svg => [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)" font-size="([\d.]+)"[^>]*>([^<]*)<\/text>/g)].map(m => ({ x: +m[1], y: +m[2], fs: +m[3], s: m[4] }));
  for (const h of H1k.slice(0, 50)) {
    const g = genome(h), P = asPrint(g, g.derived.art.print, 'poster-margin'), F = asPrint(g, g.derived.art.print, 'full-bleed');
    const def = render(P, { art: true, token: 3 });
    assert(render(P, { art: true, token: 3, caption: null }) === def, 'caption: null changed the default');
    const d = texts(def);
    assert(d.length === 2 && d[0].s === `No. 0003 · ${traitLine(g)}` && d[1].s === 'block buddies' && d[0].y === 92.6, `default caption changed ${h}`);
    const c = texts(render(P, { art: true, token: 3, caption: { title: 'Brass Otto', subline: 'No. 0003 · Duo · Cobalt' } }));
    assert(c.length === 3, `want title, subline, wordmark: ${JSON.stringify(c)}`);
    const [ti, su, wm] = c;
    assert(ti.s === 'Brass Otto' && su.s === 'No. 0003 · Duo · Cobalt' && wm.s === 'block buddies', 'caption text');
    assert(ti.x === 14 && su.x === 14 && wm.x === 86 && ti.fs > su.fs && su.y > ti.y && su.y < 100 && ti.y > 82, `caption layout ${JSON.stringify(c)}`);
    const only = texts(render(P, { art: true, token: 3, caption: { title: 'Brass Otto' } }));
    assert(only[1].s === `No. 0003 · ${traitLine(g)}`, 'title alone keeps the default line as the subline');
    assert(texts(render(P, { art: true, caption: { title: 'A & <B>' } }))[0].s === 'A &amp; &lt;B&gt;', 'caption text is escaped');
    for (const cap of [undefined, { title: 'Brass Otto', subline: 'x' }]) assert(!/<text/.test(render(F, { art: true, token: 3, caption: cap })), `full bleed carries text ${h}`);
  }
});

test('1.6: caption.mark replaces the wordmark text: right-aligned at x 86, on its baseline, at its cap height; default unchanged', () => {
  const sample = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -744 6275 774"><g fill="currentColor"><path d="M0 0L0 -714L6275 -714L6275 0Z"/></g></svg>';
  const vb = sample.match(/viewBox="([^"]+)"/)[1].split(/[\s,]+/).map(Number), cap = 0.714 * 2.2;
  for (const h of H1k.slice(0, 30)) {
    const g = genome(h), P = asPrint(g, g.derived.art.print, 'poster-margin'), F = asPrint(g, g.derived.art.print, 'full-bleed');
    for (const base of [{}, { title: 'Brass Otto', subline: 'No. 0003 · Duo · Cobalt' }]) {
      const plain = render(P, { art: true, token: 3, caption: Object.keys(base).length ? base : undefined });
      const svg = render(P, { art: true, token: 3, caption: { ...base, mark: sample } });
      assert(!/block buddies<\/text>/.test(svg) && /<g data-mark=""/.test(svg), 'the mark did not replace the text');
      const wordY = +plain.match(/<text x="86" y="([\d.]+)"/)[1];
      const [, tx, ty, k] = svg.match(/<g data-mark="" transform="translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)"/).map(Number);
      assert(ty === wordY, `mark baseline ${ty} != wordmark baseline ${wordY}`);
      assert(Math.abs(-vb[1] * k - cap) < 1e-4 || /data-cap/.test(sample), `mark cap height ${-vb[1] * k} != ${cap}`);
      assert(Math.abs(tx + (vb[0] + vb[2]) * k - 86) < 0.002, 'mark not right-aligned at 86');
      assert(svg.replace(/<g data-mark=""[\s\S]*?<\/g><\/g>|<g data-mark=""[\s\S]*$/, '') !== '' && !/<script/i.test(svg), 'script in mark');
      // everything but the wordmark is identical
      assert(svg.replace(/<g data-mark=""[\s\S]*<\/svg>$/, '') === plain.replace(/<text x="86"[^>]*>block buddies<\/text>[\s\S]*<\/svg>$/, ''), 'the mark moved something else');
    }
    const pd = render(P, { art: true, caption: { mark: 'M0 0L0 -0.7L5 -0.7L5 0Z' } });
    assert(/<path data-mark="" transform="translate\(75 92.6\) scale\(2.2\)"/.test(pd), `path-data mark: ${pd.match(/<path data-mark[^>]*>/)}`);
    assert(!/<text|data-mark/.test(render(F, { art: true, caption: { title: 'x', mark: sample } })), 'full bleed carries a mark');
    assert(render(P, { art: true, token: 3 }) === render(P, { art: true, token: 3, caption: { mark: '' } }), 'an empty mark changed the default');
  }
});

test('options that reach the markup: size is a finite number or the default, scheme is light or dark, token and confetti fills are escaped', () => {
  const evil = '1" onload="alert(1)';
  const hot = s => /onload="alert|<script|onclick|<img|javascript:/i.test(s.replace(/>[^<>]*</g, '><')); // in the tags: a quote in plain text is only text
  const g0 = genome(hashFromId('x')), print = m => asPrint(g0, g0.derived.art.print, m), dims = s => s.match(/ width="([^"]*)" height="([^"]*)"/).slice(1).join();
  // every option, avatar and print, as a string and as an array (what a query-string parser makes of ?size[]=)
  for (const g of [g0, print('poster-margin'), print('full-bleed')]) for (const art of [false, true]) for (const v of [evil, [evil], '<script>', ['<script>'], { a: evil }])
    for (const k of ['size', 'scheme', 'token', 'state', 'mood', 'event', 'crop', 't', 'motion', 'backdrop', 'animate', 'list', 'hover', 'focus', 'rest', 'entrance', 'settle'])
      assert(!hot(render(g, { size: 96, art, [k]: v })), `${k} art=${art} ${JSON.stringify(v)} reached the markup`);
  // size, on every path: the still, a live frame, the crops, the art print
  const paths = [[{}, 36], [{ state: 'working' }, 36], [{ crop: 'pad' }, 36], [{ crop: 'bleed' }, 36], [{ art: true }, 600]];
  for (const [o, d] of paths) {
    const def = render(g0, o);
    assert(dims(def) === `${d},${d}`, `default size ${dims(def)}`);
    for (const bad of [evil, [evil], 'abc', '', ' ', NaN, Infinity, null, true, {}, undefined]) assert(render(g0, { ...o, size: bad }) === def, `size ${String(bad)} is not the default`);
    for (const n of [18, 36, 96, 512, 40.5]) assert(render(g0, { ...o, size: String(n) }) === render(g0, { ...o, size: n }), `size '${n}' differs from ${n}`);
  }
  for (const bad of [evil, 'abc', null]) assert(frame(g0, { size: bad }).size === 36 && pose(g0, { size: bad }).meta.size === 36, 'frame/pose size');
  // token, on the default line and as the subline under a title
  const P = print('poster-margin');
  for (const caption of [undefined, { title: 'a' }]) {
    const s = render(P, { art: true, token: '<script>', caption });
    assert(!/<script/.test(s) && s.includes('No. &lt;script&gt; · '), 'token is not escaped');
    assert(render(P, { art: true, token: '3', caption }) === render(P, { art: true, token: 3, caption }), "token '3' differs from 3");
  }
  const c = render(P, { art: true, caption: { title: '"><img src=x onerror=alert(1)>', subline: '<script>' } });
  assert(!hot(c), 'caption text is not escaped');
  // text and seeds only pick shapes; toy confetti carries its fill into the markup
  assert(!hot(render(g0, { size: 96, state: 'speaking', speech: { seed: evil, text: evil } })), 'speech');
  const bit = fill => render(g0, { size: 96, toy: { confetti: [{ x: 0.5, y: 0.5, s: 0.1, fill }] } });
  assert(!hot(bit(evil)) && bit('hsl(1 2% 3%)').includes('fill="hsl(1 2% 3%)"'), 'confetti fill');
});

/* ---------------------------------------------------------------- reports (informational) */

/* ---------------------------------------------------------------- 1.7.2: blinks close into a capsule */

const eyeItemsOf = F => { const out = []; walk(F.items, x => { if (x.k === 'eye') out.push(x); }); return out; };
const strokesOf = F => { const out = []; walk(F.items, x => { if (x.k === 'stroke' && x.eyes) out.push(x); }); return out; };

test('1.7.2 blink timing: close 60ms ease-in, hold 30ms closed, open 90ms ease-out (180ms); monotone both ways', () => {
  assert(BLINK.close === 60 && BLINK.hold === 30 && BLINK.open === 90 && BLINK_MS === 180, 'timing');
  assert(blinkOpen(0) === 1 && blinkOpen(60) === 0 && blinkOpen(75) === 0 && blinkOpen(89.9) === 0 && blinkOpen(180) === 1, 'keyframes');
  assert(blinkOpen(30) > 0.8 && blinkOpen(135) > 0.8, 'not ease-in closing / ease-out opening');
  for (let t = 1; t < 60; t++) assert(blinkOpen(t) <= blinkOpen(t - 1), 'closing not monotone');
  for (let t = 91; t <= 180; t++) assert(blinkOpen(t) >= blinkOpen(t - 1), 'opening not monotone');
});

test('1.7.2 closed eye: a round-capped capsule exactly as thick as the line stroke (glad arcs, wink) at 18-96px, dots and pills', () => {
  let n = 0;
  for (const h of H1k) {
    const g = genome(h);
    for (const size of [18, 28, 36, 48, 96]) {
      const { e, eyes } = eyeBoxes(g, size), T = lineStroke(e, size);
      const closed = render(g, { size, toy: { blink: [0, 0] } });
      const R = [...closed.matchAll(/<rect data-eye="[lr]" x="[^"]+" y="[^"]+" width="([^"]+)" height="([^"]+)" rx="([^"]+)"/g)];
      assert(R.length === 2, `closed eyes not two stadium rects at ${size}px (${h})`);
      for (const [, w, hh, rx] of R) {
        assert(Math.abs(+hh - T) < 0.011 && Math.abs(+rx - +hh / 2) < 0.011 && +w > +hh, `closed eye ${w}x${hh} rx ${rx}, stroke ${T} (${size}px ${h})`);
        assert(Math.abs(+w - eyes[0].w * 100 * (1 + BLINK_WIDEN)) < 0.011, `closed width ${w} != open +8%`);
      }
      // the glad arcs at this size use the same stroke, so the caps match
      const glad = strokesOf(frame(g, { size, mood: 'glad', motion: 'still' }));
      assert(glad.length && glad.every(x => Math.abs(x.sw - +T.toFixed(2)) < 0.006), `glad stroke ${glad.map(x => x.sw)} != ${T}`);
      n++;
    }
  }
  return `${n} buddy-sizes`;
});

test('1.7.2 no frame thinner than the stroke: every ms of a blink, idle blinks, slow blinks and the print flipbook; corners always min(w,h)/2', () => {
  let frames = 0;
  for (const h of H1k.slice(0, 200)) {
    const g = genome(h);
    for (const size of [18, 36, 96]) {
      const { e } = eyeBoxes(g, size), T = lineStroke(e, size);
      for (const k of [1, 7 / 3]) for (let t = 0; t <= BLINK_MS * k; t += 2) {
        const y = blinkOpen(t, k);
        for (const it of eyeItemsOf(frame(g, { size, toy: { blink: [y, y], eyeSc: [0.7, 0.7] } }))) { assert(it.h >= T - 1e-9 && it.w >= T - 1e-9, `${it.w}x${it.h} < stroke ${T} at ${t}ms`); frames++; }
      }
      const B = behaviour(g); // the renderer's own idle blink, sampled through its window
      for (let t = 0; t < 400; t += 5) for (const it of eyeItemsOf(frame(g, { size: 96, motion: 'full', t: B.blinkOffset + t }))) assert(it.h >= lineStroke(eyeBoxes(g, 96).e, 96) - 1e-9, 'idle blink thinner than the stroke');
    }
    const art = render(g, { art: true, size: 1000, animate: true }), T = lineStroke(eyeBoxes(g, 1000).e, 1000);
    const fr = [...art.matchAll(/<g fill="[^"]+" class="bb-bf bb-bf(\d)">(.*?)<\/g>/g)];
    assert(fr.length === 6, `print flipbook frames ${fr.length}`);
    for (const [, , inner] of fr) for (const m of inner.matchAll(/<rect [^>]*width="([^"]+)" height="([^"]+)" rx="([^"]+)"/g)) assert(+m[2] >= T - 0.011 && Math.abs(+m[3] - Math.min(+m[1], +m[2]) / 2) < 0.011, `print frame ${m[1]}x${m[2]} rx ${m[3]}`);
    assert(/prefers-reduced-motion:reduce\)\{\.bb-blink,\.bb-bf\{animation:none\}/.test(art) && /\.bb-bf\{opacity:0\}/.test(art), 'print blink ignores reduced motion');
    assert(!render(g, { art: true, size: 1000 }).includes('bb-bf'), 'a still print carries blink frames');
  }
  return `${frames} toy frames + idle + print flipbooks, none thinner than the stroke`;
});

test('1.7.2 no clips: the closed capsule (8% wider) stays on the face at 18-96px, and in the needs-you/error clamp', () => {
  let n = 0;
  for (const h of H1k) {
    const g = genome(h), D = g.derived;
    for (const size of [28, 36, 48, 96]) {
      const p = pose(g, { size, toy: { blink: [0, 0] } }).pose;
      for (const pts of eyePoints(g, size, p)) for (const [x, y] of pts) assert(blockAt(g, x, y, size) === D.fbI, `closed eye leaves the face at ${size}px (${h})`);
      n++;
    }
    // the mini: closed capsule inside the inset face shape
    const { eyes, e } = eyeBoxes(g, 18), T = lineStroke(e, 18) / 100;
    for (const b of eyes) { const sh = eyeShape(b.w, b.h, 0, T); for (const dx of [-sh.w / 2, sh.w / 2]) assert(blockAt(g, b.cx + dx, b.cy, 18) === D.fbI, `mini closed eye leaves the face (${h})`); }
  }
  return `${n} closed poses`;
});

test('1.7.2 glad / offline changes go through the closed capsule (one eye geometry), continuously', () => {
  for (const h of H1k.slice(0, 100)) {
    const g = genome(h);
    for (const [a, b] of [[{}, { mood: 'glad' }], [{ mood: 'glad' }, {}], [{}, { state: 'offline' }], [{ mood: 'sheepish' }, { mood: 'glad' }]]) {
      const P = t => pose(g, { ...b, size: 96, from: a, t }).pose, settle = (b.state === 'offline' || a.state === 'offline') ? 260 : 200;
      const toLine = !!(b.mood === 'glad' || b.state);
      const mid0 = P(settle * 0.499), mid1 = P(settle * 0.501);
      const openSide = toLine ? mid0 : mid1;
      assert(openSide.eyes === 'open' && Math.max(...openSide.blinkY) < 0.01, `not closed at the switch (${JSON.stringify(a)}->${JSON.stringify(b)}: ${openSide.eyes} ${openSide.blinkY})`);
      let last = null;
      for (let t = 0; t <= settle; t += 4) { const y = P(t).blinkY[0]; if (last != null) assert(Math.abs(y - last) < 0.2, `blinkY jumps ${last}->${y}`); last = y; }
    }
  }
});

test('1.7.3 paired line marks never kiss: glad arcs and offline Us keep a gap >= one stroke (caps included), 1,000 buddies at 18-96px', () => {
  let worst = 9, n = 0;
  for (const h of H1k) {
    const g = genome(h);
    for (const size of [18, 24, 28, 36, 48, 64, 96]) for (const o of [{ mood: 'glad' }, { state: 'offline' }, { event: 'celebrate' }]) {
      const st = strokesOf(frame(g, { ...o, size, motion: 'still' }));
      if (!st.length) continue;
      for (const x of st) {
        const segs = x.d.split('M').filter(Boolean).map(q => q.match(/-?\d*\.?\d+/g).map(Number)); // [x0 y0 qx qy x1 y1]
        if (segs.length < 2) continue;
        const [a, b] = segs[0][0] < segs[1][0] ? segs : [segs[1], segs[0]];
        const gap = b[0] - a[4] - x.sw; // between the left arc's right end and the right arc's left end, minus two half caps
        assert(gap >= x.sw - 0.011, `arcs kiss: gap ${gap.toFixed(2)} < stroke ${x.sw} (${JSON.stringify(o)}, ${size}px, ${h})`);
        worst = Math.min(worst, gap / x.sw); n++;
      }
    }
  }
  return `${n} pairs; tightest gap ${worst.toFixed(2)} strokes`;
});

test('1.7.3 arcs are sized by spacing: 80% of the eye spacing wide unless that would close the gap', () => {
  for (const h of H1k.slice(0, 200)) {
    const g = genome(h), { sp, e } = eyeBoxes(g, 96), sw = lineStroke(e, 96), A = arcSize(sp, sw);
    assert(Math.abs(A.hw - Math.min(0.4 * sp * 100, sp * 50 - sw)) < 1e-9 || A.hw === sw / 2, `arc half-width ${A.hw}`);
  }
});

/** Visual pose delta: tile units; angles /25 deg and modulo whole turns; a shape's own turn weighted by its width (edge-on turns don't show). */
const visDiff = (a, b, k = '', w = 1) => {
  if (k === 'blinkY') return 0; // 1.10: a speech blink (phrase boundary) can land inside the window; a blink is 180ms by design (1.7.2 tests), not a pop
  if (k === 'slotX') return 0; // 1.8: the error <-> needs-you banner crossfade is a colour change over identical geometry (the 1.7.3 slotKind swap was not measured either)
  if (typeof a === 'number') { if (/rot/i.test(k)) return (Math.abs(((((a - b) % 360) + 540) % 360) - 180) / 25) * (k === 'shRot' ? w : 1); return Math.abs(a - b); }
  if (a && typeof a === 'object') { const ww = 'shSx' in a ? Math.min(a.shSx, b.shSx) : w; return Math.max(0, ...Object.keys(a).map(j => visDiff(a[j], b[j], /^\d+$/.test(j) ? k : j, ww))); }
  return 0;
};
const EXPR_ALL = [{}, ...STATES.filter(s => s !== 'idle').map(state => ({ state })), ...MOODS.map(mood => ({ mood })), { event: 'celebrate' }];
const exName = x => x.state || x.mood || x.event || 'idle';

test('1.7.3 seamless: every pair of the 11 expressions (110 transitions) starts where the last one was and never moves more than 0.2 tile per 8ms (no pops), at 18/36/96px, mid-motion interrupts included', () => {
  let worst = 0, where = '', n = 0;
  for (const h of H1k.slice(0, 30)) {
    const g = genome(h);
    for (const size of [18, 36, 96]) for (const X of EXPR_ALL) for (const Y of EXPR_ALL) {
      if (X === Y) continue;
      for (const ta of [120, 300, 4000]) {
        const o = { motion: 'active-only', hover: true, size }, F = { ...X, t: ta }, P = t => pose(g, { ...Y, from: F, t, ...o }).pose;
        let prev = P(0);
        const d0 = visDiff(pose(g, { ...X, t: ta, ...o }).pose, prev);
        assert(d0 < 1e-6, `${exName(X)}->${exName(Y)} does not start where ${exName(X)} was (${d0.toFixed(3)}, ${size}px, ${h})`);
        for (let t = 8; t <= 600; t += 8) {
          const c = P(t), d = visDiff(prev, c);
          if (d > worst) { worst = d; where = `${exName(X)}->${exName(Y)} ${size}px t${t}`; }
          assert(d < 0.2, `${exName(X)}->${exName(Y)} pops by ${d.toFixed(3)} at t=${t} (${size}px, from t=${ta}, ${h})`);
          prev = c;
        }
        n++;
      }
    }
  }
  return `${n} transitions; largest 8ms step ${worst.toFixed(3)} (${where})`;
});

test('1.7.3 glyph honesty (audit P0-1): no frame of any transition shows a slot glyph that neither end owns (error -> idle never flashes "?")', () => {
  const owns = x => (x.state === 'needs-you' ? ['?'] : x.state === 'error' ? ['!'] : []);
  let n = 0;
  for (const h of H1k.slice(0, 60)) {
    const g = genome(h);
    for (const size of [18, 96]) for (const X of EXPR_ALL) for (const Y of EXPR_ALL) {
      if (X === Y) continue;
      const own = new Set([...owns(X), ...owns(Y)]);
      for (let t = 0; t <= 400; t += 10) {
        walk(frame(g, { ...Y, from: { ...X, t: 3000 }, t, size, motion: 'active-only' }).items, (it, op) => {
          if (typeof it.glyph === 'string' && op > 1e-3) assert(own.has(it.glyph), `${exName(X)}->${exName(Y)} shows "${it.glyph}" at ${t}ms (${size}px, ${h})`);
          if (it.slot && op > 1e-3) assert(own.size, `${exName(X)}->${exName(Y)} shows a slot at ${t}ms`);
        });
        n++;
      }
    }
  }
  return `${n} frames`;
});

test('1.7.3 seam (audit P0-1): as the halves close, the ground is drawn once when they are within half a unit', () => {
  for (const h of H1k.slice(0, 100)) {
    const g = genome(h);
    for (let t = 0; t <= 260; t += 4) {
      const F = frame(g, { from: { state: 'error', t: 3000 }, t, size: 96 }), p = F.pose;
      let grounds = 0; walk(F.items, it => { if (it.ground) grounds++; });
      const gap = Math.hypot(p.gR[0] - p.gL[0], p.gR[1] - p.gL[1]);
      assert(gap < 0.005 ? grounds === 1 : grounds === 2, `gap ${gap} drawn as ${grounds} grounds`);
      let under = 0; walk(F.items, it => { if (it.under) under = it.op; });
      if (gap >= 0.005 && p.slot < 1) assert(Math.abs(under - (1 - p.slot ** 4)) < 1e-9, `the gap shows the page as the slot fades (slot ${p.slot}, under ${under})`);
    }
  }
});

test('1.7.3 thinking (audit P1-3): the think block flips like a card inside its cell (edge-on at the turn), never sweeps out of it', () => {
  let flips = 0;
  for (const h of H1k.slice(0, 200)) {
    const g = genome(h), D = g.derived, q0 = D.blocks[D.think];
    if (!q0 || D.think === D.fbI) continue;
    for (let t = 0; t < 2400; t += 20) {
      const q = pose(g, { state: 'thinking', size: 96, hover: true, t }).pose.blocks[D.think];
      // the shape's transform keeps every cell corner inside the cell: |sx·cos| + |sin| <= 1 per axis
      const a = (q.shRot * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)), ex = q.shSc * (q.shSx * c + s), ey = q.shSc * (q.shSx * s + c);
      assert(Math.abs(q.shRot % 90) < 1e-9, `the think block is mid-spin (${q.shRot}deg)`);
      assert(ex <= 1 + 1e-9 && ey <= 1 + 1e-9, `the think block leaves its cell (${ex}, ${ey})`);
      if (q.shSx < 0.05) flips++;
    }
  }
  assert(flips > 0, 'no flip seen');
});

(NAMES ? test : NO_NAMES)('1.7.3 caption fit (audit P0-2): the title ends >= 3 units before the wordmark (shrink to 2.6, then ellipsis) for the longest frozen names and the widest 32-character custom names', () => {
  const longA = [...LIST_A].sort((a, b) => b.length - a.length).slice(0, 20), longB = [...LIST_B].sort((a, b) => b.length - a.length).slice(0, 20);
  const frozen = longA.map((a, i) => nameDisplay(`${a} ${longB[i]}`));
  const custom = ['m'.repeat(MAX_MINT_LENGTH), 'w'.repeat(MAX_MINT_LENGTH), `${'m'.repeat(15)} ${'w'.repeat(16)}`, 'mmmmmmm wwwwwww mmmmmmm wwwwwww'].map(nameDisplay);
  const extreme = ['M'.repeat(32), 'W'.repeat(32)];
  const poster = H1k.map(h => genome(h)).find(g => g.derived.art.mount === 'poster-margin');
  let cut = 0, shrunk = 0, full = 0;
  for (const mark of [undefined, WORDMARK_A]) for (const name of [...frozen, ...custom, ...extreme]) {
    const svg = render(poster, { art: true, size: 1000, token: 9999, caption: { title: name, subline: `No. 9999 · ${traitLine(poster)}`, mark } });
    const m = svg.match(/<text x="14" y="91.2" font-size="([\d.]+)"[^>]*data-caption="title"[^>]*>([^<]*)<\/text>/);
    assert(m, `no title for ${name}`);
    const fs = +m[1], text = m[2].replace(/&amp;/g, '&');
    assert(fs >= CAPTION_FIT.floor - 1e-9 && fs <= CAPTION_FIT.title, `title size ${fs}`);
    const end = 14 + textWidth(text, fs, -0.01);
    const left = mark ? 86 - +((svg.match(/<g data-mark="" transform="translate\(([\d.]+)/) || [])[1] ? 86 - +svg.match(/<g data-mark="" transform="translate\(([\d.]+)/)[1] : 0) : 86 - textWidth('block buddies', 2.2, -0.02);
    assert(end <= left - CAPTION_FIT.gap + 1e-6, `"${name}" ends at ${end.toFixed(2)}, mark starts ${left.toFixed(2)}`);
    if (text.endsWith('…')) { cut++; assert(svg.includes(`data-full="${name}"`), 'a cut title keeps its full name'); } else if (fs < CAPTION_FIT.title) shrunk++; else full++;
    if (frozen.includes(name)) assert(fs === CAPTION_FIT.title && text === name, `a frozen name was resized or cut: ${name} at ${fs}`);
    // the subline never runs off the sheet
    const sm = svg.match(/<text x="14" y="94.8" font-size="([\d.]+)"[^>]*>([^<]*)<\/text>/);
    assert(14 + textWidth(sm[2].replace(/&amp;/g, '&'), +sm[1], 0.04) <= 86 + 1e-6, 'subline past the margin');
  }
  return `${full} at full size (all frozen names), ${shrunk} shrunk, ${cut} cut with an ellipsis`;
});

test('1.7.3 line marks stay on the face (audit P1-2): glad, celebrate and offline strokes (half the stroke included) inside the face block at 28-96px and inside the tile at 18-24px, 1,000 buddies', () => {
  const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  let n = 0;
  for (const h of H1k) {
    const g = genome(h), fi = g.derived.fbI;
    for (const size of [18, 24, 28, 36, 48, 96]) for (const o of [{ mood: 'glad' }, { event: 'celebrate' }, { state: 'offline' }]) {
      const go = (items, M) => items.forEach(it => {
        const m = it.m ? mul(M, it.m) : M;
        if (it.k === 'stroke' && it.eyes) for (const q of it.d.split('M').filter(Boolean)) {
          const [x0, y0, qx, qy, x1, y1] = q.match(/-?\d*\.?\d+/g).map(Number);
          for (let k = 0; k <= 16; k++) for (let a = 0; a < 8; a++) {
            const u = k / 16, x = (1 - u) ** 2 * x0 + 2 * u * (1 - u) * qx + u * u * x1 + (Math.cos((a * Math.PI) / 4) * it.sw) / 2, y = (1 - u) ** 2 * y0 + 2 * u * (1 - u) * qy + u * u * y1 + (Math.sin((a * Math.PI) / 4) * it.sw) / 2;
            const X = (m[0] * x + m[2] * y + m[4]) / 100, Y = (m[1] * x + m[3] * y + m[5]) / 100;
            if (size < 24) assert(X > 0 && X < 1 && Y > 0 && Y < 1, `${JSON.stringify(o)} leaves the tile at ${size}px (${h})`);
            else assert(blockAt(g, X, Y, size) === fi, `${JSON.stringify(o)} stroke leaves the face at ${size}px (${h})`);
          }
          n++;
        }
        if (it.items) go(it.items, m);
      });
      go(frame(g, { ...o, size, motion: 'still' }).items, [1, 0, 0, 1, 0, 0]);
    }
  }
  return `${n} strokes`;
});

test('1.7.3 corner fringe (audit P1-1): the ground leaves out exactly the corner squares a block covers (never where a hole or bare ground shows); stills, clean prints and slid poses', () => {
  let notched = 0;
  for (const h of H1k) {
    const g = genome(h), D = g.derived;
    const svg = render(g, { size: 96 }), m = svg.match(/<g clip-path="url\(#[^)]+\)">(<path d="(M[^"]*Z)" fill="([^"]+)"\/>|<rect width="100" height="100" fill="([^"]+)"\/>)/);
    assert(m, `no ground first in the tile (${h})`);
    assert((m[3] || m[4]) === css(D.palette.ground), 'the first piece is not the ground');
    const pts = m[2] ? m[2].slice(1, -1).split('L').map(q => q.split(' ').map(Number)) : null;
    for (const [cx, cy, k] of [[0, 0, 0], [1, 0, 1], [1, 1, 2], [0, 1, 3]]) {
      const isNotched = pts ? !pts.some(([x, y]) => x === cx * 100 && y === cy * 100) : false;
      // a covered corner square: every sample is ink (block shape, or plate outside a cutout's hole)
      let ink = true;
      for (let a = 0; a < 7 && ink; a++) for (let b = 0; b < 7 && ink; b++) {
        const x = (cx ? 0.81 : 0) + ((a + 0.5) / 7) * 0.19, y = (cy ? 0.81 : 0) + ((b + 0.5) / 7) * 0.19, i = blockAt(g, x, y, 96);
        if (i < 0) { ink = false; break; }
        const B = D.blocks[i];
        if (B.cut) { const u = (x * D.n - B.c) / B.w, v = (y * D.n - B.r) / B.h; const [pu, pv] = [[u, v], [v, 1 - u], [1 - u, 1 - v], [1 - v, u]][((B.rot % 4) + 4) % 4]; if (render(g, { size: 96 }) && blockAt(g, x, y, 96) === i && insideCut(B.prim, pu, pv)) ink = false; }
      }
      assert(isNotched === ink, `corner ${k}: notched ${isNotched}, covered ${ink} (${h})`);
      if (isNotched) notched++;
    }
    const art = render(g, { art: true }); if (D.art.print === 'clean') assert(art.includes(m[2] ? `<path d="${m[2]}" fill="${css(D.palette.ground)}"/>` : `<rect width="100" height="100" fill="${css(D.palette.ground)}"/>`), `the clean print's ground differs from the avatar's (${h})`);
  }
  return `${notched} covered corners left out of the ground over 1,000 buddies (pixel check: build/shots/audit-1.7.3/fringe.txt)`;
});
function insideCut(prim, u, v) { const d2 = (x, y) => x * x + y * y; switch (prim) { case 'disc': return d2(u - 0.5, v - 0.5) <= 0.25; case 'dot': return d2(u - 0.5, v - 0.5) <= 0.0529; case 'square': return true; case 'quarter': return d2(u, 1 - v) <= 1; case 'half': return d2(u - 0.5, v - 1) <= 0.25; case 'arch': return v >= 0.5 || d2(u - 0.5, v - 0.5) <= 0.25; case 'triangle': return u <= v; case 'leaf': return d2(u, v) <= 1 && d2(1 - u, 1 - v) <= 1; default: return false; } }

test('1.7.3 WebKit seams (audit P1-4), 1.8.2: a cutout is a true hole in its plate in every frame (still, moving, held), so no hole edge lies on a plate edge and nothing fills it; the x-ray, which draws cutouts as shapes, keeps the 1.7.3 fill', () => {
  let n = 0;
  const sq = (x0, y0, x1, y1) => `M${+x0.toFixed(2)} ${+y0.toFixed(2)}L${+x1.toFixed(2)} ${+y0.toFixed(2)}L${+x1.toFixed(2)} ${+y1.toFixed(2)}L${+x0.toFixed(2)} ${+y1.toFixed(2)}Z`;
  for (const h of H1k.slice(0, 300)) {
    const g = genome(h), D = g.derived, k = 100 / D.n, cuts = D.blocks.filter(b => b.cut);
    for (const o of [{ size: 200 }, { size: 200, toy: { tile: { m: [1.1, 0, 0, 0.9, -5, 10] } } }, { size: 200, state: 'working', t: 600, list: true }]) {
      const svg = render(g, o);
      assert(!/data-hole/.test(svg), `a hole fill in ${h} ${JSON.stringify(o)}`);
      // no cutout's plate is drawn as its whole square (a disc or dot is cut as a reversed circle inside its square)
      for (const b of cuts) if (b.prim !== 'disc' && b.prim !== 'dot') assert(!svg.includes(sq(b.c * k, b.r * k, (b.c + b.w) * k, (b.r + b.h) * k)), `a whole cutout plate in ${h} ${JSON.stringify(o)}`);
    }
    const xray = render(g, { size: 200, toy: { ground: 0.04, tile: { m: [1.1, 0, 0, 0.9, -5, 10] } } });
    assert((xray.match(/data-hole=""/g) || []).length === cuts.length, `x-ray holes not filled while moving (${h})`);
    n += cuts.length;
  }
  return `${n} cutouts over 300 buddies, 3 poses each`;
});


test('report: eye clips and 36px look-alikes on the 1,000-buddy contact sheet', () => {
  const G = H1k.map(h => genome(h));
  const clip = { 18: 0, 28: 0, 36: 0, art: 0 }, any = G.filter(g => {
    let c = false;
    for (const s of [18, 28, 36]) if (eyesClip(g, s)) { clip[s]++; c = true; }
    if (eyesClip(g, 1000, { art: true })) { clip.art++; c = true; }
    return c;
  }).length;
  let neighbours = 0; const seen = new Map();
  G.forEach((g, i) => { const s = signature36(g); if (i && s === signature36(G[i - 1])) neighbours++; seen.set(s, (seen.get(s) || 0) + 1); });
  const dupGroups = [...seen.values()].filter(v => v > 1).length;
  return `clip any ${any}/1000 (18px ${clip[18]}, 28px ${clip[28]}, 36px ${clip[36]}, art ${clip.art}); identical neighbours ${neighbours}; signature groups shared anywhere ${dupGroups}`;
});

console.log(`\n${passed} passed, ${failed} failed${skipped ? `, ${skipped} skipped` : ''}`);
console.log(`sample: ${traitLine(G20k[0])}  ${JSON.stringify(traits(G20k[0]))}`);
process.exit(failed ? 1 : 0);
