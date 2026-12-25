// bb-encode: deterministic, pure-JS image and archive encoders for the avatar export. Zero dependencies.
//
//   encodePNG(rgba, w, h)            PNG: own DEFLATE (not node:zlib, whose bytes vary with the zlib build and the
//                                    CPU), palette when <= 256 colours, else RGB (opaque) or RGBA, no ancillary chunks
//   encodeJPEG(rgba, w, h, q = 90)   baseline JFIF, 4:4:4, libjpeg-scaled Annex K tables, standard Huffman tables
//   encodeWebP(rgba, w, h)           lossless VP8L: no transforms, one prefix-code group, LZ77 copies from the pixel
//                                    above and from the left
//   zip(entries)                     ZIP: fixed 1980-01-01 timestamps, entries in the given order; DEFLATE for text
//
// Same input, same bytes, on any machine and in any Node or browser: integer maths and fixed tie-breaks
// everywhere; the only floats (the JPEG DCT, the colour transform) are plain IEEE operations in a fixed order.

export const ENCODE_VERSION = 'bb-encode 1.0.0';
export const ENCODE_SETTINGS = {
  png: 'own DEFLATE: LZ77 window 32K, hash chain 128, lazy match, nice 258, dynamic Huffman blocks of <= 16K symbols, lengths limited 15/7; palette (PLTE+tRNS, filter 0) when <= 256 RGBA colours, else colour type 2 (opaque) or 6 with per-row min-sum-abs filter; IHDR/PLTE/tRNS/IDAT/IEND only',
  jpg: 'baseline JFIF 1.01, quality 90 (libjpeg scaling of the Annex K tables), 4:4:4, standard Annex K Huffman tables, float DCT',
  webp: 'lossless VP8L, no transforms, no colour cache, one prefix-code group, LZ77 copies from above (plane code 1) and left (plane code 2)',
  zip: 'stored for png/jpg/webp, own DEFLATE for svg/json; DOS time 1980-01-01 00:00; no extra fields',
};

/* ---------------------------------------------------------------- checksums */

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(bytes, crc = 0) { let c = ~crc >>> 0; for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8); return ~c >>> 0; }
function adler32(b) { let a = 1, s = 0; for (let i = 0; i < b.length; i++) { a = (a + b[i]) % 65521; s = (s + a) % 65521; } return ((s << 16) | a) >>> 0; }

/* ---------------------------------------------------------------- bits and Huffman */

class Bits {
  constructor() { this.buf = new Uint8Array(1 << 16); this.n = 0; this.acc = 0; this.nb = 0; }
  byte(v) { if (this.n === this.buf.length) { const b = new Uint8Array(this.buf.length * 2); b.set(this.buf); this.buf = b; } this.buf[this.n++] = v; }
  /** LSB-first: the low `n` bits of v. */
  put(v, n) { while (n > 0) { const k = Math.min(n, 16); this.acc |= (v & ((1 << k) - 1)) << this.nb; this.nb += k; v >>>= k; n -= k; while (this.nb >= 8) { this.byte(this.acc & 0xff); this.acc >>>= 8; this.nb -= 8; } } }
  align() { if (this.nb > 0) { this.byte(this.acc & 0xff); this.acc = 0; this.nb = 0; } }
  bytes() { this.align(); return this.buf.slice(0, this.n); }
}

/**
 * Code lengths for freqs, at most maxLen bits, complete (Kraft sum 1) whenever >= 2 symbols are used. Huffman by
 * the two-queue method over leaves sorted by (freq, symbol); over-long codes are folded back with the JPEG Annex K.3
 * procedure; then the shortest lengths go to the most frequent symbols (ties by symbol). Fully deterministic.
 */
export function codeLengths(freqs, maxLen) {
  const n = freqs.length, len = new Uint8Array(n);
  const used = []; for (let i = 0; i < n; i++) if (freqs[i] > 0) used.push(i);
  if (used.length === 0) return len;
  if (used.length === 1) { len[used[0]] = 1; return len; }
  used.sort((a, b) => freqs[a] - freqs[b] || a - b);
  const m = used.length, W = new Float64Array(2 * m), parent = new Int32Array(2 * m).fill(-1);
  for (let i = 0; i < m; i++) W[i] = freqs[used[i]];
  let li = 0, ni = m, nn = m;
  const take = () => (li < m && (ni >= nn || W[li] <= W[ni]) ? li++ : ni++);
  while (nn < 2 * m - 1) { const a = take(), b = take(); W[nn] = W[a] + W[b]; parent[a] = parent[b] = nn; nn++; }
  const depth = new Int32Array(2 * m);
  for (let i = nn - 2; i >= 0; i--) depth[i] = depth[parent[i]] + 1;
  let maxD = 0; const cnt = new Int32Array(64);
  for (let i = 0; i < m; i++) { cnt[depth[i]]++; if (depth[i] > maxD) maxD = depth[i]; }
  for (let i = maxD; i > maxLen; i--) while (cnt[i] > 0) { let j = i - 2; while (cnt[j] === 0) j--; cnt[i] -= 2; cnt[i - 1]++; cnt[j + 1] += 2; cnt[j]--; }
  const byFreq = used.slice().sort((a, b) => freqs[b] - freqs[a] || a - b);
  let k = 0; for (let L = 1; L <= maxLen; L++) for (let c = 0; c < cnt[L]; c++) len[byFreq[k++]] = L;
  return len;
}
/** Canonical codes for lengths, bit-reversed for an LSB-first stream (DEFLATE and VP8L both). */
function codesOf(len) {
  const max = Math.max(0, ...len), bl = new Int32Array(max + 2), next = new Int32Array(max + 2), out = new Int32Array(len.length);
  for (const l of len) if (l) bl[l]++;
  let code = 0; for (let b = 1; b <= max; b++) { code = (code + bl[b - 1]) << 1; next[b] = code; }
  for (let i = 0; i < len.length; i++) if (len[i]) { let c = next[len[i]]++, r = 0; for (let k = 0; k < len[i]; k++) { r = (r << 1) | (c & 1); c >>= 1; } out[i] = r; }
  return out;
}
/** Two used symbols at least, so every DEFLATE code is complete (a lone symbol gets a zero-frequency partner). */
const atLeastTwo = (freqs, dummy) => { const f = Array.from(freqs); let u = f.filter(x => x > 0).length; for (let i = 0; u < 2 && i < f.length; i++) if (!f[(dummy + i) % f.length]) { f[(dummy + i) % f.length] = 1e-9; u++; } return f; };

/** Run-length code lengths with 16/17/18 (DEFLATE meaning; 16 only right after the same nonzero length, so VP8L reads it the same). */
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

/* ---------------------------------------------------------------- DEFLATE */

const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const LCODE = new Uint16Array(259), DCODE = new Uint8Array(32769);
for (let c = 0; c < 29; c++) for (let l = LBASE[c]; l < (c === 28 ? 259 : LBASE[c + 1]); l++) LCODE[l] = c;
LCODE[258] = 28;
for (let c = 0; c < 30; c++) for (let d = DBASE[c]; d < (c === 29 ? 32769 : DBASE[c + 1]); d++) DCODE[d] = c;
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** Raw DEFLATE (RFC 1951) of bytes. */
export function deflateRaw(data) {
  const n = data.length, W = 32768, HB = 15, HS = 1 << HB, CHAIN = 128, NICE = 258;
  const head = new Int32Array(HS).fill(-1), prev = new Int32Array(W);
  const hash = i => ((data[i] << 10) ^ (data[i + 1] << 5) ^ data[i + 2]) & (HS - 1);
  const insert = i => { if (i + 2 < n) { const h = hash(i); prev[i & (W - 1)] = head[h]; head[h] = i; } };
  const longest = i => {
    let best = 0, dist = 0, cand = i + 2 < n ? head[hash(i)] : -1, chain = CHAIN;
    const max = Math.min(258, n - i);
    while (cand >= 0 && i - cand <= W - 1 && chain-- > 0) {
      if (data[cand + best] === data[i + best]) {
        let l = 0; while (l < max && data[cand + l] === data[i + l]) l++;
        if (l > best) { best = l; dist = i - cand; if (l >= NICE || l === max) break; }
      }
      const nx = prev[cand & (W - 1)];
      if (nx >= cand) break;
      cand = nx;
    }
    return best >= 3 ? [best, dist] : [0, 0];
  };
  const out = new Bits(), syms = [];
  const flush = last => {
    const lf = new Float64Array(286), df = new Float64Array(30);
    for (const s of syms) { if (s < 256) lf[s]++; else { lf[257 + LCODE[s >> 16 & 0x1ff]]++; df[DCODE[s & 0xffff]]++; } }
    lf[256]++;
    const ll = codeLengths(atLeastTwo(lf, 0), 15), dl = codeLengths(atLeastTwo(df, 0), 15);
    let hl = 286; while (hl > 257 && !ll[hl - 1]) hl--;
    let hd = 30; while (hd > 1 && !dl[hd - 1]) hd--;
    const rl = rleLengths([...ll.slice(0, hl), ...dl.slice(0, hd)]), cf = new Float64Array(19);
    for (const r of rl) cf[r[0]]++;
    const cl = codeLengths(atLeastTwo(cf, 0), 7), cc = codesOf(cl);
    let hc = 19; while (hc > 4 && !cl[CL_ORDER[hc - 1]]) hc--;
    out.put(last ? 1 : 0, 1); out.put(2, 2);
    out.put(hl - 257, 5); out.put(hd - 1, 5); out.put(hc - 4, 4);
    for (let i = 0; i < hc; i++) out.put(cl[CL_ORDER[i]], 3);
    for (const r of rl) { out.put(cc[r[0]], cl[r[0]]); if (r.length > 1) out.put(r[1], r[2]); }
    const lc = codesOf(ll), dc = codesOf(dl);
    for (const s of syms) {
      if (s < 256) { out.put(lc[s], ll[s]); continue; }
      const L = s >> 16 & 0x1ff, D = s & 0xffff, c = LCODE[L], d = DCODE[D];
      out.put(lc[257 + c], ll[257 + c]); if (LEXT[c]) out.put(L - LBASE[c], LEXT[c]);
      out.put(dc[d], dl[d]); if (DEXT[d]) out.put(D - DBASE[d], DEXT[d]);
    }
    out.put(lc[256], ll[256]);
    syms.length = 0;
  };
  // symbols: a literal byte, or (length << 16 | distance) with length >= 3 (always >= 256 then)
  let i = 0;
  while (i < n) {
    let [L, D] = longest(i);
    if (L >= 3 && L < NICE && i + 1 < n) { insert(i); const [L2, D2] = longest(i + 1); if (L2 > L) { syms.push(data[i]); i++; L = L2; D = D2; } else { i++; for (let k = 1; k < L; k++) insert(i++); syms.push((L << 16) | D); if (syms.length >= 16384) flush(false); continue; } }
    if (L >= 3) { for (let k = 0; k < L; k++) insert(i++); syms.push((L << 16) | D); }
    else { insert(i); syms.push(data[i++]); }
    if (syms.length >= 16384) flush(false);
  }
  flush(true);
  return out.bytes();
}
/** zlib (RFC 1950) wrapper: CMF 0x78, FLG 0xDA (level 3 "max"), DEFLATE, Adler-32. */
export function zlib(data) {
  const d = deflateRaw(data), o = new Uint8Array(d.length + 6), a = adler32(data);
  o[0] = 0x78; o[1] = 0xda; o.set(d, 2);
  o[o.length - 4] = a >>> 24; o[o.length - 3] = (a >>> 16) & 255; o[o.length - 2] = (a >>> 8) & 255; o[o.length - 1] = a & 255;
  return o;
}

/* ---------------------------------------------------------------- PNG */

const u32 = v => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
function chunk(type, data) {
  const t = [...type].map(c => c.charCodeAt(0)), body = new Uint8Array(4 + data.length);
  body.set(t); body.set(data, 4);
  return [...u32(data.length), ...body, ...u32(crc32(body))];
}
const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };

/** PNG of straight-alpha RGBA 8-bit pixels. */
export function encodePNG(rgba, w, h) {
  const n = w * h;
  let opaque = true; for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) { opaque = false; break; }
  // palette, in order of first appearance, if it fits
  const index = new Map(), pal = [];
  const px = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const v = ((rgba[i * 4] << 24) | (rgba[i * 4 + 1] << 16) | (rgba[i * 4 + 2] << 8) | rgba[i * 4 + 3]) >>> 0;
    px[i] = v;
    if (pal.length <= 256 && !index.has(v)) { index.set(v, pal.length); pal.push(v); }
  }
  const usePal = pal.length <= 256;
  let ihdr, raw, extra = [];
  if (usePal) {
    ihdr = [...u32(w), ...u32(h), 8, 3, 0, 0, 0];
    raw = new Uint8Array(h * (w + 1));
    for (let y = 0; y < h; y++) { raw[y * (w + 1)] = 0; for (let x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = index.get(px[y * w + x]); }
    extra.push(chunk('PLTE', pal.flatMap(v => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255])));
    if (!opaque) { let last = pal.length; while (last > 0 && (pal[last - 1] & 255) === 255) last--; if (last) extra.push(chunk('tRNS', pal.slice(0, last).map(v => v & 255))); }
  } else {
    const bpp = opaque ? 3 : 4, stride = w * bpp;
    ihdr = [...u32(w), ...u32(h), 8, opaque ? 2 : 6, 0, 0, 0];
    const line = new Uint8Array(stride), up = new Uint8Array(stride), cand = Array.from({ length: 5 }, () => new Uint8Array(stride));
    raw = new Uint8Array(h * (stride + 1));
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) for (let c = 0; c < bpp; c++) line[x * bpp + c] = rgba[(y * w + x) * 4 + c];
      let best = 0, bestSum = Infinity;
      for (let f = 0; f < 5; f++) {
        const o = cand[f]; let sum = 0;
        for (let i = 0; i < stride; i++) {
          const a = i >= bpp ? line[i - bpp] : 0, b = up[i], c = i >= bpp ? up[i - bpp] : 0;
          const v = (line[i] - (f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth(a, b, c))) & 255;
          o[i] = v; sum += v < 128 ? v : 256 - v;
        }
        if (sum < bestSum) { bestSum = sum; best = f; }
      }
      raw[y * (stride + 1)] = best; raw.set(cand[best], y * (stride + 1) + 1);
      up.set(line);
    }
  }
  const parts = [[137, 80, 78, 71, 13, 10, 26, 10], chunk('IHDR', ihdr), ...extra, chunk('IDAT', zlib(raw)), chunk('IEND', [])];
  return Uint8Array.from(parts.flat());
}

/* ---------------------------------------------------------------- JPEG (baseline) */

const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
const QL = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const QC = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, ...Array(32).fill(99)];
// Annex K standard Huffman tables: [counts per length 1..16], [values]
const HT = {
  dcL: [[0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]],
  dcC: [[0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]],
  acL: [[0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d], [0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa]],
  acC: [[0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77], [0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa]],
};
/** value -> [code, length] (MSB-first, as JPEG writes) */
function jpegCodes([counts, vals]) { const t = new Map(); let code = 0, k = 0; for (let L = 1; L <= 16; L++) { for (let i = 0; i < counts[L - 1]; i++) t.set(vals[k++], [code++, L]); code <<= 1; } return t; }
const COS = (() => { const c = new Float64Array(64); for (let x = 0; x < 8; x++) for (let u = 0; u < 8; u++) c[x * 8 + u] = Math.cos(((2 * x + 1) * u * Math.PI) / 16); return c; })();

/** Baseline JPEG (JFIF) of RGBA pixels (alpha ignored: export only JPEG-encodes opaque crops). */
export function encodeJPEG(rgba, w, h, quality = 90) {
  const q = Math.min(100, Math.max(1, quality)), sc = q < 50 ? 5000 / q : 200 - 2 * q;
  const qt = T => T.map(v => Math.min(255, Math.max(1, Math.floor((v * sc + 50) / 100))));
  const QLs = qt(QL), QCs = qt(QC);
  const out = [];
  const seg = (m, body) => out.push(0xff, m, ((body.length + 2) >> 8) & 255, (body.length + 2) & 255, ...body);
  out.push(0xff, 0xd8);
  seg(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  seg(0xdb, [0, ...ZIGZAG.map(i => QLs[i]), 1, ...ZIGZAG.map(i => QCs[i])]);
  seg(0xc0, [8, (h >> 8) & 255, h & 255, (w >> 8) & 255, w & 255, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1]);
  seg(0xc4, [0x00, ...HT.dcL[0], ...HT.dcL[1], 0x10, ...HT.acL[0], ...HT.acL[1], 0x01, ...HT.dcC[0], ...HT.dcC[1], 0x11, ...HT.acC[0], ...HT.acC[1]]);
  seg(0xda, [3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0]);
  const DC = [jpegCodes(HT.dcL), jpegCodes(HT.dcC)], AC = [jpegCodes(HT.acL), jpegCodes(HT.acC)];
  let acc = 0, nb = 0;
  const put = (code, len) => { for (let i = len - 1; i >= 0; i--) { acc = (acc << 1) | ((code >> i) & 1); if (++nb === 8) { out.push(acc); if (acc === 0xff) out.push(0); acc = 0; nb = 0; } } };
  const cat = v => { let a = Math.abs(v), n = 0; while (a) { n++; a >>= 1; } return n; };
  const bitsOf = (v, n) => (v < 0 ? v + (1 << n) - 1 : v);
  const pred = [0, 0, 0], blk = new Float64Array(64), tmp = new Float64Array(64);
  for (let by = 0; by < h; by += 8) for (let bx = 0; bx < w; bx += 8) for (let comp = 0; comp < 3; comp++) {
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const sx = Math.min(w - 1, bx + x), sy = Math.min(h - 1, by + y), i = (sy * w + sx) * 4, r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      blk[y * 8 + x] = (comp === 0 ? 0.299 * r + 0.587 * g + 0.114 * b - 128 : comp === 1 ? -0.168736 * r - 0.331264 * g + 0.5 * b : 0.5 * r - 0.418688 * g - 0.081312 * b);
    }
    for (let y = 0; y < 8; y++) for (let u = 0; u < 8; u++) { let s = 0; for (let x = 0; x < 8; x++) s += blk[y * 8 + x] * COS[x * 8 + u]; tmp[y * 8 + u] = s * (u ? 0.5 : Math.SQRT1_2 / 2); }
    const Q = comp ? QCs : QLs, co = new Int32Array(64);
    for (let u = 0; u < 8; u++) for (let v = 0; v < 8; v++) { let s = 0; for (let y = 0; y < 8; y++) s += tmp[y * 8 + u] * COS[y * 8 + v]; s *= v ? 0.5 : Math.SQRT1_2 / 2; co[v * 8 + u] = Math.round(s / Q[v * 8 + u]); }
    const t = comp ? 1 : 0, dc = co[0], diff = dc - pred[comp]; pred[comp] = dc;
    const dn = cat(diff), [dcc, dcl] = DC[t].get(dn); put(dcc, dcl); if (dn) put(bitsOf(diff, dn), dn);
    let run = 0;
    for (let k = 1; k < 64; k++) {
      const v = co[ZIGZAG[k]];
      if (v === 0) { run++; continue; }
      while (run > 15) { const [c, l] = AC[t].get(0xf0); put(c, l); run -= 16; }
      const n = cat(v), [c, l] = AC[t].get((run << 4) | n); put(c, l); put(bitsOf(v, n), n); run = 0;
    }
    if (run) { const [c, l] = AC[t].get(0x00); put(c, l); }
  }
  if (nb) put((1 << (8 - nb)) - 1, 8 - nb);
  out.push(0xff, 0xd9);
  return Uint8Array.from(out);
}

/* ---------------------------------------------------------------- WebP lossless (VP8L) */

const VP8L_CL_ORDER = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
/** LZ77 prefix coding of a 1-based value: [prefix symbol, extra bits count, extra bits]. */
function prefixOf(v) {
  const d = v - 1;
  if (d < 4) return [d, 0, 0];
  const hb = 31 - Math.clz32(d), second = (d >> (hb - 1)) & 1, nb = hb - 1;
  return [2 * hb + second, nb, d & ((1 << nb) - 1)];
}

/** Lossless WebP (VP8L) of straight-alpha RGBA pixels. */
export function encodeWebP(rgba, w, h) {
  const n = w * h, P = new Uint32Array(n);
  let alphaUsed = false;
  for (let i = 0; i < n; i++) { P[i] = ((rgba[i * 4 + 3] << 24) | (rgba[i * 4] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4 + 2]) >>> 0; if (rgba[i * 4 + 3] !== 255) alphaUsed = true; }
  // LZ77 with two sources: the row above (distance w, plane code 1) and the previous pixel (distance 1, plane code 2)
  const sym = []; // [kind 0 literal argb | 1 copy len, distCode]
  for (let i = 0; i < n;) {
    let la = 0, ll = 0;
    if (i >= w) while (i + la < n && la < 4096 && P[i + la] === P[i + la - w]) la++;
    if (i >= 1) while (i + ll < n && ll < 4096 && P[i + ll] === P[i + ll - 1]) ll++;
    if (Math.max(la, ll) >= 3) { const up = la >= ll; sym.push([1, up ? la : ll, up ? 1 : 2]); i += up ? la : ll; }
    else sym.push([0, P[i++]]);
  }
  const fG = new Float64Array(256 + 24), fR = new Float64Array(256), fB = new Float64Array(256), fA = new Float64Array(256), fD = new Float64Array(40);
  for (const s of sym) {
    if (s[0] === 0) { const v = s[1]; fG[(v >>> 8) & 255]++; fR[(v >>> 16) & 255]++; fB[v & 255]++; fA[v >>> 24]++; }
    else { fG[256 + prefixOf(s[1])[0]]++; fD[prefixOf(s[2])[0]]++; }
  }
  const bw = new Bits();
  bw.put(0x2f, 8); bw.put(w - 1, 14); bw.put(h - 1, 14); bw.put(alphaUsed ? 1 : 0, 1); bw.put(0, 3);
  bw.put(0, 1); // no transforms
  bw.put(0, 1); // no colour cache
  bw.put(0, 1); // no meta prefix codes
  const codes = [];
  for (const f of [fG, fR, fB, fA, fD]) {
    const used = []; for (let i = 0; i < f.length; i++) if (f[i] > 0) used.push(i);
    if (used.length <= 1) {
      // simple code: one symbol, read with zero bits
      const s = used.length ? used[0] : 0;
      bw.put(1, 1); bw.put(0, 1);
      if (s < 2) { bw.put(0, 1); bw.put(s, 1); } else { bw.put(1, 1); bw.put(s, 8); }
      codes.push({ len: null, code: null });
      continue;
    }
    const len = codeLengths(f, 15), rl = rleLengths(Array.from(len)), cf = new Float64Array(19);
    for (const r of rl) cf[r[0]]++;
    const clUsed = cf.filter(x => x > 0).length, cl = codeLengths(cf, 7), cc = codesOf(cl);
    let nc = 19; while (nc > 4 && !cl[VP8L_CL_ORDER[nc - 1]]) nc--;
    bw.put(0, 1); bw.put(nc - 4, 4);
    for (let i = 0; i < nc; i++) bw.put(cl[VP8L_CL_ORDER[i]], 3);
    bw.put(0, 1); // max_symbol = alphabet size
    for (const r of rl) { if (clUsed > 1) bw.put(cc[r[0]], cl[r[0]]); if (r.length > 1) bw.put(r[1], r[2]); }
    codes.push({ len, code: codesOf(len) });
  }
  const put = (k, s) => { const c = codes[k]; if (c.len) bw.put(c.code[s], c.len[s]); };
  for (const s of sym) {
    if (s[0] === 0) { const v = s[1]; put(0, (v >>> 8) & 255); put(1, (v >>> 16) & 255); put(2, v & 255); put(3, v >>> 24); }
    else {
      const [lp, lnb, lx] = prefixOf(s[1]), [dp, dnb, dx] = prefixOf(s[2]);
      put(0, 256 + lp); if (lnb) bw.put(lx, lnb);
      put(4, dp); if (dnb) bw.put(dx, dnb);
    }
  }
  const data = bw.bytes(), pad = data.length & 1, size = 4 + 8 + data.length + pad;
  const le = v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  return Uint8Array.from([0x52, 0x49, 0x46, 0x46, ...le(size), 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c, ...le(data.length), ...data, ...(pad ? [0] : [])]);
}

/* ---------------------------------------------------------------- ZIP */

/** A ZIP of [{ name, data: Uint8Array, deflate?: boolean }], in the given order, with fixed timestamps. */
export function zip(entries) {
  const parts = [], central = [];
  let off = 0;
  const le16 = v => [v & 255, (v >>> 8) & 255], le32 = v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  const TIME = 0, DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01 00:00:00
  for (const e of entries) {
    const name = [...e.name].map(c => c.charCodeAt(0)), crc = crc32(e.data);
    const body = e.deflate ? deflateRaw(e.data) : e.data, method = e.deflate ? 8 : 0;
    const head = [...le32(0x04034b50), ...le16(20), ...le16(0), ...le16(method), ...le16(TIME), ...le16(DATE), ...le32(crc), ...le32(body.length), ...le32(e.data.length), ...le16(name.length), ...le16(0), ...name];
    parts.push(Uint8Array.from(head), body);
    central.push([...le32(0x02014b50), ...le16(20), ...le16(20), ...le16(0), ...le16(method), ...le16(TIME), ...le16(DATE), ...le32(crc), ...le32(body.length), ...le32(e.data.length), ...le16(name.length), ...le16(0), ...le16(0), ...le16(0), ...le16(0), ...le32(0), ...le32(off), ...name]);
    off += head.length + body.length;
  }
  const cd = Uint8Array.from(central.flat());
  parts.push(cd, Uint8Array.from([...le32(0x06054b50), ...le16(0), ...le16(0), ...le16(entries.length), ...le16(entries.length), ...le32(cd.length), ...le32(off), ...le16(0)]));
  const total = parts.reduce((s, p) => s + p.length, 0), out = new Uint8Array(total);
  let k = 0; for (const p of parts) { out.set(p, k); k += p.length; }
  return out;
}
