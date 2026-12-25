// Seam check (renderer 1.8.1): finds conflation hairlines in exported stills, two ways.
//   specks: an interior pixel whose four neighbours (up, down, left, right) are all the same opaque colour C while the
//           pixel itself is not C within +-1 per channel (alpha included). This is the brief's rule; it catches an
//           isolated bad pixel, but NOT a hairline: along a seam line the neighbours up and down are seam pixels too.
//   lines:  >= LINE_MIN (4) consecutive pixels of one colour P along a column, row or diagonal, flanked across the
//           line by one opaque colour C, P not C within +-1. That is the hairline as it shows. (A disc's tangent
//           sliver, a real gap that thins to a point and widens again, is told apart by its valley; see seamLines.)
// Two shapes that abut along a shared edge each anti-alias that edge; composited
// one after the other, their coverages leave a fraction of whatever was underneath showing through (bb-raster 1.0.0,
// and every coverage-compositing canvas). 1.8.1's bb-raster 1.1.0 resolves the painter's order per sub-scanline
// with exact spans, so a shared edge is never anti-aliased twice.
//
//   node build/seam-check.mjs <dir> [<dir>…]     every *.png under each dir; exit 1 if any seam pixel
//
// As a module: decodePNG(buf), seamPixels(rgba, w, h) (specks), seamLines(rgba, w, h) (lines), seams(), scanTree(dir).
import { inflateSync } from 'node:zlib';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/** A minimal PNG decoder (8-bit; palette, RGB, RGBA; filters 0-4) on node:zlib's inflate. */
export function decodePNG(buf) {
  let o = 8, w, h, type, pal = [], trns = [], idat = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o), t = buf.toString('ascii', o + 4, o + 8), d = buf.subarray(o + 8, o + 8 + len);
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); type = d[9]; if (d[8] !== 8) throw new Error('bit depth'); }
    else if (t === 'PLTE') for (let i = 0; i < d.length; i += 3) pal.push([d[i], d[i + 1], d[i + 2]]);
    else if (t === 'tRNS') trns = [...d];
    else if (t === 'IDAT') idat.push(d);
    o += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), bpp = type === 3 ? 1 : type === 2 ? 3 : 4, stride = w * bpp, out = new Uint8Array(w * h * 4);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const x = raw[y * (stride + 1) + 1 + i], a = i >= bpp ? line[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      line[i] = (x + (f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
    }
    for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4;
      if (type === 3) { const ix = line[x]; out[k] = pal[ix][0]; out[k + 1] = pal[ix][1]; out[k + 2] = pal[ix][2]; out[k + 3] = ix < trns.length ? trns[ix] : 255; }
      else if (type === 2) { out[k] = line[x * 3]; out[k + 1] = line[x * 3 + 1]; out[k + 2] = line[x * 3 + 2]; out[k + 3] = 255; }
      else out.set(line.subarray(x * 4, x * 4 + 4), k);
    }
    prev = line;
  }
  return { w, h, type, px: out };
}

const near = (px, i, c) => Math.abs(px[i] - px[c]) <= 1 && Math.abs(px[i + 1] - px[c + 1]) <= 1 && Math.abs(px[i + 2] - px[c + 2]) <= 1 && px[i + 3] >= 254;
const sameAt = (px, i, j) => px[i] === px[j] && px[i + 1] === px[j + 1] && px[i + 2] === px[j + 2] && px[i + 3] === px[j + 3];

/**
 * Seam specks (the brief's rule): every interior pixel whose 4 neighbours are all the same opaque colour C must be C
 * within +-1 per channel. [{ x, y, px: [r,g,b,a], c: [r,g,b,a] }].
 */
export function seamPixels(px, w, h) {
  const out = [], same = (i, j) => sameAt(px, i, j);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = (y * w + x) * 4, u = i - w * 4, d = i + w * 4, l = i - 4, r = i + 4;
    if (px[u + 3] !== 255 || !same(u, d) || !same(u, l) || !same(u, r)) continue;
    if (near(px, i, u)) continue;
    out.push({ x, y, px: Array.from(px.subarray(i, i + 4)), c: Array.from(px.subarray(u, u + 4)) });
  }
  return out;
}

/** Shortest run a seam line must have (pixels). */
export const LINE_MIN = 4;
/**
 * Seam lines: a speck only catches an isolated pixel, but a conflation seam along a shared edge is a LINE of seam
 * pixels, each of whose neighbours along the line is a seam pixel too. So: >= LINE_MIN consecutive pixels (down a
 * column, along a row, or along either diagonal) of one identical colour P, each flanked across the line by two
 * neighbours of one identical opaque colour C (left and right for a column; up and down for a row; either pair for a
 * diagonal), with P not C within +-1. [{ dir, x, y, n, px, c }] (x, y = the first pixel).
 *
 * One shape is not a seam: a disc tangent to a straight edge (or to another disc) leaves a real sliver of what is
 * underneath, a wedge that thins to nothing at the tangent point. Along the line its pixels are a gradient: the run
 * of identical pixels (the wedge quantised flat, longer at larger sizes and lower contrast) carries on, still between
 * the same flanking colour C, as two pixels whose deviation never drops and ends up larger (quantised plateaus allowed),
 * on one side (a wedge from a corner) or both (a valley). A run so continued at either end is that sliver, skipped. A seam is flat along a
 * straight shared edge and ends where the edge does (Sheer Churro bleed-512, 1.8.0: 168 px at x 341, then a corner).
 */
export function seamLines(px, w, h, min = LINE_MIN) {
  const out = [], N = w * h;
  const U = new Uint32Array(N); // packed colours, for equality only
  for (let k = 0, i = 0; k < N; k++, i += 4) U[k] = ((px[i] << 24) | (px[i + 1] << 16) | (px[i + 2] << 8) | px[i + 3]) >>> 0;
  // fv / fh: the flanking pixel across a vertical / horizontal line, or -1
  const fv = new Int32Array(N).fill(-1), fh = new Int32Array(N).fill(-1);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const k = y * w + x;
    if (U[k - 1] === U[k + 1] && px[(k - 1) * 4 + 3] === 255 && !near(px, k * 4, (k - 1) * 4)) fv[k] = k - 1;
    if (U[k - w] === U[k + w] && px[(k - w) * 4 + 3] === 255 && !near(px, k * 4, (k - w) * 4)) fh[k] = k - w;
  }
  const dev = (k, c) => Math.max(Math.abs(px[k * 4] - px[c * 4]), Math.abs(px[k * 4 + 1] - px[c * 4 + 1]), Math.abs(px[k * 4 + 2] - px[c * 4 + 2]), Math.abs(px[k * 4 + 3] - px[c * 4 + 3]));
  const dirs = [['v', 0, 1], ['h', 1, 0], ['d', 1, 1], ['a', 1, -1]];
  for (const [dir, dx, dy] of dirs) {
    const F = dir === 'v' ? k => fv[k] : dir === 'h' ? k => fh[k] : k => (fv[k] >= 0 ? fv[k] : fh[k]);
    const starts = [];
    if (dir === 'v') for (let x = 1; x < w - 1; x++) starts.push([x, 1]);
    else if (dir === 'h') for (let y = 1; y < h - 1; y++) starts.push([1, y]);
    else { for (let y = 1; y < h - 1; y++) starts.push([1, y]); for (let x = 2; x < w - 1; x++) starts.push([x, dy > 0 ? 1 : h - 2]); }
    for (const [sx, sy] of starts) {
      let run = 0, P = -1, C = -1, rx = 0, ry = 0;
      const end = () => { if (run >= min && !valley(rx, ry, run)) out.push({ dir, x: rx, y: ry, n: run, px: Array.from(px.subarray(P * 4, P * 4 + 4)), c: Array.from(px.subarray(C * 4, C * 4 + 4)) }); };
      // the tangent sliver: past an end, two pixels still between C whose deviation never drops and ends up larger
      const flanked = (x, y) => { const k = y * w + x, c = U[C]; return (dir !== 'h' && U[k - 1] === c && U[k + 1] === c) || (dir !== 'v' && U[k - w] === c && U[k + w] === c); };
      const grows = (x, y, sx, sy) => { const d0 = dev(P, C); let d = d0; for (let j = 1; j <= 2; j++) { const xx = x + sx * j, yy = y + sy * j; if (xx < 1 || yy < 1 || xx >= w - 1 || yy >= h - 1 || !flanked(xx, yy)) return false; const e = dev(yy * w + xx, C); if (e < d) return false; d = e; } return d > d0; };
      const valley = (x, y, n) => grows(x, y, -dx, -dy) || grows(x + dx * (n - 1), y + dy * (n - 1), dx, dy);
      for (let x = sx, y = sy; x >= 1 && y >= 1 && x < w - 1 && y < h - 1; x += dx, y += dy) {
        const k = y * w + x, f = F(k);
        if (f >= 0 && run && U[k] === U[P] && U[f] === U[C]) { run++; continue; }
        end();
        if (f >= 0) { run = 1; P = k; C = f; rx = x; ry = y; } else run = 0;
      }
      end();
    }
  }
  return out;
}

const walk = d => readdirSync(d).sort().flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
/** Both checks on one image: { specks, lines }. */
export const seams = (px, w, h) => ({ specks: seamPixels(px, w, h), lines: seamLines(px, w, h) });
/** Scans every PNG under dir: { files, pixels, specks, lines, bad: [{ rel, specks, lines, first }] }. */
export function scanTree(dir) {
  const res = { files: 0, pixels: 0, specks: 0, lines: 0, bad: [] };
  for (const p of walk(dir).filter(p => p.endsWith('.png'))) {
    const { w, h, px } = decodePNG(readFileSync(p)), s = seams(px, w, h);
    res.files++; res.pixels += w * h;
    if (s.specks.length || s.lines.length) {
      res.specks += s.specks.length; res.lines += s.lines.length;
      res.bad.push({ rel: relative(dir, p), specks: s.specks.length, lines: s.lines.length, first: s.lines[0] || s.specks[0] });
    }
  }
  return res;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let bad = 0;
  for (const dir of process.argv.slice(2)) {
    const r = scanTree(dir);
    console.log(`${dir}: ${r.files} PNGs, ${(r.pixels / 1e6).toFixed(1)} Mpx: ${r.specks} seam specks, ${r.lines} seam lines, in ${r.bad.length} files`);
    for (const b of r.bad.slice(0, 8)) console.log(`  ${b.rel}: ${b.specks} specks, ${b.lines} lines (first at ${b.first.x},${b.first.y}${b.first.n ? `, ${b.first.dir} x${b.first.n}` : ''}: ${b.first.px} inside ${b.first.c})`);
    if (r.bad.length) bad++;
  }
  process.exit(bad ? 1 : 0);
}
