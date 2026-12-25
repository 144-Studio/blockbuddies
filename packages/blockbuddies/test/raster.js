// bb-raster: a deterministic, pure-JS rasteriser for the renderer's draw(). Zero dependencies, plain ES module.
//
//   const c = new Raster(px, px);  draw(c, g, { size: px, crop: 'pad', ...stillOptions('working') });  c.rgba()
//
// It is the small slice of CanvasRenderingContext2D that render.js draw() uses (save/restore, transform, scale,
// globalAlpha, paths with M L Q C A Z via moveTo/lineTo/quadraticCurveTo/bezierCurveTo/arc/closePath, fill, stroke
// with round caps and joins, clip), so the export draws through exactly the code the browser kit draws through.
// Everything is plain float maths in a fixed order (no platform text, no GPU, no system library), so the same
// inputs give the same pixels on any machine and in a serverless function.
//
// Antialiasing (1.1.0): every fill, stroke and clip is recorded as a region (nonzero winding, as canvas fill()); a
// stroke is the nonzero union of one quad per segment and one disc per vertex (round joins and caps). rgba() then
// resolves the picture row by row: 16 sub-scanlines per pixel row, and on each one the painter's algorithm runs on
// exact spans (a later shape replaces or composites over the earlier ones on exactly its own [x0, x1), clipped by the
// exact spans of its clips). Each run then adds its exact horizontal coverage to the pixels it crosses. So an edge
// that two shapes share (a block laid on a block, a tile edge on its ground) is resolved once, not anti-aliased by
// each shape in turn: no conflation hairline where same-colour shapes abut over a different colour (1.0.0 composited
// per-shape coverage masks, and 50% + 50% let ~25% of the colour underneath through; renderer 1.8.1).
// Compositing: source-over in sRGB on premultiplied floats; colours parsed to 8-bit first (as browsers do).

export const RASTER_VERSION = 'bb-raster 1.1.0';
export const RASTER_SETTINGS = 'nonzero fill, 16 sub-scanlines, painter\'s order resolved on exact spans per sub-scanline (no conflation at shared edges), exact horizontal coverage, flatten tol 0.02px, sRGB source-over, colours 8-bit';

const SS = 16, TOL = 0.02;

/* ---------------------------------------------------------------- colours */

const hue2 = (p, q, t) => { if (t < 0) t += 1; if (t > 1) t -= 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
/** A CSS colour (hsl/hsla in either syntax, rgb/rgba, #rgb/#rrggbb) as [r, g, b] 0..255 integers and alpha 0..1. */
export function parseColor(c) {
  const s = String(c).trim().toLowerCase();
  let m;
  if ((m = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/))) {
    const h = m[1].length === 3 ? m[1].split('').map(x => x + x).join('') : m[1];
    return { rgb: [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)), a: 1 };
  }
  if ((m = s.match(/^(hsla?|rgba?)\(([^)]*)\)$/))) {
    const parts = m[2].replace(/\//g, ' ').split(/[\s,]+/).filter(Boolean);
    const num = v => parseFloat(v), a = parts[3] != null ? (parts[3].endsWith('%') ? num(parts[3]) / 100 : num(parts[3])) : 1;
    if (m[1].startsWith('hsl')) {
      const h = (((num(parts[0]) % 360) + 360) % 360) / 360, sat = Math.min(1, Math.max(0, num(parts[1]) / 100)), l = Math.min(1, Math.max(0, num(parts[2]) / 100));
      let r, g, b;
      if (sat === 0) r = g = b = l;
      else { const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat, p = 2 * l - q; r = hue2(p, q, h + 1 / 3); g = hue2(p, q, h); b = hue2(p, q, h - 1 / 3); }
      return { rgb: [r, g, b].map(v => Math.round(v * 255)), a: Math.min(1, Math.max(0, a)) };
    }
    return { rgb: parts.slice(0, 3).map(v => Math.round(v.endsWith('%') ? (num(v) / 100) * 255 : num(v))), a: Math.min(1, Math.max(0, a)) };
  }
  throw new Error(`raster: unsupported colour ${c}`);
}
export const hex = c => '#' + parseColor(c).rgb.map(v => v.toString(16).padStart(2, '0')).join('');

/* ---------------------------------------------------------------- geometry */

const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const scaleOf = m => Math.sqrt(Math.max(Math.abs(m[0] * m[3] - m[1] * m[2]), 1e-12)); // geometric mean scale
const mulM = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const area = pts => { let A = 0; for (let i = 0, n = pts.length; i < n; i++) { const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % n]; A += x0 * y1 - x1 * y0; } return A / 2; };
/** Segments needed so a circle of device radius r strays at most TOL. */
const arcSegs = (r, sweep) => Math.max(2, Math.ceil(Math.abs(sweep) / (2 * Math.acos(Math.max(-1, 1 - TOL / Math.max(r, TOL))))));
function disc(cx, cy, r, s) {
  const n = Math.max(8, arcSegs(r * s, 2 * Math.PI)), pts = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * 2 * Math.PI; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return pts;
}

/**
 * A filled region (polygons in device px, nonzero winding) as an edge table scanned top to bottom, or null if it
 * cannot touch the canvas: { edges, y0, y1 (pixel rows), next, active }.
 */
function regionOf(polys, W, H) {
  const edges = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const P of polys) {
    const n = P.length;
    if (n < 3) continue;
    for (let i = 0; i < n; i++) {
      const [ax, ay] = P[i], [bx, by] = P[(i + 1) % n];
      if (ax < minX) minX = ax; if (ax > maxX) maxX = ax; if (ay < minY) minY = ay; if (ay > maxY) maxY = ay;
      if (ay === by) continue;
      const up = ay < by, y0 = up ? ay : by, y1 = up ? by : ay, x0 = up ? ax : bx;
      edges.push({ y0, y1, x0, dx: (up ? bx - ax : ax - bx) / (y1 - y0), w: up ? 1 : -1 });
    }
  }
  if (!edges.length) return null;
  const Y0 = Math.max(0, Math.floor(minY)), Y1 = Math.min(H, Math.ceil(maxY) + 1);
  if (maxX <= 0 || minX >= W || Y0 >= Y1) return null;
  edges.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0 || a.dx - b.dx || a.w - b.w);
  return { edges, y0: Y0, y1: Y1, next: 0, active: [] };
}
/** Brings a region's active edges to pixel row py (rows only ever increase). */
function advance(R, py) {
  while (R.next < R.edges.length && R.edges[R.next].y0 < py + 1) R.active.push(R.edges[R.next++]);
  R.active = R.active.filter(e => e.y1 > py);
}
/** The region on the sub-scanline ys as sorted, disjoint spans [a0, b0, a1, b1, …], clamped to [0, W]. */
function spansAt(R, ys, W) {
  const xs = [], ws = [], out = [];
  for (const e of R.active) if (e.y0 <= ys && ys < e.y1) { xs.push(e.x0 + (ys - e.y0) * e.dx); ws.push(e.w); }
  if (xs.length < 2) return out;
  const ord = xs.map((_, i) => i).sort((a, b) => xs[a] - xs[b] || ws[a] - ws[b]);
  let wind = 0, start = 0;
  for (let k = 0; k < ord.length; k++) {
    const before = wind, x = xs[ord[k]];
    wind += ws[ord[k]];
    if (before === 0 && wind !== 0) start = x;
    else if (before !== 0 && wind === 0) {
      const a = Math.max(start, 0), b = Math.min(x, W);
      if (b <= a) continue;
      if (out.length && out[out.length - 1] === a) out[out.length - 1] = b; // a shared edge inside one fill: one span
      else out.push(a, b);
    }
  }
  return out;
}
/** Intersection of two span lists. */
function intersect(A, B) {
  const out = [];
  for (let i = 0, j = 0; i < A.length && j < B.length;) {
    const a = Math.max(A[i], B[j]), b = Math.min(A[i + 1], B[j + 1]);
    if (b > a) out.push(a, b);
    if (A[i + 1] < B[j + 1]) i += 2; else j += 2;
  }
  return out;
}
/**
 * Paints spans into a sub-scanline's layer (sorted, disjoint runs [a, b, r, g, b, A, …], premultiplied; gaps are
 * transparent): source-over of the premultiplied colour (r, g, b, A) on exactly [a, b). Returns the new layer.
 * This is the painter's algorithm with exact span arithmetic: where a later shape's edge lands on an earlier one's,
 * the later colour replaces the earlier on exactly the same x, so a shared edge is never anti-aliased twice.
 */
function paintLayer(L, S, r, g, b, A) {
  const out = [], t = 1 - A;
  const put = (x0, x1, cr, cg, cb, ca) => {
    if (x1 <= x0) return;
    const n = out.length;
    if (n && out[n - 5] === x0 && out[n - 4] === cr && out[n - 3] === cg && out[n - 2] === cb && out[n - 1] === ca) out[n - 5] = x1;
    else out.push(x0, x1, cr, cg, cb, ca);
  };
  let i = 0;
  for (let s = 0; s < S.length; s += 2) {
    const e = S[s + 1];
    let x = S[s];
    while (i < L.length && L[i + 1] <= x) { put(L[i], L[i + 1], L[i + 2], L[i + 3], L[i + 4], L[i + 5]); i += 6; }
    while (x < e) {
      if (i < L.length && L[i] < e) {
        const a = L[i], bb = L[i + 1];
        if (a > x) { put(x, a, r, g, b, A); x = a; }
        else if (a < x) put(a, x, L[i + 2], L[i + 3], L[i + 4], L[i + 5]);
        const end = Math.min(bb, e);
        if (A >= 1) put(x, end, r, g, b, A);
        else put(x, end, r + L[i + 2] * t, g + L[i + 3] * t, b + L[i + 4] * t, A + L[i + 5] * t);
        x = end;
        if (bb > e) L[i] = e; else i += 6;
      } else { put(x, e, r, g, b, A); x = e; }
    }
  }
  for (; i < L.length; i += 6) put(L[i], L[i + 1], L[i + 2], L[i + 3], L[i + 4], L[i + 5]);
  return out;
}

/* ---------------------------------------------------------------- the context */

export class Raster {
  constructor(width, height) {
    this.width = width; this.height = height;
    this.buf = new Float64Array(width * height * 4); // premultiplied RGBA, 0..1
    this.st = { m: [1, 0, 0, 1, 0, 0], globalAlpha: 1, fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', clip: null };
    this.stack = [];
    this.ops = []; this.done = true;
    this.beginPath();
  }
  get canvas() { return { width: this.width, height: this.height }; }
  // state
  save() { this.stack.push({ ...this.st, m: this.st.m.slice() }); }
  restore() { if (this.stack.length) this.st = this.stack.pop(); }
  transform(a, b, c, d, e, f) { this.st.m = mulM(this.st.m, [a, b, c, d, e, f]); }
  setTransform(a, b, c, d, e, f) { this.st.m = [a, b, c, d, e, f]; }
  scale(x, y = x) { this.transform(x, 0, 0, y, 0, 0); }
  translate(x, y) { this.transform(1, 0, 0, 1, x, y); }
  get globalAlpha() { return this.st.globalAlpha; } set globalAlpha(v) { this.st.globalAlpha = v; }
  get fillStyle() { return this.st.fillStyle; } set fillStyle(v) { this.st.fillStyle = v; }
  get strokeStyle() { return this.st.strokeStyle; } set strokeStyle(v) { this.st.strokeStyle = v; }
  get lineWidth() { return this.st.lineWidth; } set lineWidth(v) { this.st.lineWidth = v; }
  get lineCap() { return this.st.lineCap; } set lineCap(v) { this.st.lineCap = v; }
  get lineJoin() { return this.st.lineJoin; } set lineJoin(v) { this.st.lineJoin = v; }
  // paths: kept in user space (with the transform current when the path began; draw() never changes it mid-path)
  beginPath() { this.subs = []; this.cur = null; this.pm = this.st.m.slice(); this.ps = scaleOf(this.pm); }
  moveTo(x, y) { this.cur = { pts: [[x, y]], closed: false }; this.subs.push(this.cur); }
  lineTo(x, y) { if (!this.cur) return this.moveTo(x, y); this.cur.pts.push([x, y]); }
  closePath() { if (this.cur) { this.cur.closed = true; const p = this.cur.pts[0]; this.cur = { pts: [[p[0], p[1]]], closed: false }; this.subs.push(this.cur); } }
  last() { const p = this.cur.pts; return p[p.length - 1]; }
  quadraticCurveTo(cx, cy, x, y) {
    if (!this.cur) this.moveTo(cx, cy);
    const [x0, y0] = this.last(), d = Math.hypot(x0 - 2 * cx + x, y0 - 2 * cy + y) * this.ps;
    const n = Math.max(1, Math.ceil(Math.sqrt(d / (4 * TOL))));
    for (let i = 1; i <= n; i++) { const t = i / n, u = 1 - t; this.cur.pts.push([u * u * x0 + 2 * u * t * cx + t * t * x, u * u * y0 + 2 * u * t * cy + t * t * y]); }
  }
  bezierCurveTo(c1x, c1y, c2x, c2y, x, y) {
    if (!this.cur) this.moveTo(c1x, c1y);
    const [x0, y0] = this.last();
    const d = Math.max(Math.hypot(x0 - 2 * c1x + c2x, y0 - 2 * c1y + c2y), Math.hypot(c1x - 2 * c2x + x, c1y - 2 * c2y + y)) * this.ps;
    const n = Math.max(1, Math.ceil(Math.sqrt((3 * d) / (4 * TOL))));
    for (let i = 1; i <= n; i++) { const t = i / n, u = 1 - t; this.cur.pts.push([u * u * u * x0 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x, u * u * u * y0 + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y]); }
  }
  arc(cx, cy, r, a0, a1, ccw = false) {
    const TAU = 2 * Math.PI;
    let sweep;
    if (!ccw) sweep = a1 - a0 >= TAU ? TAU : ((((a1 - a0) % TAU) + TAU) % TAU);
    else sweep = a0 - a1 >= TAU ? -TAU : -((((a0 - a1) % TAU) + TAU) % TAU);
    const sx = cx + r * Math.cos(a0), sy = cy + r * Math.sin(a0);
    if (!this.cur) this.moveTo(sx, sy); else this.lineTo(sx, sy);
    const n = arcSegs(r * this.ps, sweep);
    for (let i = 1; i <= n; i++) { const a = a0 + (sweep * i) / n; this.cur.pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  }
  rect(x, y, w, h) { this.moveTo(x, y); this.lineTo(x + w, y); this.lineTo(x + w, y + h); this.lineTo(x, y + h); this.closePath(); }
  fillRect(x, y, w, h) { const s = this.subs, c = this.cur, pm = this.pm, ps = this.ps; this.beginPath(); this.rect(x, y, w, h); this.fill(); this.subs = s; this.cur = c; this.pm = pm; this.ps = ps; }
  // polygons in device space
  devPolys() { return this.subs.filter(s => s.pts.length > 2).map(s => s.pts.map(([x, y]) => apply(this.pm, x, y))); }
  strokePolys() {
    const hw = this.st.lineWidth / 2, round = this.st.lineCap === 'round' && this.st.lineJoin === 'round', out = [];
    if (!round) throw new Error('raster: only round caps and joins are drawn (all draw() strokes are)');
    for (const s of this.subs) {
      if (s.pts.length < 2) continue; // a lone moveTo (or the point closePath leaves) draws nothing
      const P = s.pts.filter((p, i, a) => i === 0 || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 1e-9);
      if (s.closed && P.length > 1) P.push(P[0]);
      for (let i = 0; i + 1 < P.length; i++) {
        const [ax, ay] = P[i], [bx, by] = P[i + 1], L = Math.hypot(bx - ax, by - ay), nx = (-(by - ay) / L) * hw, ny = ((bx - ax) / L) * hw;
        out.push([[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]]);
      }
      for (const [x, y] of P) out.push(disc(x, y, hw, this.ps));
    }
    // one orientation for every piece, so the nonzero fill is exactly their union
    return out.map(poly => { const d = poly.map(([x, y]) => apply(this.pm, x, y)); return area(d) < 0 ? d.reverse() : d; });
  }
  // 1.1.0: fill, stroke and clip record their regions; the pixels are resolved once, row by row, in rgba()
  paint(R, color) {
    if (!R) return;
    const { rgb, a } = parseColor(color), alpha = a * this.st.globalAlpha, C = this.st.clip;
    if (alpha <= 0 || (C && C.empty)) return;
    this.ops.push({ R, r: (rgb[0] / 255) * alpha, g: (rgb[1] / 255) * alpha, b: (rgb[2] / 255) * alpha, a: alpha, clip: C });
    this.done = false;
  }
  fill() { this.paint(regionOf(this.devPolys(), this.width, this.height), this.st.fillStyle); }
  stroke() { this.paint(regionOf(this.strokePolys(), this.width, this.height), this.st.strokeStyle); }
  clip() {
    const R = regionOf(this.devPolys(), this.width, this.height), old = this.st.clip;
    this.st.clip = { R, parent: old, empty: !R || !!(old && old.empty), ys: NaN, spans: null };
  }
  /** Resolves every recorded paint into buf: per pixel row, 16 sub-scanlines, each an exact painter's span list. */
  resolve() {
    if (this.done) return;
    const W = this.width, H = this.height, B = this.buf, ops = this.ops, wt = 1 / SS;
    const regions = new Set();
    for (const o of ops) { regions.add(o.R); for (let c = o.clip; c; c = c.parent) if (c.R) regions.add(c.R); }
    for (const R of regions) { R.next = 0; R.active = []; }
    const clipSpans = (c, ys) => {
      if (c.ys === ys) return c.spans;
      let s = c.R && c.R.cur ? spansAt(c.R, ys, W) : [];
      if (c.parent) s = intersect(s, clipSpans(c.parent, ys));
      c.ys = ys; c.spans = s;
      return s;
    };
    const acc = Array.from({ length: 4 }, () => new Float64Array(W + 1)), dif = Array.from({ length: 4 }, () => new Float64Array(W + 1));
    B.fill(0);
    for (let py = 0; py < H; py++) {
      for (const R of regions) { R.cur = py >= R.y0 && py < R.y1; if (R.cur) advance(R, py); }
      const live = ops.filter(o => o.R.cur);
      if (!live.length) continue;
      for (let c = 0; c < 4; c++) { acc[c].fill(0); dif[c].fill(0); }
      for (let j = 0; j < SS; j++) {
        const ys = py + (j + 0.5) / SS;
        let L = [];
        for (const o of live) {
          let S = spansAt(o.R, ys, W);
          if (o.clip && S.length) S = intersect(S, clipSpans(o.clip, ys));
          if (S.length) L = paintLayer(L, S, o.r, o.g, o.b, o.a);
        }
        // exact horizontal coverage of each run, weighted by the sub-scanline
        for (let k = 0; k < L.length; k += 6) {
          const a = L[k], b = L[k + 1], ia = Math.floor(a), ib = Math.floor(b);
          for (let c = 0; c < 4; c++) {
            const v = L[k + 2 + c] * wt;
            if (v === 0) continue;
            if (ia === ib) acc[c][ia] += (b - a) * v;
            else {
              acc[c][ia] += (ia + 1 - a) * v;
              dif[c][ia + 1] += v; dif[c][ib] -= v;
              if (ib < W) acc[c][ib] += (b - ib) * v;
            }
          }
        }
      }
      for (let c = 0; c < 4; c++) {
        let run = 0;
        const A = acc[c], D = dif[c];
        for (let x = 0; x < W; x++) { run += D[x]; const v = A[x] + run; B[(py * W + x) * 4 + c] = v >= 1 ? 1 : v <= 0 ? 0 : v; }
      }
    }
    this.done = true;
  }
  /** The pixels as straight-alpha 8-bit RGBA, row-major. */
  rgba() {
    this.resolve();
    const n = this.width * this.height, out = new Uint8Array(n * 4), B = this.buf;
    for (let i = 0; i < n; i++) {
      const A = B[i * 4 + 3], a8 = Math.round(Math.min(1, A) * 255);
      if (a8 === 0) continue;
      for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(Math.min(1, Math.max(0, B[i * 4 + c] / A)) * 255);
      out[i * 4 + 3] = a8;
    }
    return out;
  }
}
