// Block Buddies genome v1 (frozen 2026-10-17).  License: MIT (see LICENSE). The Block Buddies name and marks are not licensed (TRADEMARKS.md).
// FROZEN: any change that moves the feature fingerprint (51b3fc646a663b5d) is v2 work and needs Dorian.
//
// A single zero-dependency ES module: no imports, no Node-only or DOM APIs. It runs
// as-is in browsers, Node, Deno, Bun and workers, so DorkOS can vendor this file.
//
//   genome(hash)                -> { v, hash, features, derived }        the base buddy
//   genome(hash, { variant })   -> the same, plus `variant`                a teammate
//   hashFromId(agentId)         -> "0x" + sha256(agentId)                  canonical input
//   traits(g), traitLine(g)     -> collection traits (never include a variant)
//
// Every feature draws from its own sfc32 stream, seeded from the hash mixed with
// FNV-1a(label). Labels are frozen and carry no version. Adding or tuning a
// feature never moves any other feature: see GENOME-v1.md before editing.
//
// Teammate variants (DorkOS build spec section 15) are a render-time DorkOS concept:
// they recolour one non-face block, are never traits and never go on-chain.

export const GENOME_VERSION = 1;
export const GENOME_VERSION_LABEL = 'genome v1 (frozen 2026-10-17)';

/* ------------------------------------------------------------------ sha256 */

const K256 = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function utf8(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c >= 0xd800 && c < 0xdc00 && i + 1 < str.length) {
      const d = str.charCodeAt(i + 1);
      if (d >= 0xdc00 && d < 0xe000) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++; }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

/** sha256 of a string's UTF-8 bytes, as 64 lowercase hex chars. */
export function sha256Hex(str) {
  const bytes = utf8(String(str));
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const hi = Math.floor(bitLen / 0x100000000), lo = bitLen >>> 0;
  bytes.push(hi >>> 24, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255, lo >>> 24, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const W = new Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < bytes.length; off += 64) {
    for (let t = 0; t < 16; t++) {
      const j = off + t * 4;
      W[t] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) | 0;
    }
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(W[t - 15], 7) ^ rotr(W[t - 15], 18) ^ (W[t - 15] >>> 3);
      const s1 = rotr(W[t - 2], 17) ^ rotr(W[t - 2], 19) ^ (W[t - 2] >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K256[t] + W[t]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  return H.map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

/** The canonical input for an agent: sha256 of its stable id, as 0x + 64 hex. */
export function hashFromId(id) { return '0x' + sha256Hex(id); }

/* ------------------------------------------------------------------ PRNG */

/** FNV-1a (32-bit) over a string's char codes. Stream labels are ASCII. */
export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/** sfc32, a small fast counter PRNG. Returns floats in [0, 1). */
export function sfc32(a, b, c, d) {
  return function () {
    a |= 0; b |= 0; c |= 0; d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

function fmix32(h) {
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

const HASH_RE = /^0x[0-9a-f]{64}$/;
export function normalizeHash(hash) {
  const h = String(hash).trim().toLowerCase();
  const x = h.startsWith('0x') ? h : '0x' + h;
  if (!HASH_RE.test(x)) throw new Error(`Block Buddies: expected a 32-byte hex hash (0x + 64 hex), got "${hash}"`);
  return x;
}

/**
 * One independent stream per feature. The hash gives 8 words; word i is mixed with
 * word i+4 (rotated) and with FNV-1a(label), then sfc32 is warmed up 12 steps.
 */
export function stream(hash, label) {
  const hex = normalizeHash(hash).slice(2);
  const w = [];
  for (let i = 0; i < 8; i++) w.push(parseInt(hex.slice(i * 8, i * 8 + 8), 16) >>> 0);
  const L = fnv1a(label);
  const s = [0, 1, 2, 3].map(i => {
    const k = fmix32((L + Math.imul(i + 1, 0x9e3779b9)) >>> 0);
    const hi = ((w[i + 4] << 16) | (w[i + 4] >>> 16)) >>> 0;
    return fmix32((w[i] ^ hi ^ k) >>> 0);
  });
  const R = sfc32(s[0], s[1], s[2], s[3]);
  for (let i = 0; i < 12; i++) R();
  return R;
}

const wpick = (R, options, weights) => {
  let sum = 0; for (const w of weights) sum += w;
  let x = R() * sum;
  for (let i = 0; i < options.length; i++) { x -= weights[i]; if (x < 0) return options[i]; }
  return options[options.length - 1];
};
const pick = (R, a) => a[Math.floor(R() * a.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ------------------------------------------------------------------ colour */

export function hslToRgb({ h, s, l }) {
  s /= 100; l /= 100;
  const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}
export function lum(c) {
  const [r, g, b] = hslToRgb(c).map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) { const A = lum(a), B = lum(b); return (Math.max(A, B) + 0.05) / (Math.min(A, B) + 0.05); }
export const css = c => `hsl(${c.h.toFixed(1)} ${c.s.toFixed(1)}% ${c.l.toFixed(1)}%)`;

/** OKLab [L, a, b] of an hsl colour (Björn Ottosson's matrices). */
export function oklab(c) {
  const lin = v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const [r, g, b] = hslToRgb(c).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720403 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
/** Colour difference in OKLab, scaled x100 (so 1 is about one just-noticeable step). */
export function deltaE(a, b) { const A = oklab(a), B = oklab(b); return 100 * Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]); }

export const PAGE_LIGHT = { h: 0, s: 0, l: 98 };
export const PAGE_DARK = { h: 0, s: 0, l: 4 };
export const FLOOR_TONE = 1.75;   // every tone against the ground
export const FLOOR_EYE = 3;       // eyes against the face tone
export const FLOOR_GROUND = 3;    // the ground against both page backgrounds

/** DorkOS brand orange (dark-theme token, 24 88% 55%). Only Signal buddies carry it. */
export const SIGNAL_ORANGE = { h: 24, s: 88, l: 55 };
/** Every non-Signal ground and tone stays at least this far (OKLab dE x100) from the orange. */
export const SIGNAL_DE = 15;
export const isSignalOrange = c => !!c && c.h === SIGNAL_ORANGE.h && c.s === SIGNAL_ORANGE.s && c.l === SIGNAL_ORANGE.l;

/** The named hue families. Orange is left out on purpose: it belongs to Signal. */
export const HUES = {
  // Vermilion, Clay and Ochre sit near the brand orange, so they are pulled away from it
  // (each >= dE 15 OKLab; was 8 76 52 · 18 40 50 · 40 70 48 before the 2026-10-17 review).
  Vermilion: { h: 350, s: 72, l: 48 },
  Clay: { h: 0, s: 30, l: 48 },
  Ochre: { h: 46, s: 48, l: 38 },
  Citron: { h: 56, s: 64, l: 46 },
  Moss: { h: 88, s: 34, l: 42 },
  Jade: { h: 152, s: 44, l: 40 },
  Teal: { h: 178, s: 56, l: 36 },
  Cerulean: { h: 198, s: 68, l: 46 },
  Cobalt: { h: 222, s: 66, l: 50 },
  Violet: { h: 268, s: 46, l: 56 },
  Rose: { h: 338, s: 62, l: 60 },
  Slate: { h: 212, s: 14, l: 48 },
};

export const PAPERS = {
  warm: { h: 40, s: 33, l: 94 },
  cool: { h: 210, s: 18, l: 94 },
  newsprint: { h: 48, s: 14, l: 86 },
};

// Push a tone's lightness away from `against` until it reaches `min`.
function separate(c, against, min) {
  if (contrast(c, against) >= min) return c;
  const up = lum(c) >= lum(against);
  for (const dir of up ? [1, -1] : [-1, 1]) {
    const t = { ...c };
    for (let i = 0; i < 70; i++) {
      t.l = clamp(t.l + dir * 1.5, 3, 97);
      if (contrast(t, against) >= min) return t;
      if (t.l === 3 || t.l === 97) break;
    }
  }
  return c;
}
// The floor is a guarantee, not a hope: if nudging can't reach it, fall back to ink or paper.
function enforce(c, against, min, ink, paper) {
  const t = separate(c, against, min);
  if (contrast(t, against) >= min) return t;
  return contrast(ink, against) >= contrast(paper, against) ? ink : paper;
}
// The ground draws the tile's edge, so it holds 3:1 against both page backgrounds.
function fitGround(c) {
  const t = { ...c };
  for (let i = 0; i < 200 && contrast(t, PAGE_LIGHT) < FLOOR_GROUND; i++) t.l -= 0.5;
  for (let i = 0; i < 200 && contrast(t, PAGE_DARK) < FLOOR_GROUND; i++) t.l += 0.5;
  return t;
}

/* ------------------------------------------------------------------ geometry */

export const PRIMS = ['disc', 'dot', 'square', 'quarter', 'half', 'arch', 'triangle', 'leaf'];
export const ASYM = new Set(['quarter', 'half', 'arch', 'triangle', 'leaf']); // rotation you can see
/**
 * The largest inscribed circle of each primitive, cell-local before rotation: [cx, cy, r].
 * The eyes always sit inside it, so they can't leave the face at any size. A triangle's
 * incircle sits low and left, so a triangle face looks down into its corner.
 */
const R2 = Math.SQRT2;
export const INCIRCLE = {
  disc: [0.5, 0.5, 0.5],
  arch: [0.5, 0.5, 0.5],
  quarter: [R2 - 1, 2 - R2, R2 - 1],          // r = 1 / (1 + sqrt 2), tangent to both edges and the arc
  half: [0.5, 0.75, 0.25],
  triangle: [1 - R2 / 2, R2 / 2, 1 - R2 / 2], // right isosceles, legs 1: r = (2 - sqrt 2) / 2
  leaf: [0.5, 0.5, 1 - R2 / 2],
  square: [0.5, 0.5, 0.5],
  dot: [0.5, 0.5, 0.23],
};
/** Where the eyes sit on each primitive (the incircle centre), cell-local, before rotation. */
export const ANCHOR = Object.fromEntries(Object.entries(INCIRCLE).map(([k, v]) => [k, [v[0], v[1]]]));
/** Rotate a cell-local point k quarter turns clockwise (y down). */
export const rotPt = ([x, y], k) => { for (let i = 0; i < ((k % 4) + 4) % 4; i++) [x, y] = [1 - y, x]; return [x, y]; };

// Faces (review, 2026-10-17): disc 30 · arch 28 · quarter 22 · leaf 8 · triangle 6 · half 6.
// A 2x2 face cell keeps the four shapes whose incircle can hold two legible eyes at 36px
// (a 2x2 half or triangle leaves eyes under 2px), with the same relative weights.
const SHAPE_W = {
  faceSmall: [['disc', 30], ['arch', 28], ['quarter', 22], ['leaf', 8]],
  faceBig: [['disc', 30], ['arch', 28], ['quarter', 22], ['leaf', 8], ['triangle', 6], ['half', 6]],
  small2: [['quarter', 3.4], ['half', 2.2], ['triangle', 1.8], ['arch', 1.4], ['disc', 1.2], ['leaf', 0.8], ['dot', 0.8]],
  small3: [['disc', 2.4], ['quarter', 3], ['half', 2], ['triangle', 2], ['square', 1.6], ['dot', 1.6], ['arch', 1], ['leaf', 0.8]],
};
export const SHAPE_WEIGHTS = SHAPE_W;
const wp = (R, pairs) => wpick(R, pairs.map(p => p[0]), pairs.map(p => p[1]));

const RING = [[0, 0], [0, 1], [1, 1], [1, 0]];          // [r, c] clockwise round a 2x2
const L_PATH = [[0, 2], [1, 2], [2, 2], [2, 1], [2, 0]]; // the L round a 2x2 block at top-left of a 3x3
const rotRC = ([r, c], k, n) => { for (let i = 0; i < k; i++) [r, c] = [c, n - 1 - r]; return [r, c]; };

/** Block positions from layout + orientation + placement. Pure; no randomness. */
export function structure(f) {
  const id = f.layout, k = f.orientation;
  if (id.startsWith('quad')) {
    let occ;
    if (id === 'quad4') occ = [0, 1, 2, 3];
    else if (id === 'quad3') occ = [0, 1, 2, 3].filter(i => i !== k);
    else if (id === 'quad2a') occ = [k, (k + 1) % 4].sort((a, b) => a - b);
    else occ = [k % 2, (k % 2) + 2];
    const blocks = occ.map(ri => ({ r: RING[ri][0], c: RING[ri][1], w: 1, h: 1, ring: ri }));
    let fbI = 0; // face: first block in reading order
    blocks.forEach((b, i) => { const a = blocks[fbI]; if (b.r * 2 + b.c < a.r * 2 + a.c) fbI = i; });
    blocks.forEach((b, i) => { b.face = i === fbI; });
    return { n: 2, partX: 0.5, blocks, fbI };
  }
  const big = [[0, 0], [0, 1], [1, 0], [1, 1]].map(p => rotRC(p, k, 3));
  const br = Math.min(...big.map(p => p[0])), bc = Math.min(...big.map(p => p[1]));
  const path = L_PATH.map(p => rotRC(p, k, 3));
  const blocks = [{ r: br, c: bc, w: 2, h: 2, big: true, face: true },
    ...f.placement.map(pi => ({ r: path[pi][0], c: path[pi][1], w: 1, h: 1, path: pi, face: false }))];
  return { n: 3, partX: bc === 0 ? 2 / 3 : 1 / 3, path, blocks, fbI: 0 }; // face: always the big block
}

// The quarter rotation that pivots on the block's corner nearest the tile centre (0 BL, 1 TL, 2 TR, 3 BR).
function cornerToward(R, b, n) {
  const cx = b.c + b.w / 2, cy = b.r + b.h / 2, m = n / 2;
  const right = cx < m ? true : cx > m ? false : R() < 0.5;
  const bottom = cy < m ? true : cy > m ? false : R() < 0.5;
  return bottom ? (right ? 3 : 0) : (right ? 2 : 1);
}
function rotFor(R, b, prim, n) {
  if (prim === 'disc' || prim === 'square' || prim === 'dot') return 0;
  if (prim === 'leaf') return Math.floor(R() * 2);
  if (b.face && (prim === 'arch' || prim === 'half') && R() < 0.7) return 0; // heads stand up
  if (prim === 'quarter') {
    const t = cornerToward(R, b, n), x = R();
    return x < 0.45 ? t : x < 0.75 ? (t + 2) % 4 : Math.floor(R() * 4);
  }
  return Math.floor(R() * 4);
}

/* ------------------------------------------------------------------ the feature table */

const PLATE_P = 0.4; // per eligible non-face block, until the one plate is placed

/**
 * The single source for the avatar and the collection. Each entry is one stream.
 *  - name: key in genome.features      - label: frozen stream label (no version, ever)
 *  - layer: 'avatar' (DorkOS + art) or 'art' (full scale only)
 *  - options/weights: a plain weighted pick. Entries with `draw` are structured;
 *    they read earlier features (table order is dependency order) but only their own stream.
 *  - trait: the collection trait name, or null when the feature isn't a trait.
 */
export const FEATURES = [
  { name: 'hue', label: 'bb.hue', layer: 'avatar', trait: 'Hue', options: Object.keys(HUES), weights: Object.keys(HUES).map(() => 1) },
  { name: 'scheme', label: 'bb.scheme', layer: 'avatar', trait: 'Scheme', options: ['mono', 'duo', 'poster', 'night'], weights: [36, 34, 18, 12] },
  { name: 'accent', label: 'bb.accent', layer: 'avatar', trait: null, options: [-50, 50, 180], weights: [1, 1, 1] },
  { name: 'signal', label: 'bb.signal', layer: 'avatar', trait: 'Signal', options: [false, true], weights: [99, 1] },
  { name: 'layout', label: 'bb.layout', layer: 'avatar', trait: 'Layout', options: ['big1', 'big2', 'quad3', 'quad2a', 'quad2d', 'quad4'], weights: [30, 28, 17, 10, 8, 3] },
  { name: 'orientation', label: 'bb.orientation', layer: 'avatar', trait: null, options: [0, 1, 2, 3], weights: [1, 1, 1, 1] },
  {
    name: 'placement', label: 'bb.placement', layer: 'avatar', trait: null,
    // Which cells of the L the small blocks take (3x3 only).
    draw(R, f) {
      if (f.layout === 'big1') return [wpick(R, [0, 2, 4], [1, 2, 1])];
      if (f.layout === 'big2') return pick(R, [[0, 4], [0, 2], [2, 4], [1, 3], [0, 1], [3, 4]]).slice();
      return null;
    },
  },
  {
    name: 'shapes', label: 'bb.shapes', layer: 'avatar', trait: 'Face',
    // [prim, rot] per block. 2x2 supporting blocks rhyme; quarters lean to pivot on the
    // corner nearest centre; at least one non-face block has a visible rotation.
    draw(R, f) {
      const { n, blocks } = structure(f);
      const rhyme = n === 2 ? wp(R, SHAPE_W.small2) : null;
      const out = blocks.map(b => {
        const prim = b.face ? wp(R, SHAPE_W[b.big ? 'faceBig' : 'faceSmall']) : rhyme || wp(R, SHAPE_W.small3);
        return [prim, rotFor(R, b, prim, n)];
      });
      if (rhyme) {
        const fan = R() < 0.5, same = Math.floor(R() * 4);
        blocks.forEach((b, i) => {
          if (b.face) return;
          const p = out[i][0];
          if (p === 'quarter') { const t = cornerToward(R, b, n); out[i][1] = fan ? (t + 2) % 4 : t; }
          else if (ASYM.has(p)) out[i][1] = p === 'leaf' ? same % 2 : same;
        });
      }
      const others = blocks.map((b, i) => i).filter(i => !blocks[i].face);
      if (!others.some(i => ASYM.has(out[i][0]))) {
        const i = pick(R, others);
        out[i] = ['quarter', rotFor(R, blocks[i], 'quarter', n)];
      }
      return out;
    },
  },
  { name: 'tones', label: 'bb.tones', layer: 'avatar', trait: null, options: [0, 1], weights: [1, 1] },
  {
    name: 'plates', label: 'bb.plates', layer: 'avatar', trait: 'Plate',
    // Per block: null, or { tone: 0|1, cut: bool }. Never on the face block or a square;
    // at most one per buddy.
    draw(R, f) {
      const { blocks } = structure(f);
      let placed = false;
      return blocks.map((b, i) => {
        if (b.face || f.shapes[i][0] === 'square' || placed) return null;
        if (R() >= PLATE_P) return null;
        placed = true;
        const tone = R() < 0.5 ? 0 : 1;
        return { tone, cut: R() < 0.55 };
      });
    },
  },
  { name: 'eyes', label: 'bb.eyes', layer: 'avatar', trait: 'Eyes', options: ['dot', 'pill'], weights: [62, 38] },
  { name: 'spacing', label: 'bb.spacing', layer: 'avatar', trait: 'Eye spacing', options: ['close', 'medium', 'wide'], weights: [1, 1, 1] },
  { name: 'gaze', label: 'bb.gaze', layer: 'avatar', trait: 'Gaze', options: ['center', 'left', 'right', 'up'], weights: [82, 6, 6, 6] },
  {
    name: 'motion', label: 'bb.motion', layer: 'avatar', trait: null,
    // State-rig parameters (which block turns when thinking, error jitter). Never a trait.
    draw(R, f) {
      const { blocks } = structure(f);
      const thinkers = blocks.map((b, i) => i).filter(i => !blocks[i].face && ASYM.has(f.shapes[i][0]));
      const think = pick(R, thinkers);
      const jit = blocks.map((b, i) => {
        const sg = i % 2 ? 1 : -1, m = b.face ? 0.6 : 1;
        return { dx: +((R() - 0.5) * 0.05 * m).toFixed(5), dy: +((R() - 0.5) * 0.035 * m).toFixed(5), rot: +(sg * (2.5 + R() * 4.5) * m).toFixed(3) };
      });
      return { think, jit, blinkPhase: +R().toFixed(4) };
    },
  },
  { name: 'print', label: 'bb.print', layer: 'art', trait: 'Print', options: ['clean', 'riso', 'letterpress'], weights: [50, 30, 20] },
  { name: 'paper', label: 'bb.paper', layer: 'art', trait: 'Paper', options: ['warm', 'cool', 'newsprint'], weights: [55, 37, 8] },
  { name: 'mount', label: 'bb.mount', layer: 'art', trait: 'Mount', options: ['full-bleed', 'poster-margin'], weights: [60, 40] },
];

/** Words that belong to states. No feature name, option or trait value may use them. */
export const RESERVED = ['closed', 'dazed', 'mouth', 'parted', 'seam', 'turned', 'slid', 'sliding', 'crooked', 'tilt', 'asleep', 'offline', 'error', 'speaking', 'thinking', 'working', 'needs'];

/* ------------------------------------------------------------------ genome */

const BIG_SPACING = [0.21, 0.24, 0.27], SMALL_SPACING = [0.19, 0.21, 0.23];
const GAZE = { center: [0, 0], left: [-0.025, 0], right: [0.025, 0], up: [0, -0.025] };

// Rotate a hue away from the brand orange until it is SIGNAL_DE away (OKLab).
function awayFromSignal(c) {
  if (deltaE(c, SIGNAL_ORANGE) >= SIGNAL_DE) return c;
  const d = ((c.h - SIGNAL_ORANGE.h + 540) % 360) - 180, dir = d >= 0 ? 1 : -1;
  const t = { ...c };
  for (let i = 0; i < 90 && deltaE(t, SIGNAL_ORANGE) < SIGNAL_DE; i++) t.h = (t.h + dir * 2 + 360) % 360;
  return t;
}

function palette(f) {
  const base = { ...HUES[f.hue] };
  const { h, s } = base;
  const ink = { h, s: Math.min(s, 40) * 0.45, l: 11 };
  const paper = { h, s: Math.min(s, 60) * 0.4, l: 96 };
  const deep = { h, s: Math.min(s * 0.95, 80), l: 25 };
  const pale = { h, s: Math.min(s * 0.85, 92), l: 87 };
  const accent = f.scheme === 'duo' ? { h: (h + f.accent + 360) % 360, s: clamp(s < 20 ? 62 : s * 0.9, 40, 85), l: 50 } : null;
  let ground = fitGround(f.scheme === 'night' ? deep : base);
  let T;
  if (f.scheme === 'mono') T = [deep, pale];
  else if (f.scheme === 'poster') T = [ink, paper];
  else if (f.scheme === 'duo') T = [accent, lum(ground) > 0.2 ? deep : pale];
  else T = [base, pale];
  if (f.signal) {
    // The orange is exact; the ground darkens (inside its band) until the orange holds the floor.
    T = [{ ...SIGNAL_ORANGE }, T[1]];
    for (let i = 0; i < 200 && contrast(T[0], ground) < FLOOR_TONE && contrast({ ...ground, l: ground.l - 0.5 }, PAGE_DARK) >= FLOOR_GROUND; i++) ground = { ...ground, l: ground.l - 0.5 };
  }
  T = T.map((t, i) => (f.signal && i === 0 ? t : enforce(t, ground, FLOOR_TONE, ink, paper)));
  // Orange only means Signal: every other ground and tone keeps SIGNAL_DE away from it.
  // (The hue families already clear it; this catches duo accents that rotate into orange.)
  for (let pass = 0; pass < 4; pass++) {
    const near = c => deltaE(c, SIGNAL_ORANGE) < SIGNAL_DE;
    const bad = near(ground) || T.some((t, i) => !(f.signal && i === 0) && near(t));
    if (!bad) break;
    if (near(ground)) ground = fitGround(awayFromSignal(ground));
    T = T.map((t, i) => (f.signal && i === 0 ? t : enforce(awayFromSignal(t), ground, FLOOR_TONE, ink, paper)));
  }
  return { ground, T, ink, paper, accent };
}

/** Below this size the avatar is the mini rig: the face shape alone, inset so the ground shows. */
export const MINI_SIZE = 24, SMALL_SIZE = 32;
export const MINI_INSET = 0.76;
const MINI_EYE = 0.16, MINI_SPACING = 0.33;
export const EYE_FIT = 0.9;

/** The pair's reach from its centre: the farthest eye point (a dot's edge or a pill's cap). */
function eyeReach(kind, e, sp) {
  if (kind !== 'pill') return sp / 2 + e / 2;
  const w = e * 0.8, h = e * 1.38;
  return Math.hypot(sp / 2, h / 2 - w / 2) + w / 2;
}
function fitEyes(kind, e, sp, [cx, cy], gaze, rho) {
  const g = Math.hypot(gaze[0], gaze[1]);
  const k = Math.min(1, (rho * EYE_FIT - g) / eyeReach(kind, e, sp));
  e *= k; sp *= k;
  const w = kind === 'pill' ? e * 0.8 : e, h = kind === 'pill' ? e * 1.38 : e;
  return { cx: cx + gaze[0], cy: cy + gaze[1], e, sp, w, h, scale: k };
}

function deriveFrom(f) {
  const S = structure(f);
  const P = palette(f);
  const blocks = S.blocks.map((b, i) => ({ r: b.r, c: b.c, w: b.w, h: b.h, big: !!b.big, face: b.face, prim: f.shapes[i][0], rot: f.shapes[i][1], plate: null, tone: null, cut: false }));
  const fb = blocks[S.fbI];
  fb.tone = P.T[f.tones];
  let alt = 1 - f.tones;
  blocks.forEach((b, i) => {
    if (b.face) return;
    const pl = f.plates[i];
    if (pl) { b.plate = P.T[pl.tone]; b.cut = pl.cut; b.tone = pl.cut ? P.ground : P.T[1 - pl.tone]; }
    else { b.tone = P.T[alt]; alt = 1 - alt; }
  });

  // Face: derived, not a trait. The big block in 3x3, the first block in reading order in 2x2.
  const si = ['close', 'medium', 'wide'].indexOf(f.spacing);
  const spacing = (fb.big ? BIG_SPACING : SMALL_SPACING)[si];
  let eyeColor = contrast(fb.tone, P.ink) >= contrast(fb.tone, P.paper) ? P.ink : P.paper;
  if (contrast(fb.tone, eyeColor) < FLOOR_EYE) eyeColor = contrast(fb.tone, { h: 0, s: 0, l: 0 }) >= contrast(fb.tone, { h: 0, s: 0, l: 100 }) ? { h: 0, s: 0, l: 0 } : { h: 0, s: 0, l: 100 };
  const [ax, ay] = rotPt(ANCHOR[fb.prim], fb.rot);
  const at = [(fb.c + ax * fb.w) / S.n, (fb.r + ay * fb.h) / S.n];
  const rho = (INCIRCLE[fb.prim][2] * fb.w) / S.n; // incircle radius in tile units
  const size = fb.big ? 0.12 : 0.108, gaze = GAZE[f.gaze];
  const mp = v => 0.5 + (v - 0.5) * MINI_INSET;
  const face = {
    block: S.fbI, prim: fb.prim, rot: fb.rot, big: fb.big, anchor: [ax, ay], at,
    eye: f.eyes, size, spacing, gaze, color: eyeColor, incircle: rho,
    // Eye boxes per size class, in tile units. Each pair is scaled down (never up) until it
    // fits EYE_FIT of the face's incircle, gaze included.
    eyes: {
      mini: fitEyes(f.eyes, MINI_EYE, MINI_SPACING, [mp(ax), mp(ay)], gaze, INCIRCLE[fb.prim][2] * MINI_INSET),
      small: fitEyes(f.eyes, size * 1.12, spacing * 1.06, at, gaze, rho),
      full: fitEyes(f.eyes, size, spacing, at, gaze, rho),
    },
  };

  // Art: the paper replaces the poster scheme's paper tone, and shows in the margin.
  const paperColor = { ...PAPERS[f.paper] };
  const artPaper = enforce(paperColor, P.ground, FLOOR_TONE, P.ink, P.paper);
  const swap = c => (f.scheme === 'poster' && c === P.T[1] ? artPaper : c);
  const art = {
    print: f.print, paper: paperColor, mount: f.mount,
    tones: blocks.map(b => ({ tone: swap(b.tone), plate: b.plate ? swap(b.plate) : null })),
  };

  return { n: S.n, partX: S.partX, fbI: S.fbI, palette: P, blocks, face, art, think: f.motion.think };
}

/**
 * Build a genome function from a feature table. `genome` below is the v1 table;
 * tests use this to prove that adding a feature leaves the others alone.
 */
export function makeGenome(table) {
  return function genome(hash, opts) {
    const h = normalizeHash(hash);
    const features = {};
    for (const F of table) {
      const R = stream(h, F.label);
      features[F.name] = F.draw ? F.draw(R, features) : wpick(R, F.options, F.weights);
    }
    const g = { v: GENOME_VERSION, hash: h, features, derived: deriveFrom(features) };
    const variant = opts ? opts.variant : undefined;
    // The base path: no variant, no variant stream, nothing added.
    if (variant === undefined || variant === null || variant === '') return g;
    return withVariant(g, String(variant));
  };
}

/**
 * Genome v1: hash -> { v, hash, features, derived }. Pure and deterministic.
 * genome(hash, { variant }) adds a teammate variant (see below); an empty variant is the base.
 */
export const genome = makeGenome(FEATURES);

/* ------------------------------------------------------------------ teammate variants */

/**
 * The variant stream's label. Frozen, no version, and not a feature: it is read only
 * when a variant is passed, and its draws never land in `features` or `traits()`.
 */
export const VARIANT_LABEL = 'variant-accent';
const VARIANT_OFFSETS = [30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];
const VARIANT_SAT = [52, 64, 76];
export const VARIANT_MIN_DE = 12; // a teammate's tone is at least this far (OKLab) from the base tone

/**
 * sfc32 seeded from mix(hash, FNV-1a(label), variant). Same construction as `stream`, with
 * the variant folded into every seed word through sha256(variant), so any string works
 * (DorkOS passes a session id).
 */
export function variantStream(hash, variant, label = VARIANT_LABEL) {
  const hex = normalizeHash(hash).slice(2), vh = sha256Hex(String(variant));
  const word = (x, i) => parseInt(x.slice(i * 8, i * 8 + 8), 16) >>> 0;
  const rotl16 = x => ((x << 16) | (x >>> 16)) >>> 0;
  const L = fnv1a(label);
  const s = [0, 1, 2, 3].map(i => {
    const k = fmix32((L + Math.imul(i + 1, 0x9e3779b9)) >>> 0);
    const v = fmix32((word(vh, i) ^ rotl16(word(vh, i + 4))) >>> 0);
    return fmix32((word(hex, i) ^ rotl16(word(hex, i + 4)) ^ k ^ v) >>> 0);
  });
  const R = sfc32(s[0], s[1], s[2], s[3]);
  for (let i = 0; i < 12; i++) R();
  return R;
}

/**
 * Which block a buddy's teammates recolour: one non-face block, fixed per buddy (it reads
 * only the hash, never the variant), so every teammate of a role varies the same block.
 * A cutout varies its plate (the visible colour); any other block varies its shape tone.
 * A Signal buddy's orange block is never chosen. Null when no block qualifies.
 */
export function variantSlot(g) {
  const D = g.derived;
  const slots = [];
  D.blocks.forEach((b, i) => {
    if (b.face) return;
    const prop = b.cut ? 'plate' : 'tone';
    if (isSignalOrange(b[prop])) return;
    slots.push({ block: i, prop });
  });
  if (!slots.length) return null;
  return slots[parseInt(g.hash.slice(2, 10), 16) % slots.length];
}

function withVariant(g, variant) {
  const D = g.derived, P = D.palette, slot = variantSlot(g);
  const fb = D.blocks[D.fbI];
  const miniOk = !isSignalOrange(fb.tone); // a Signal face keeps its orange at 18px
  if (!slot) return { ...g, variant: { id: variant, block: null, prop: null, tone: null, mini: null } };
  const b = D.blocks[slot.block], base = b[slot.prop], eye = D.face.color;
  const artBase = D.art.tones[slot.block][slot.prop]; // poster swaps a tone for the paper in art mode
  const far = t => deltaE(t, base) >= VARIANT_MIN_DE && deltaE(t, artBase) >= VARIANT_MIN_DE
    && (!miniOk || deltaE(t, fb.tone) >= VARIANT_MIN_DE); // the 18px mini shows it in place of the face
  const ok = t => contrast(t, P.ground) >= FLOOR_TONE
    && contrast(t, eye) >= FLOOR_EYE                                   // it can carry the eyes at 18px
    && !(slot.prop === 'tone' && b.plate && deltaE(t, b.plate) < VARIANT_MIN_DE) // still reads on its plate
    && deltaE(t, SIGNAL_ORANGE) >= SIGNAL_DE                           // never the brand orange
    && far(t);                                                         // >= dE 12 from the base, everywhere it shows
  // Draw (offset, saturation, lightness) from the variant stream; walk lightness outwards
  // from the draw; if nothing passes, resample from the same stream. Deterministic.
  const R = variantStream(g.hash, variant);
  let tone = null;
  for (let draw = 0; draw < 64 && !tone; draw++) {
    const h = (base.h + VARIANT_OFFSETS[Math.floor(R() * VARIANT_OFFSETS.length)]) % 360;
    const sat = pick(R, VARIANT_SAT);
    const l0 = 36 + Math.floor(R() * 37); // 36..72
    for (let d = 0; d <= 88 && !tone; d += 2) {
      for (const l of d ? [l0 + d, l0 - d] : [l0]) {
        if (l < 6 || l > 94) continue;
        const t = { h, s: sat, l };
        if (ok(t)) { tone = t; break; }
      }
    }
  }
  if (!tone) return { ...g, variant: { id: variant, block: null, prop: null, tone: null, mini: null } };
  const i = slot.block;
  const derived = {
    ...D,
    blocks: D.blocks.map((x, j) => (j === i ? { ...x, [slot.prop]: tone } : x)),
    art: { ...D.art, tones: D.art.tones.map((x, j) => (j === i ? { ...x, [slot.prop]: tone } : x)) },
  };
  return { ...g, derived, variant: { id: variant, block: i, prop: slot.prop, tone, mini: miniOk ? tone : null } };
}

/* ------------------------------------------------------------------ traits */

const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
export const LAYOUT_NAMES = { big1: 'Big and one', big2: 'Big and two', quad3: 'Three and a gap', quad2a: 'Pair', quad2d: 'Diagonal', quad4: 'Four-up' };
const MOUNT_NAMES = { 'full-bleed': 'Full bleed', 'poster-margin': 'Poster margin' };

/** Human-readable traits, in table order, plus `Palette` ("Night · Cobalt"). */
export function traits(g) {
  const f = g.features, out = { Palette: `${cap(f.scheme)} · ${f.hue}` };
  for (const F of FEATURES) {
    if (!F.trait) continue;
    const v = f[F.name];
    if (F.name === 'signal') out.Signal = v ? 'Signal' : 'None';
    else if (F.name === 'layout') out.Layout = LAYOUT_NAMES[v];
    else if (F.name === 'shapes') out.Face = cap(v[g.derived.fbI][0]);
    else if (F.name === 'plates') { const p = v.find(Boolean); out.Plate = p ? (p.cut ? 'Cutout' : 'Plate') : 'None'; }
    else if (F.name === 'mount') out.Mount = MOUNT_NAMES[v];
    else out[F.trait] = cap(String(v));
  }
  return out;
}

/** The one-line trait label: "Night · Cobalt", with "· Signal" on the rare ones. */
export function traitLine(g) {
  return `${cap(g.features.scheme)} · ${g.features.hue}${g.features.signal ? ' · Signal' : ''}`;
}
