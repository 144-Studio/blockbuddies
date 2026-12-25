// bb-vp8l: a deterministic, pure-JS lossless WebP (VP8L) encoder with a colour cache and long-range LZ77, for the
// frames of the 1.9 animated WebPs. Zero dependencies. bb-encode's encodeWebP (pinned, it made every 1.8.x still)
// is left as it is; this is a second, stronger encoder for animation, where a frame budget matters.
//
//   encodeVP8L(rgba, w, h)  -> the VP8L chunk ('VP8L' + size + bitstream + pad)
//
// What it does: no transforms; a colour cache of 2^CACHE_BITS entries (antialiased edge colours repeat, so a hit is
// one symbol instead of four); LZ77 copies found by a hash chain over pixel pairs (window WINDOW pixels, chain depth
// CHAIN, longest match wins, ties to the nearer source), coded with VP8L's 2D distance codes when the source is a
// near neighbour (the row above shifted by a pixel or two is the common case under motion). Greedy parse, one
// prefix-code group. Integer maths and fixed tie-breaks, so the same pixels always give the same bytes.

import { codeLengths } from './encode.js';

export const VP8L_VERSION = 'bb-vp8l 1.0.0';
const CACHE_BITS = 10, WINDOW = 1 << 18, CHAIN = 48, MIN_MATCH = 3, MAX_LEN = 4096;
export const VP8L_SETTINGS = `lossless VP8L, no transforms, colour cache ${CACHE_BITS} bits, hash-chain LZ77 (pixel pairs, window ${WINDOW}, depth ${CHAIN}, min ${MIN_MATCH}, max ${MAX_LEN}, longest then nearest), 2D distance codes, greedy parse, one prefix-code group`;

class Bits {
  constructor() { this.buf = new Uint8Array(1 << 16); this.n = 0; this.acc = 0; this.nb = 0; }
  byte(v) { if (this.n === this.buf.length) { const b = new Uint8Array(this.buf.length * 2); b.set(this.buf); this.buf = b; } this.buf[this.n++] = v; }
  put(v, n) { while (n > 0) { const k = Math.min(n, 16); this.acc |= (v & ((1 << k) - 1)) << this.nb; this.nb += k; v >>>= k; n -= k; while (this.nb >= 8) { this.byte(this.acc & 0xff); this.acc >>>= 8; this.nb -= 8; } } }
  bytes() { if (this.nb > 0) { this.byte(this.acc & 0xff); this.acc = 0; this.nb = 0; } return this.buf.slice(0, this.n); }
}
function codesOf(len) {
  let max = 0; for (const l of len) if (l > max) max = l;
  const bl = new Int32Array(max + 2), next = new Int32Array(max + 2), out = new Int32Array(len.length);
  for (const l of len) if (l) bl[l]++;
  let code = 0; for (let b = 1; b <= max; b++) { code = (code + bl[b - 1]) << 1; next[b] = code; }
  for (let i = 0; i < len.length; i++) if (len[i]) { let c = next[len[i]]++, r = 0; for (let k = 0; k < len[i]; k++) { r = (r << 1) | (c & 1); c >>= 1; } out[i] = r; }
  return out;
}
function rleLengths(lens) {
  const out = [];
  for (let i = 0; i < lens.length;) {
    const v = lens[i]; let r = 1; while (i + r < lens.length && lens[i + r] === v) r++;
    if (v === 0) {
      let left = r;
      while (left >= 11) { const k = Math.min(138, left); out.push([18, k - 11, 7]); left -= k; }
      if (left >= 3) { out.push([17, left - 3, 3]); left = 0; }
      while (left-- > 0) out.push([0]);
    } else {
      out.push([v]); let left = r - 1;
      while (left >= 3) { const k = Math.min(6, left); out.push([16, k - 3, 2]); left -= k; }
      while (left-- > 0) out.push([v]);
    }
    i += r;
  }
  return out;
}
const CL_ORDER = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
function prefixOf(v) {
  const d = v - 1;
  if (d < 4) return [d, 0, 0];
  const hb = 31 - Math.clz32(d), second = (d >> (hb - 1)) & 1, nb = hb - 1;
  return [2 * hb + second, nb, d & ((1 << nb) - 1)];
}
// VP8L's 120 near-neighbour distance codes (RFC 9649 §4.2.2): code i+1 -> (dx, dy) with dy = v >> 4, dx = 8 - (v & 15)
const PLANE = [0x18, 0x07, 0x17, 0x19, 0x28, 0x06, 0x27, 0x29, 0x16, 0x1a, 0x26, 0x2a, 0x38, 0x05, 0x37, 0x39, 0x15, 0x1b, 0x36, 0x3a, 0x25, 0x2b, 0x48, 0x04, 0x47, 0x49, 0x14, 0x1c, 0x35, 0x3b, 0x46, 0x4a, 0x24, 0x2c, 0x58, 0x45, 0x4b, 0x34, 0x3c, 0x03, 0x57, 0x59, 0x13, 0x1d, 0x56, 0x5a, 0x23, 0x2d, 0x44, 0x4c, 0x55, 0x5b, 0x33, 0x3d, 0x68, 0x02, 0x67, 0x69, 0x12, 0x1e, 0x66, 0x6a, 0x22, 0x2e, 0x54, 0x5c, 0x43, 0x4d, 0x65, 0x6b, 0x32, 0x3e, 0x78, 0x01, 0x77, 0x79, 0x53, 0x5d, 0x11, 0x1f, 0x64, 0x6c, 0x42, 0x4e, 0x76, 0x7a, 0x21, 0x2f, 0x75, 0x7b, 0x31, 0x3f, 0x63, 0x6d, 0x52, 0x5e, 0x00, 0x74, 0x7c, 0x41, 0x4f, 0x10, 0x20, 0x62, 0x6e, 0x30, 0x73, 0x7d, 0x51, 0x5f, 0x40, 0x72, 0x7e, 0x61, 0x6f, 0x50, 0x71, 0x7f, 0x60, 0x70];
/** The distance code for a linear distance at width w: the smallest 2D code that decodes to it, else dist + 120. */
function distCodeMap(w) {
  const m = new Map();
  for (let i = 0; i < 120; i++) { const v = PLANE[i], dy = v >> 4, dx = 8 - (v & 15); let d = dy * w + dx; if (d < 1) d = 1; if (!m.has(d)) m.set(d, i + 1); }
  return d => m.get(d) ?? d + 120;
}

export function encodeVP8L(rgba, w, h) {
  const n = w * h, P = new Uint32Array(n);
  let alphaUsed = false;
  for (let i = 0; i < n; i++) { P[i] = ((rgba[i * 4 + 3] << 24) | (rgba[i * 4] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4 + 2]) >>> 0; if (rgba[i * 4 + 3] !== 255) alphaUsed = true; }
  const dcode = distCodeMap(w), CS = 1 << CACHE_BITS, cache = new Uint32Array(CS), cacheSet = new Uint8Array(CS);
  const ci = v => (Math.imul(0x1e35a7bd, v) >>> (32 - CACHE_BITS));
  const HB = 16, head = new Int32Array(1 << HB).fill(-1), prev = new Int32Array(n).fill(-1);
  const hashAt = i => (Math.imul(P[i] ^ Math.imul(P[i + 1], 0x9e3779b1), 0x85ebca6b) >>> (32 - HB));
  const insert = i => { if (i + 1 < n) { const hh = hashAt(i); prev[i] = head[hh]; head[hh] = i; } };
  // symbols: kind 0 literal (argb), 1 cache (idx), 2 copy (len, dcode)
  const kind = [], a1 = [], a2 = [];
  const putCache = v => { const k = ci(v); cache[k] = v; cacheSet[k] = 1; };
  for (let i = 0; i < n;) {
    let bestLen = 0, bestD = 0, bestCode = 0;
    if (i + 1 < n) {
      // the two near sources first (above, left), then the chain
      const tryAt = j => {
        if (j < 0 || j >= i || i - j > WINDOW) return;
        let L = 0; const lim = Math.min(MAX_LEN, n - i);
        while (L < lim && P[j + L] === P[i + L]) L++;
        if (L < MIN_MATCH) return;
        const d = i - j, c = dcode(d);
        if (L > bestLen || (L === bestLen && c < bestCode)) { bestLen = L; bestD = d; bestCode = c; }
      };
      tryAt(i - w); tryAt(i - 1);
      for (let j = head[hashAt(i)], k = 0; j >= 0 && k < CHAIN; j = prev[j], k++) { if (i - j > WINDOW) break; tryAt(j); }
    }
    if (bestLen >= MIN_MATCH) {
      kind.push(2); a1.push(bestLen); a2.push(bestCode);
      for (let k = 0; k < bestLen; k++) { insert(i + k); putCache(P[i + k]); }
      i += bestLen;
    } else {
      const v = P[i], k = ci(v);
      if (cacheSet[k] && cache[k] === v) { kind.push(1); a1.push(k); a2.push(0); }
      else { kind.push(0); a1.push(v); a2.push(0); }
      putCache(v); insert(i); i++;
    }
  }
  const GN = 256 + 24 + CS, fG = new Float64Array(GN), fR = new Float64Array(256), fB = new Float64Array(256), fA = new Float64Array(256), fD = new Float64Array(40);
  for (let s = 0; s < kind.length; s++) {
    if (kind[s] === 0) { const v = a1[s]; fG[(v >>> 8) & 255]++; fR[(v >>> 16) & 255]++; fB[v & 255]++; fA[v >>> 24]++; }
    else if (kind[s] === 1) fG[280 + a1[s]]++;
    else { fG[256 + prefixOf(a1[s])[0]]++; fD[prefixOf(a2[s])[0]]++; }
  }
  const bw = new Bits();
  bw.put(0x2f, 8); bw.put(w - 1, 14); bw.put(h - 1, 14); bw.put(alphaUsed ? 1 : 0, 1); bw.put(0, 3);
  bw.put(0, 1); // no transforms
  bw.put(1, 1); bw.put(CACHE_BITS, 4); // colour cache
  bw.put(0, 1); // no meta prefix codes
  const codes = [];
  for (const f of [fG, fR, fB, fA, fD]) {
    const used = []; for (let i = 0; i < f.length; i++) if (f[i] > 0) used.push(i);
    if (used.length <= 1) {
      const s = used.length ? used[0] : 0;
      if (s < 256) { bw.put(1, 1); bw.put(0, 1); if (s < 2) { bw.put(0, 1); bw.put(s, 1); } else { bw.put(1, 1); bw.put(s, 8); } codes.push({ len: null }); continue; }
      // a lone symbol above 255 (only the green alphabet can have one): a normal code with a zero-weight partner
      f[s === 0 ? 1 : 0] = 1e-9; used.unshift(s === 0 ? 1 : 0);
    }
    const len = codeLengths(f, 15), rl = rleLengths(Array.from(len)), cf = new Float64Array(19);
    for (const r of rl) cf[r[0]]++;
    const clUsed = cf.filter(x => x > 0).length, cl = codeLengths(cf, 7), cc = codesOf(cl);
    let nc = 19; while (nc > 4 && !cl[CL_ORDER[nc - 1]]) nc--;
    bw.put(0, 1); bw.put(nc - 4, 4);
    for (let i = 0; i < nc; i++) bw.put(cl[CL_ORDER[i]], 3);
    bw.put(0, 1);
    for (const r of rl) { if (clUsed > 1) bw.put(cc[r[0]], cl[r[0]]); if (r.length > 1) bw.put(r[1], r[2]); }
    codes.push({ len, code: codesOf(len) });
  }
  const put = (k, s) => { const c = codes[k]; if (c.len) bw.put(c.code[s], c.len[s]); };
  for (let s = 0; s < kind.length; s++) {
    if (kind[s] === 0) { const v = a1[s]; put(0, (v >>> 8) & 255); put(1, (v >>> 16) & 255); put(2, v & 255); put(3, v >>> 24); }
    else if (kind[s] === 1) put(0, 280 + a1[s]);
    else {
      const [lp, lnb, lx] = prefixOf(a1[s]), [dp, dnb, dx] = prefixOf(a2[s]);
      put(0, 256 + lp); if (lnb) bw.put(lx, lnb);
      put(4, dp); if (dnb) bw.put(dx, dnb);
    }
  }
  const data = bw.bytes(), pad = data.length & 1, out = new Uint8Array(8 + data.length + pad);
  out.set([0x56, 0x50, 0x38, 0x4c, data.length & 255, (data.length >>> 8) & 255, (data.length >>> 16) & 255, (data.length >>> 24) & 255], 0);
  out.set(data, 8);
  return out;
}
/** A still lossless WebP file of one image (for tests: dwebp decodes it). */
export function webpFile(rgba, w, h) {
  const c = encodeVP8L(rgba, w, h), out = new Uint8Array(12 + c.length), n = 4 + c.length;
  out.set([0x52, 0x49, 0x46, 0x46, n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255, 0x57, 0x45, 0x42, 0x50], 0); out.set(c, 12);
  return out;
}
