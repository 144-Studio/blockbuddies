// Speaking stills for renderer 1.10 -> /r/1.10.0 (designer-approved, 2026-10-22). /r/1.10.0 holds ONLY the speaking
// stills: every other mode is byte-identical to the 1.8.x drawing and stays at /r/1.8.1. The /r/ still exporter
// (export.mjs) stays frozen on render-1.8.0.js for /r/1.8.1. This writes, for the 37 prebuilt buddies, exactly the
// files a 1.10 export changes: the speaking tile SVG and the speaking rasters, same names (D-011 still naming,
// <variant>-speaking-<size>.<ext>), sizes, crops, encoders and settings as export.mjs, drawn through render.js 1.10.0
// + bb-raster, plus an index.json per buddy listing only those files.
//   node build/export-speaking-1.10.mjs [--out build/out-1.10] [--publish]
// Output: <out>/r/1.10.0/av/<hash>/{tile-speaking.svg, <crop>-speaking-<128|256|512>.png, index.json}, plus
// <out>/MANIFEST.json (sha256 of every file but index.json) and <out>/contact-sheet.png (pad-speaking-128 of all 37
// at real size, 8 across).
// --publish: refuses unless every speaking file matches the designer-reviewed staging (build/out-1.10/MANIFEST.json)
// byte for byte, then export.mjs publish() for <ver> 1.10.0 (never overwrites), then this export's own renderer and
// encoder strings on its PUBLISHED.json entry (as anim-export.mjs does for 1.9.0).
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, draw, RENDERER_VERSION, stillOptions, mouthPlace } from '../src/render.js';
import { MOUTH_VERSION } from '../src/mouth.js';
import { Raster, RASTER_VERSION, hex } from './raster.js';
import { encodePNG } from './encode.js';
import { css, GENOME_VERSION } from '../src/genome.js';
import { NAMES_VERSION } from '../src/names.js';
import { PREBUILD, buddyOf, svgProblems, MODE_SIZES, MODE_VARIANTS, ENCODER as STILL_ENCODER, TYPE, publish, PUBLISHED_JSON } from './export.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const OUT = resolve(arg('--out') || join(here, 'out-1.10')), PUBLISH = process.argv.includes('--publish');
const REVIEWED = join(here, 'out-1.10', 'MANIFEST.json');
export const VER = RENDERER_VERSION.match(/bb-render (\d+\.\d+\.\d+)/)[1];
export const EXPORT_RENDERER = `${RENDERER_VERSION} speaking stills only (render.js + ${MOUTH_VERSION}, drawn through ${RASTER_VERSION}; every other mode is unchanged and stays at /r/1.8.1)`;
export const ENCODER = STILL_ENCODER.replace('Stills are stillOptions(mode).', "Speaking only: stills are stillOptions('speaking') (frame 0, the closed personality line).");
const sha = b => createHash('sha256').update(b).digest('hex');

export const tileSVG = g => '<?xml version="1.0" encoding="UTF-8"?>\n' + render(g, { size: 512, ...stillOptions('speaking') }).replace(/\sstyle="[^"]*"/g, '') + '\n';
export function pixels(g, variant, px) { const c = new Raster(px, px); draw(c, g, { size: px, crop: variant, scheme: 'light', ...stillOptions('speaking') }); return c.rgba(); }

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (VER !== '1.10.0') throw new Error(`render.js is ${RENDERER_VERSION}; this export is for 1.10.0`);
  const manifest = { renderer: RENDERER_VERSION, note: PUBLISH ? 'published as /r/1.10.0 (speaking stills only)' : 'staged for review only; not published', buddies: [] };
  const sheetPx = [], t0 = Date.now();
  let files = 0, bytes = 0;
  for (const name of PREBUILD()) {
    const { hash, g, name: shown } = buddyOf(name), dir = join(OUT, 'r', VER, 'av', hash), entry = { name: shown, hash, mouth: null, files: [] };
    mkdirSync(dir, { recursive: true });
    const svg = tileSVG(g), p = svgProblems(svg);
    if (p.length) throw new Error(`${name}: tile-speaking.svg: ${p.join(', ')}`);
    const out = [{ path: 'tile-speaking.svg', variant: 'tile', size: null, ext: 'svg', b: Buffer.from(svg) }];
    for (const v of MODE_VARIANTS) for (const s of MODE_SIZES) {
      const px = pixels(g, v, s), png = encodePNG(px, s, s);
      out.push({ path: `${v}-speaking-${s}.png`, variant: v, size: s, ext: 'png', b: Buffer.from(png) });
      if (v === 'pad' && s === 128) sheetPx.push(px);
    }
    for (const f of out) { writeFileSync(join(dir, f.path), f.b); entry.files.push({ path: f.path, bytes: f.b.length, sha256: sha(f.b) }); files++; bytes += f.b.length; }
    const index = {
      hash, name: shown, renderer: VER, genome: GENOME_VERSION, names: NAMES_VERSION, ground: hex(css(g.derived.palette.ground)), encoder: ENCODER,
      modes: ['speaking'], others: `/r/1.8.1/av/${hash}/ (every other mode and idle; unchanged in 1.10.0)`,
      files: out.map(f => ({ path: f.path, variant: f.variant, mode: 'speaking', size: f.size, type: TYPE[f.ext], bytes: f.b.length })),
    };
    const ib = Buffer.from(JSON.stringify(index, null, 1) + '\n');
    writeFileSync(join(dir, 'index.json'), ib); files++; bytes += ib.length;
    const pl = mouthPlace(g, 512);
    entry.mouth = pl.none ? 'none (no room)' : `${pl.S.label}${['half', 'smirk', 'lop'].includes(pl.S.style) ? (pl.S.side < 0 ? ' L' : ' R') : ''}`;
    manifest.buddies.push(entry);
  }
  // contact sheet: pad-speaking-128, 8 across, 8px gutters on paper
  const n = sheetPx.length, cols = 8, rows = Math.ceil(n / cols), G = 8, W = cols * 128 + (cols + 1) * G, Hh = rows * 128 + (rows + 1) * G;
  const sheet = new Uint8Array(W * Hh * 4).fill(250);
  sheetPx.forEach((px, k) => {
    const ox = G + (k % cols) * (128 + G), oy = G + Math.floor(k / cols) * (128 + G);
    for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
      const a = px[(y * 128 + x) * 4 + 3] / 255, o = ((oy + y) * W + ox + x) * 4;
      for (let c = 0; c < 3; c++) sheet[o + c] = Math.round(px[(y * 128 + x) * 4 + c] * a + 250 * (1 - a));
      sheet[o + 3] = 255;
    }
  });
  writeFileSync(join(OUT, 'contact-sheet.png'), encodePNG(sheet, W, Hh));
  manifest.files = files; manifest.bytes = bytes;
  if (resolve(join(OUT, 'MANIFEST.json')) !== resolve(REVIEWED) || !existsSync(REVIEWED)) writeFileSync(join(OUT, 'MANIFEST.json'), JSON.stringify(manifest, null, 1) + '\n');
  console.log(`wrote ${files} files, ${bytes} bytes, ${manifest.buddies.length} buddies -> ${OUT}/r/${VER} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  if (PUBLISH) {
    // the designer signed off the staged bytes: every speaking file must match them exactly
    const rev = JSON.parse(readFileSync(REVIEWED, 'utf8')), want = new Map(), diff = [];
    for (const b of rev.buddies) for (const f of b.files) want.set(`${b.hash}/${f.path}`, f.sha256);
    const have = new Map(manifest.buddies.flatMap(b => b.files.map(f => [`${b.hash}/${f.path}`, f.sha256])));
    for (const [k, s] of want) if (have.get(k) !== s) diff.push(`${k}: ${have.has(k) ? 'bytes differ from' : 'missing vs'} the reviewed staging`);
    for (const k of have.keys()) if (!want.has(k)) diff.push(`${k}: not in the reviewed staging`);
    if (diff.length) throw new Error(`publish: REFUSED, ${diff.length} file(s) differ from ${REVIEWED}:\n  ${diff.slice(0, 20).join('\n  ')}`);
    const r = publish(OUT, VER);
    const reg = JSON.parse(readFileSync(PUBLISHED_JSON, 'utf8'));
    reg.versions[VER] = { ...reg.versions[VER], renderer: EXPORT_RENDERER, encoder: ENCODER };
    writeFileSync(PUBLISHED_JSON, JSON.stringify(reg, null, 1) + '\n');
    console.log(`published: ${r.added} new, ${r.kept} already archived with identical bytes; ${r.total} files under published/r/${VER}/ (all ${want.size} speaking files = the reviewed staging)`);
  }
}
