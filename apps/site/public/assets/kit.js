// The browser export kit: any name → PNG/JPG/SVG files in three crops, drawn by the vendored renderer on a
// <canvas>, with no server. Files are named by AVATAR-URLS.md: <slug>-<variant>[-<mode>]-<size>.<ext>.
//   tile  the 19% rounded square, transparent corners
//   pad   the whole tile at 74%, centred, on the buddy's own ground colour (a circle crop is one solid disc)
//   bleed the tile with its corner clip off: the art fills the square edge to edge
//   mono  v1.4: the Teams outline icon, mono-32.png only: white on transparent, the tile's outline and its two eyes
// Static files are frame 0: idle, eyes open, gaze centred (the renderer's still). Animated files are 1.8.
import { genome, css } from '../vendor/genome.js';
import { draw, frame, render as svg } from '../vendor/render.js';
import { nameHash, normalize, display } from '../vendor/names.js';

export const PAD = 0.74;
export const VARIANTS = ['tile', 'pad', 'bleed'];
export const SIZES = { tile: [512, 256, 128, 96, 48], pad: [1024, 800, 640, 512, 400, 256, 128, 64], bleed: [1024, 512, 224, 192] };
const TYPE = { png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml' };
const FILE_RE = /^(tile|pad|bleed|mono)-(\d+)\.(png|jpg)$/;

export const slugOf = name => normalize(name).replace(/ /g, '-');
export const ground = g => css(g.derived.palette.ground);

/** 'pad-800.jpg' → { variant, size, ext, type }. tile.svg is its own case. */
export function parseFile(f) {
  if (f === 'tile.svg') return { variant: 'tile', size: null, ext: 'svg', type: TYPE.svg };
  const m = FILE_RE.exec(f);
  if (!m) throw new Error(`kit: not a file name from the scheme: ${f}`);
  return { variant: m[1], size: +m[2], ext: m[3], type: TYPE[m[3]] };
}

/** Draws one crop into a fresh canvas of px × px device pixels. */
export function paint(g, variant, px) {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const ctx = c.getContext('2d');
  if (variant === 'pad') {
    ctx.fillStyle = ground(g); ctx.fillRect(0, 0, px, px);
    const s = px * PAD, o = (px - s) / 2;
    ctx.translate(o, o);
    draw(ctx, g, { size: s });
  } else if (variant === 'bleed') {
    // the renderer clips its tile to the 19% corner; with the clip off, the ground and blocks run to the edge.
    // v1.3.2: the ground goes down first, so a corner the clip used to hide is never left transparent
    ctx.fillStyle = ground(g); ctx.fillRect(0, 0, px, px);
    ctx.clip = () => {};
    draw(ctx, g, { size: px });
    delete ctx.clip;
  } else if (variant === 'mono') mono(ctx, g, px);
  else draw(ctx, g, { size: px });
  return c;
}

// The eyes of the idle still, in tile units (0..100): the renderer's own display list at full size, walked through
// every transform, so they sit exactly where draw() puts them. [{ cx, cy, w, h }]
const mul = (A, B) => [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3], A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]];
export function stillEyes(g) {
  const out = [];
  const walk = (items, M) => { for (const x of items) {
    if (x.op === 0) continue;
    if (x.k === 'g') walk(x.items, mul(M, x.m));
    else if (x.k === 'eye') { const m = mul(M, x.m), k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
      out.push({ cx: m[0] * x.cx + m[2] * x.cy + m[4], cy: m[1] * x.cx + m[3] * x.cy + m[5], w: x.w * k, h: x.h * k }); }
  } };
  walk(frame(g, { size: 512 }).items, [1, 0, 0, 1, 0, 0]);
  return out;
}

// v1.4.1: the outline icon Teams requires, white on transparent. A 2px white stroke of the 19% rounded
// square inset 2px, and the buddy's two eyes as solid white dots at their real place and size, every edge on a whole
// pixel so they stay crisp. No blocks: they can't read at 32px in one colour.
function mono(ctx, g, px) {
  const k = px / 32, o = 2 * k, side = px - 2 * o, sw = 2 * k;
  ctx.strokeStyle = ctx.fillStyle = '#fff'; ctx.lineWidth = sw;
  ctx.beginPath(); ctx.roundRect(o + sw / 2, o + sw / 2, side - sw, side - sw, 0.19 * side - sw / 2); ctx.stroke();
  // v1.5: each eye at least 3 px a side (small-eyed buddies faded to specks at Teams' 20 px), grown around its own
  // centre and snapped to whole pixels. Close-set eyes keep at least a 1 px gap: each moves out from the pair's centre.
  const r = stillEyes(g).map(e => {
    const w = Math.max(3 * k, Math.round(e.w / 100 * side / k) * k), h = Math.max(3 * k, Math.round(e.h / 100 * side / k) * k);
    return { x: Math.round((o + e.cx / 100 * side - w / 2) / k) * k, y: Math.round((o + e.cy / 100 * side - h / 2) / k) * k, w, h };
  });
  if (r.length === 2) {
    const across = Math.abs(r[0].y - r[1].y) < Math.abs(r[0].x - r[1].x), [p, q] = across ? ['x', 'w'] : ['y', 'h'];
    const [a, b] = r[0][p] <= r[1][p] ? r : [r[1], r[0]], need = k - (b[p] - (a[p] + a[q]));
    if (need > 0) { const n = Math.ceil(need / k / 2) * k; a[p] -= n; b[p] += n; }
  }
  const lo = o + sw + k, hi = px - o - sw - k;   // and at least 1 px inside the outline's stroke
  for (const [p, q] of [['x', 'w'], ['y', 'h']]) {   // moved together, so their gap stays
    const a = Math.min(...r.map(e => e[p])), b = Math.max(...r.map(e => e[p] + e[q]));
    const d = a < lo ? lo - a : b > hi ? hi - b : 0;
    for (const e of r) e[p] += d;
  }
  for (const { x, y, w, h } of r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, Math.min(w, h) / 2 >= 2 * k ? Math.min(w, h) / 2 : 0); ctx.fill(); }
}

/** The idle tile as a standalone SVG: presentation attributes only (no style, no script, no external refs). */
export function tileSVG(g) {
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + svg(g, { size: 512 }).replace(/\sstyle="[^"]*"/g, '') + '\n';
}

/** One file as a Blob, synchronously: the download then happens inside the click's own user gesture, so the
 *  browser never treats a run of downloads as "this site is downloading multiple files". */
export function blobFor(g, file) {
  const f = parseFile(file);
  if (f.ext === 'svg') return new Blob([tileSVG(g)], { type: f.type });
  const url = paint(g, f.variant, f.size).toDataURL(f.type, f.ext === 'jpg' ? 0.92 : undefined);
  if (!url.startsWith(`data:${f.type};base64,`)) throw new Error('kit: encode failed');
  const bin = atob(url.slice(url.indexOf(',') + 1)), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: f.type });
}

/** A buddy from a name: { name, slug, hash, g }. */
export function buddy(name) {
  const n = display(name || '');
  if (!normalize(n)) return null;
  const hash = nameHash(n);
  return { name: n, slug: slugOf(n), hash, g: genome(hash) };
}

/** Download one file for a buddy. Returns the file name. Synchronous on purpose (see blobFor). */
export function download(b, file) {
  const blob = blobFor(b.g, file), url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: `${b.slug}-${file}` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return a.download;
}

/** A preview canvas sized for CSS px at the screen's density, in a crop. */
export function preview(g, variant, cssPx) {
  const px = Math.round(cssPx * Math.min(3, Math.max(1, devicePixelRatio || 1)));
  const c = paint(g, variant, px);
  c.className = `bb-pv bb-pv--${variant}`;
  c.setAttribute('aria-hidden', 'true');
  return c;
}

export const human = f => { const p = parseFile(f); return p.ext === 'svg' ? 'SVG, any size' : `${p.size} × ${p.size} ${p.ext.toUpperCase()}${p.variant === 'mono' ? ', white on transparent' : ''}`; };
