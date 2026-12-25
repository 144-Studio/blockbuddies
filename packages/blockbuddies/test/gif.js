// bb-gif: a deterministic, pure-JS animated GIF encoder for the 1.9 loops. Zero dependencies, plain ES module.
//
//   encodeGIF(frames, w, h)   frames = [{ rgba, cs }] (opaque RGBA, delay in centiseconds) -> GIF89a bytes
//
// One global palette from every frame (so nothing flickers), 256 entries with no dither: 255 colours chosen by the
// designer's card quantiser (site/cards/quantize.mjs, copied here: the heaviest colours keep their exact values,
// weighted median cut + 4 rounds of k-means for the antialiased rest), plus one transparent index. Frame 0 is the
// whole canvas; each later frame is the bounding box of the pixels that changed, with unchanged pixels transparent
// (disposal 1, keep). Identical frames are merged into one longer delay. Loops forever (NETSCAPE2.0).
// Integer maths and fixed tie-breaks everywhere, so the same frames always give the same bytes.

export const GIF_VERSION = 'bb-gif 1.0.0';
export const GIF_SETTINGS = 'GIF89a, one global 256-entry palette for all frames (255 colours: card quantiser, exact heavy colours, weighted median cut + 4 k-means rounds, nearest (2,4,3) no dither; index 255 transparent), frame 0 full, later frames = changed bounding box with unchanged pixels transparent, disposal 1, identical frames merged, NETSCAPE2.0 loop 0, LZW min code size 8';

const key = c => (c[0] << 16) | (c[1] << 8) | c[2];
const weight = b => b.reduce((s, c) => s + c[3], 0);
const mean = b => { const w = weight(b); return [0, 1, 2].map(k => Math.round(b.reduce((s, c) => s + c[k] * c[3], 0) / w)); };
function spread(b) {
  let best = { range: -1, ch: 0 };
  for (let ch = 0; ch < 3; ch++) { let lo = 255, hi = 0; for (const c of b) { if (c[ch] < lo) lo = c[ch]; if (c[ch] > hi) hi = c[ch]; } if (hi - lo > best.range) best = { range: hi - lo, ch }; }
  return best;
}
function nearest(pal, c) {
  let bi = 0, bd = Infinity;
  for (let j = 0; j < pal.length; j++) { const p = pal[j], dr = p[0] - c[0], dg = p[1] - c[1], db = p[2] - c[2], d = 2 * dr * dr + 4 * dg * dg + 3 * db * db; if (d < bd) { bd = d; bi = j; } }
  return bi;
}

/** The palette (<= n RGB colours) for a histogram Map(key -> count). The card quantiser's rule, unchanged. */
export function paletteOf(hist, total, n = 255) {
  const cols = [...hist.entries()].sort((a, b) => a[0] - b[0]).map(([k, c]) => [k >> 16 & 255, k >> 8 & 255, k & 255, c]);
  if (cols.length <= n) return cols.map(c => c.slice(0, 3));
  const fixed = cols.filter(c => c[3] >= total * 0.0005).sort((a, b) => b[3] - a[3] || key(a) - key(b)).slice(0, Math.floor(n * 0.75));
  const fixedKeys = new Set(fixed.map(key)), rest = cols.filter(c => !fixedKeys.has(key(c)));
  const boxes = [rest];
  while (boxes.length < n - fixed.length) {
    let bi = -1, best = -1;
    boxes.forEach((b, i) => { if (b.length < 2) return; const s = spread(b); const score = s.range * Math.sqrt(weight(b)); if (score > best) { best = score; bi = i; } });
    if (bi < 0) break;
    const b = boxes[bi], ch = spread(b).ch, sorted = b.slice().sort((x, y) => x[ch] - y[ch] || key(x) - key(y));
    const half = weight(sorted) / 2; let acc = 0, cut = 1;
    for (let i = 0; i < sorted.length - 1; i++) { acc += sorted[i][3]; if (acc >= half) { cut = i + 1; break; } }
    boxes.splice(bi, 1, sorted.slice(0, cut), sorted.slice(cut));
  }
  const pal = [...fixed.map(c => c.slice(0, 3)), ...boxes.filter(b => b.length).map(mean)];
  const nf = fixed.length;
  for (let round = 0; round < 4; round++) {
    const sum = pal.map(() => [0, 0, 0, 0]);
    for (const c of rest) { const j = nearest(pal, c); if (j < nf) continue; const s = sum[j]; s[0] += c[0] * c[3]; s[1] += c[1] * c[3]; s[2] += c[2] * c[3]; s[3] += c[3]; }
    for (let j = nf; j < pal.length; j++) if (sum[j][3]) pal[j] = [0, 1, 2].map(k => Math.round(sum[j][k] / sum[j][3]));
  }
  return pal;
}

/** GIF LZW of an index stream (min code size 8), as sub-blocks. */
function lzw(idx) {
  const MIN = 8, CLEAR = 256, EOI = 257, out = [];
  let size = MIN + 1, next = 258, dict = new Map(), acc = 0, nb = 0;
  const put = code => { acc |= code << nb; nb += size; while (nb >= 8) { out.push(acc & 255); acc >>>= 8; nb -= 8; } };
  put(CLEAR);
  let cur = idx[0];
  for (let i = 1; i < idx.length; i++) {
    const k = idx[i], kk = cur * 256 + k, hit = dict.get(kk);
    if (hit !== undefined) { cur = hit; continue; }
    put(cur);
    if (next < 4096) { dict.set(kk, next++); if (next > (1 << size) && size < 12) size++; }
    else { put(CLEAR); dict = new Map(); next = 258; size = MIN + 1; }
    cur = k;
  }
  put(cur); put(EOI);
  if (nb > 0) out.push(acc & 255);
  const blocks = [MIN];
  for (let i = 0; i < out.length; i += 255) { const n = Math.min(255, out.length - i); blocks.push(n); for (let j = 0; j < n; j++) blocks.push(out[i + j]); }
  blocks.push(0);
  return blocks;
}

const same = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };

/** Animated GIF of opaque frames [{ rgba, cs }]. */
export function encodeGIF(frames, w, h) {
  // merge identical neighbours (their delays add up)
  const F = [];
  for (const f of frames) { if (F.length && same(F[F.length - 1].rgba, f.rgba)) F[F.length - 1].cs += f.cs; else F.push({ rgba: f.rgba, cs: f.cs }); }
  const hist = new Map(), n = w * h;
  for (const f of F) for (let i = 0; i < n * 4; i += 4) { const k = (f.rgba[i] << 16) | (f.rgba[i + 1] << 8) | f.rgba[i + 2]; hist.set(k, (hist.get(k) || 0) + 1); }
  const pal = paletteOf(hist, n * F.length, 255), TR = 255, cache = new Map();
  const ix = (px, i) => { const k = (px[i] << 16) | (px[i + 1] << 8) | px[i + 2]; let p = cache.get(k); if (p === undefined) { p = nearest(pal, [px[i], px[i + 1], px[i + 2]]); cache.set(k, p); } return p; };
  const le16 = v => [v & 255, (v >> 8) & 255];
  const out = [...'GIF89a'].map(c => c.charCodeAt(0));
  out.push(...le16(w), ...le16(h), 0xf7, 0, 0); // global table, 8 bits, 256 entries
  for (let j = 0; j < 256; j++) { const c = pal[j] || [0, 0, 0]; out.push(c[0], c[1], c[2]); }
  out.push(0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map(c => c.charCodeAt(0)), 3, 1, 0, 0, 0);
  let prev = null;
  for (const f of F) {
    let x0 = 0, y0 = 0, x1 = w - 1, y1 = h - 1;
    const cur = new Uint8Array(n);
    for (let i = 0; i < n; i++) cur[i] = ix(f.rgba, i * 4);
    if (prev) { // bounding box of changed (quantised) pixels
      x0 = w; y0 = h; x1 = -1; y1 = -1;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (cur[y * w + x] !== prev[y * w + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x1 < 0) { x0 = y0 = x1 = y1 = 0; } // no visible change after quantising: one transparent pixel holds the delay
    }
    const fw = x1 - x0 + 1, fh = y1 - y0 + 1, idx = new Uint8Array(fw * fh);
    for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) { const k = (y0 + y) * w + x0 + x; idx[y * fw + x] = prev && cur[k] === prev[k] ? TR : cur[k]; }
    out.push(0x21, 0xf9, 4, (1 << 2) | (prev ? 1 : 0), ...le16(f.cs), TR, 0);
    out.push(0x2c, ...le16(x0), ...le16(y0), ...le16(fw), ...le16(fh), 0);
    for (const v of lzw(idx)) out.push(v);
    prev = cur;
  }
  out.push(0x3b);
  return Uint8Array.from(out);
}

/** A minimal GIF decoder (what encodeGIF writes: global palette, disposal 0/1, transparency): [{ rgba, cs }]. For tests. */
export function decodeGIF(buf) {
  const w = buf[6] | (buf[7] << 8), h = buf[8] | (buf[9] << 8), flags = buf[10];
  let o = 13, gct = [];
  if (flags & 0x80) { const n = 2 << (flags & 7); for (let j = 0; j < n; j++) gct.push([buf[o + j * 3], buf[o + j * 3 + 1], buf[o + j * 3 + 2]]); o += n * 3; }
  const canvas = new Uint8Array(w * h * 4), frames = [];
  let tr = -1, cs = 0;
  while (o < buf.length) {
    const b = buf[o++];
    if (b === 0x3b) break;
    if (b === 0x21) {
      const label = buf[o++];
      if (label === 0xf9) { const pf = buf[o + 1]; cs = buf[o + 2] | (buf[o + 3] << 8); tr = pf & 1 ? buf[o + 4] : -1; }
      while (buf[o]) o += buf[o] + 1;
      o++;
    } else if (b === 0x2c) {
      const x0 = buf[o] | (buf[o + 1] << 8), y0 = buf[o + 2] | (buf[o + 3] << 8), fw = buf[o + 4] | (buf[o + 5] << 8), fh = buf[o + 6] | (buf[o + 7] << 8); o += 9;
      const min = buf[o++], data = [];
      while (buf[o]) { for (let j = 1; j <= buf[o]; j++) data.push(buf[o + j]); o += buf[o] + 1; }
      o++;
      // LZW decode
      const CLEAR = 1 << min, EOI = CLEAR + 1, idx = [];
      let size = min + 1, dict = [], acc = 0, nb = 0, p = 0, prevC = -1;
      const reset = () => { dict = []; for (let j = 0; j < CLEAR; j++) dict[j] = [j]; dict[CLEAR] = []; dict[EOI] = []; size = min + 1; prevC = -1; };
      reset();
      for (;;) {
        while (nb < size && p < data.length) { acc |= data[p++] << nb; nb += 8; }
        if (nb < size) break;
        const c = acc & ((1 << size) - 1); acc >>>= size; nb -= size;
        if (c === CLEAR) { reset(); continue; }
        if (c === EOI) break;
        let e;
        if (c < dict.length) { e = dict[c]; if (prevC >= 0) dict.push([...dict[prevC], e[0]]); }
        else { e = [...dict[prevC], dict[prevC][0]]; dict.push(e); }
        idx.push(...e);
        if (dict.length === (1 << size) && size < 12) size++;
        prevC = c;
      }
      for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
        const v = idx[y * fw + x]; if (v === tr) continue;
        const k = ((y0 + y) * w + x0 + x) * 4; canvas[k] = gct[v][0]; canvas[k + 1] = gct[v][1]; canvas[k + 2] = gct[v][2]; canvas[k + 3] = 255;
      }
      frames.push({ rgba: canvas.slice(), cs });
    } else throw new Error(`gif: bad block 0x${b.toString(16)}`);
  }
  return { w, h, frames };
}
