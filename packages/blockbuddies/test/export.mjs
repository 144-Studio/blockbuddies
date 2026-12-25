// Block Buddies avatar export (renderer 1.8; export path 1.8.1): names or hashes -> /r/<ver>/av/<hash>/ trees, exactly as
// site/AVATAR-URLS.md (D-011) lays them out. Pure JS, no dependencies: the renderer draws through its own draw()
// into bb-raster, and bb-encode writes the bytes, so a run on any machine (or, later, in the Vercel function that
// serves the same paths) gives byte-identical files.
//
// 1.8.1 (2026-10-21): the export path only. bb-raster 1.1.0 resolves the painter's order on exact spans, so two
// shapes that share an edge no longer each anti-alias it (1.8.0's stills had faint hairlines where same-colour shapes
// meet over another colour, e.g. Sheer Churro bleed-512 at x=341). render.js is unchanged (bb-render 1.8.0, same SVG,
// same browser drawing), so VER is the export's own version; render.js's next bump must be past it (>= 1.8.2).
// /r/1.8.0 stays as published (frozen); 1.8.1 is a new tree.
//
// 1.8.2 (2026-10-21): render.js moved on (bb-render 1.8.2: no conflation seams in the BROWSER path). The export does not:
// it draws through render-1.8.0.js, a byte-for-byte copy of bb-render 1.8.0 (sha256 adcecb82…, = handoff/site-1.8.0/
// render.js), so every /r/1.8.1 file comes out with the same bytes (export-test pins a sample against PUBLISHED.json).
// No new /r/ tree (the site is near its upload cap); bb-raster 1.1.0 already resolves shared edges exactly.
//
// PM decision for 1.8.0 (final, 2026-10-21 20:50): no kit.zip under /r/ (the browser kit zips on the visitor's side);
// per-mode rasters in all three crops at 128/256/512.
//
//   node build/export.mjs "Brass Otto" 0x4f78…            those buddies, into build/out/r/<ver>/av/<hash>/
//   node build/export.mjs --set prebuild                  the 17 testnet v2 names + 20 showcase names
//   node build/export.mjs --set prebuild --publish        ...and copy them into the durable archive
//   options: --out <dir> (default build/out)  --jobs <n> (worker threads, default 4)  --quiet
//
// The durable archive (coordinator, 2026-10-21): every Vercel deploy is a full snapshot, so a /r/ file that isn't in
// the next build disappears. --publish copies each file into P1-block-buddies/published/r/<ver>/… and records its
// sha256 in published/r/PUBLISHED.json. It never overwrites: a path that already exists must have the same bytes,
// or the run fails loudly (a fix is a new <ver>, never new bytes at an old path). build/check-published.mjs checks a
// site build against the archive before any deploy.
//
// As a module: fileList(), fileBytes(g, file), exportBuddy({ name } | { hash }), tileSVG(g, mode), svgProblems(svg).

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { genome, css, GENOME_VERSION } from '../src/genome.js';
import { render, draw, RENDERER_VERSION, MODES, CROPS, stillOptions } from './render-1.8.0.js'; // 1.8.2: the frozen export renderer
import { Raster, RASTER_VERSION, RASTER_SETTINGS, hex } from './raster.js';
import { encodePNG, encodeJPEG, encodeWebP, ENCODE_VERSION, ENCODE_SETTINGS } from './encode.js';
import { nameHash, display, normalize, nickname, nicknameForId, hashFromId, NAMES_VERSION } from '../src/names.js';

const here = dirname(fileURLToPath(import.meta.url));

/** render.js's own semver ('bb-render 1.8.0 (2026-10-21)' -> '1.8.0'). */
export const RENDER_SEMVER = RENDERER_VERSION.match(/bb-render (\d+\.\d+\.\d+)/)[1];
/**
 * <ver>: the export path's renderer version, no prefix, no date. 1.8.1 = render.js bb-render 1.8.0 (drawing and SVG
 * unchanged) drawn through bb-raster 1.1.0 (no conflation seams). export-test.mjs fails if render.js passes it.
 */
export const VER = '1.8.1';
export const EXPORT_RENDERER = `bb-render ${VER} (2026-10-21; export path: ${RENDERER_VERSION} drawn through ${RASTER_VERSION})`;

/* ---------------------------------------------------------------- the scheme (AVATAR-URLS.md §2) */

export const VARIANTS = CROPS; // tile, pad, bleed
export const SIZES = { tile: [48, 96, 128, 256, 512], pad: [64, 128, 256, 400, 512, 640, 800, 1024], bleed: [192, 224, 512, 1024] };
export const MODE_SIZES = [128, 256, 512]; // per-mode files ship at these sizes only
export const MODE_VARIANTS = ['tile', 'pad', 'bleed']; // PM (final): per-mode rasters in all three crops
export const EXTRAS = [{ variant: 'pad', size: 800, ext: 'jpg' }, { variant: 'pad', size: 512, ext: 'webp' }];
export const BUDGET = { 'pad-512.webp': 50 * 1024, 'bleed-192.png': 72 * 1024, 'bleed-224.png': 50 * 1024 }; // platform caps
const NON_IDLE = MODES.filter(m => m !== 'idle');
export const FILE_RE = new RegExp(`^(tile|pad|bleed)(?:-(${NON_IDLE.join('|')}))?-(\\d+)\\.(png|jpg|webp|gif|mp4)$`);
export const SVG_RE = new RegExp(`^tile(?:-(${NON_IDLE.join('|')}))?\\.svg$`);
export const HASH_RE = /^0x[0-9a-f]{64}$/;
export const TYPE = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml', json: 'application/json', zip: 'application/zip' };
export const JPEG_QUALITY = 90;
/** Names the pinned encoders and their settings; goes into every index.json. */
export const ENCODER = `${ENCODE_VERSION} + ${RASTER_VERSION} (pure JS, no system libraries). raster: ${RASTER_SETTINGS}. png: ${ENCODE_SETTINGS.png}. jpg: ${ENCODE_SETTINGS.jpg}. webp: ${ENCODE_SETTINGS.webp}. svg: render() at size 512, style attributes dropped. Light scheme. Stills are stillOptions(mode).`;

const nameOf = (variant, mode, size, ext) => `${variant}${mode === 'idle' ? '' : `-${mode}`}-${size}.${ext}`;
/** Every file of a buddy's tree except index.json, in a fixed order. */
export function fileList() {
  const out = [{ path: 'tile.svg', variant: 'tile', mode: 'idle', size: null, ext: 'svg' }];
  for (const m of NON_IDLE) out.push({ path: `tile-${m}.svg`, variant: 'tile', mode: m, size: null, ext: 'svg' });
  for (const v of VARIANTS) for (const s of SIZES[v]) out.push({ path: nameOf(v, 'idle', s, 'png'), variant: v, mode: 'idle', size: s, ext: 'png' });
  for (const x of EXTRAS) out.push({ path: nameOf(x.variant, 'idle', x.size, x.ext), variant: x.variant, mode: 'idle', size: x.size, ext: x.ext });
  for (const m of NON_IDLE) for (const v of MODE_VARIANTS) for (const s of MODE_SIZES) out.push({ path: nameOf(v, m, s, 'png'), variant: v, mode: m, size: s, ext: 'png' });
  return out.map(f => ({ ...f, type: TYPE[f.ext] }));
}

/* ---------------------------------------------------------------- SVG (AVATAR-URLS.md §3) */

/** The tile of a mode as a standalone SVG: presentation attributes only. idle is byte-identical to the site kit's tileSVG. */
export function tileSVG(g, mode = 'idle') {
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + render(g, { size: 512, ...stillOptions(mode) }).replace(/\sstyle="[^"]*"/g, '') + '\n';
}
/** Copied from the designer's site/tools/svg-check.mjs (copied, not imported): every problem the scheme forbids. */
export function svgProblems(s) {
  const p = [];
  if (!/^(<\?xml[^>]*\?>\s*)?<svg\s[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(s)) p.push('not an <svg> document');
  if (/<style[\s>]/i.test(s)) p.push('<style> element');
  if (/\sstyle\s*=/i.test(s)) p.push('style attribute');
  if (/<script[\s>]/i.test(s)) p.push('<script>');
  if (/\son[a-z]+\s*=/i.test(s)) p.push('on* handler');
  if (/<foreignObject/i.test(s)) p.push('<foreignObject>');
  for (const m of s.matchAll(/\s(?:xlink:)?href\s*=\s*"([^"]*)"/gi)) if (!m[1].startsWith('#')) p.push(`external href ${m[1]}`);
  for (const m of s.matchAll(/url\(\s*['"]?([^'")]*)/gi)) if (!m[1].startsWith('#')) p.push(`external url(${m[1]})`);
  if (/<!ENTITY|<!DOCTYPE/i.test(s)) p.push('doctype/entity');
  if (/<\/svg>\s*$/.test(s) === false) p.push('trailing content');
  if (s.length > 128 * 1024) p.push(`over 128 KB (${s.length})`);
  return p;
}

/* ---------------------------------------------------------------- pixels and bytes */

/** The RGBA pixels of a crop of a mode's still at px square. */
export function pixels(g, variant, mode, px) {
  const c = new Raster(px, px);
  draw(c, g, { size: px, crop: variant, scheme: 'light', ...stillOptions(mode) });
  return c.rgba();
}
/** The bytes of one file (an entry of fileList()). */
export function fileBytes(g, f) {
  if (f.ext === 'svg') { const s = tileSVG(g, f.mode), p = svgProblems(s); if (p.length) throw new Error(`export: ${f.path}: ${p.join(', ')}`); return new TextEncoder().encode(s); }
  const px = pixels(g, f.variant, f.mode, f.size);
  if (f.ext === 'png') return encodePNG(px, f.size, f.size);
  if (f.ext === 'jpg') return encodeJPEG(px, f.size, f.size, JPEG_QUALITY);
  if (f.ext === 'webp') return encodeWebP(px, f.size, f.size);
  throw new Error(`export: no encoder for ${f.path}`);
}
export const sha256 = b => createHash('sha256').update(b).digest('hex');

/** A buddy from a name or a hash: { hash, name (display, or null for a bare hash), g }. */
export function buddyOf(input) {
  const s = String(input).trim();
  if (/^0x[0-9a-fA-F]{64}$/.test(s)) { const hash = s.toLowerCase(); return { hash, name: null, g: genome(hash) }; }
  if (!normalize(s)) throw new Error(`export: not a name or a hash: ${JSON.stringify(input)}`);
  const hash = nameHash(s);
  return { hash, name: display(s), g: genome(hash) };
}

/**
 * The whole tree of one buddy, in memory: [{ path, bytes }] with every file, then index.json (which lists every
 * file but itself).
 */
export function exportBuddy(input) {
  const { hash, name, g } = typeof input === 'object' && input.g ? input : buddyOf(input);
  const files = fileList().map(f => ({ ...f, bytes: fileBytes(g, f) }));
  for (const f of files) if (BUDGET[f.path] && f.bytes.length > BUDGET[f.path]) throw new Error(`export: ${hash} ${f.path} is ${f.bytes.length} bytes, over the ${BUDGET[f.path]} cap`);
  const index = {
    hash, name, renderer: VER, genome: GENOME_VERSION, names: NAMES_VERSION, ground: hex(css(g.derived.palette.ground)), encoder: ENCODER,
    files: files.map(f => ({ path: f.path, variant: f.variant, mode: f.mode, size: f.size, type: f.type, bytes: f.bytes.length })),
  };
  const indexBytes = new TextEncoder().encode(JSON.stringify(index, null, 1) + '\n');
  return { hash, name, files: [...files.map(f => ({ path: f.path, bytes: f.bytes })), { path: 'index.json', bytes: indexBytes }] };
}

/* ---------------------------------------------------------------- the prebuilt set */

/** The 17 testnet v2 tokens (abx/TESTNET-v2.md, token order; hash = nameHash(name) on chain). */
export const TESTNET_V2 = ['Sheer Churro', 'Robust Trike', 'Island Fader', 'Wedge Jix', 'Realm Kex', 'Gritty Sphinx', 'Dapper Lesath', 'Ellipse Zook', 'Storm Tango',
  'Folk Lobbit', 'Backup Scarab', 'Spiffy Cogkin', 'Trench Trawler', 'Core Sloth', 'Polar Sarge', 'Booster Quest', 'Lucid Volt'];
/**
 * 20 showcase names from the frozen generator, by the site's own rule (copied from site/data/pages.mjs, which gives
 * the /b/ pages): the hero's 'Brass Otto', the face-row sample nicknameForId('support-bot-7'), then the crowd names
 * nickname(hashFromId('blockbuddies.io/crowd/<i>')), skipping any already taken.
 */
export function showcase(n = 20) {
  const taken = new Set(TESTNET_V2.map(normalize)), out = [];
  const add = s => { const d = display(s); if (!taken.has(normalize(d))) { taken.add(normalize(d)); out.push(d); } };
  add('Brass Otto'); add(nicknameForId('support-bot-7'));
  for (let i = 0; out.length < n; i++) add(nickname(hashFromId(`blockbuddies.io/crowd/${i}`)));
  return out;
}
export const PREBUILD = () => [...TESTNET_V2, ...showcase(20)];

/* ---------------------------------------------------------------- writing, publishing */

const ROOT = join(here, '..');
export const PUBLISHED_DIR = join(ROOT, 'published', 'r');
export const PUBLISHED_JSON = join(PUBLISHED_DIR, 'PUBLISHED.json');

/** Writes a buddy's tree under <out>/r/<ver>/av/<hash>/. Returns [{ rel, bytes, sha }], rel from <out>/r. */
export function writeBuddy(outDir, tree) {
  const dir = join(outDir, 'r', VER, 'av', tree.hash);
  mkdirSync(dir, { recursive: true });
  return tree.files.map(f => { writeFileSync(join(dir, f.path), f.bytes); return { rel: `${VER}/av/${tree.hash}/${f.path}`, size: f.bytes.length, sha: sha256(f.bytes) }; });
}

const walk = d => readdirSync(d).sort().flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });

/**
 * Copies <out>/r/<ver>/… into the archive. Never overwrites: an existing path must hold the same bytes, else this
 * throws before anything is written. Records every file's sha256 in PUBLISHED.json (entries are never removed).
 */
export function publish(outDir, ver = VER, archive = PUBLISHED_DIR) {
  const src = join(outDir, 'r', ver), PUBLISHED_DIR_ = archive, regFile = join(archive, 'PUBLISHED.json');
  if (!existsSync(src)) throw new Error(`publish: nothing built at ${src}`);
  const reg = existsSync(regFile) ? JSON.parse(readFileSync(regFile, 'utf8')) : { note: '', versions: {}, files: {} };
  const files = walk(src).map(p => { const rel = relative(join(outDir, 'r'), p).split('\\').join('/'), bytes = readFileSync(p); return { rel, bytes, sha: sha256(bytes) }; });
  const clash = [];
  for (const f of files) {
    const dst = join(PUBLISHED_DIR_, f.rel);
    if (reg.files[f.rel] && reg.files[f.rel] !== f.sha) clash.push(`${f.rel}: PUBLISHED.json has ${reg.files[f.rel].slice(0, 16)}, new bytes are ${f.sha.slice(0, 16)}`);
    else if (existsSync(dst) && sha256(readFileSync(dst)) !== f.sha) clash.push(`${f.rel}: archived bytes differ from the new bytes`);
  }
  if (clash.length) throw new Error(`publish: REFUSED. ${clash.length} published path(s) would change bytes (a fix is a new <ver>, never new bytes at an old path):\n  ` + clash.slice(0, 20).join('\n  '));
  let added = 0;
  for (const f of files) {
    const dst = join(PUBLISHED_DIR_, f.rel);
    if (!existsSync(dst)) { mkdirSync(dirname(dst), { recursive: true }); writeFileSync(dst, f.bytes); added++; }
    reg.files[f.rel] = f.sha;
  }
  const mine = Object.keys(reg.files).filter(k => k.startsWith(ver + '/'));
  const buddies = new Set(mine.map(k => k.split('/')[2]));
  reg.note = 'Every file ever published under /r/ (AVATAR-URLS.md), keyed by its path below /r/, with its sha256. Entries are never removed or changed. Copy all of published/r/ into every site build and run build/check-published.mjs <siteOutDir> before deploying.';
  reg.versions[ver] = { renderer: EXPORT_RENDERER, encoder: ENCODER, buddies: buddies.size, files: mine.length, bytes: mine.reduce((s, k) => s + statSync(join(PUBLISHED_DIR_, k)).size, 0) };
  const sorted = { note: reg.note, versions: Object.fromEntries(Object.entries(reg.versions).sort(([a], [b]) => cmpVer(a, b))), files: Object.fromEntries(Object.entries(reg.files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) };
  mkdirSync(PUBLISHED_DIR_, { recursive: true });
  writeFileSync(regFile, JSON.stringify(sorted, null, 1) + '\n');
  return { added, kept: files.length - added, total: mine.length };
}
export const cmpVer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };

/* ---------------------------------------------------------------- CLI */

async function main(argv) {
  const opt = { out: join(here, 'out'), jobs: 4, publish: false, quiet: false, inputs: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') opt.out = argv[++i];
    else if (a === '--jobs') opt.jobs = Math.max(1, +argv[++i] || 1);
    else if (a === '--set') { const s = argv[++i]; if (s !== 'prebuild') throw new Error(`unknown set ${s}`); opt.inputs.push(...PREBUILD()); }
    else if (a === '--publish') opt.publish = true;
    else if (a === '--quiet') opt.quiet = true;
    else opt.inputs.push(a);
  }
  if (!opt.inputs.length) { console.log('usage: node build/export.mjs [--set prebuild] [names or 0x hashes…] [--out dir] [--jobs n] [--publish]'); return 2; }
  const t0 = Date.now(), buddies = opt.inputs.map(buddyOf);
  const seen = new Set(), list = buddies.filter(b => !seen.has(b.hash) && seen.add(b.hash));
  const { Worker } = await import('node:worker_threads');
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(opt.jobs, list.length) }, () => new Promise((res, rej) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { out: opt.out } });
    const feed = () => { if (next < list.length) { const b = list[next++]; w.postMessage(b.name || b.hash); } else w.terminate().then(res); };
    w.on('message', m => { if (m.error) return rej(new Error(m.error)); results.push(m); if (!opt.quiet) console.log(`${m.hash}  ${String(m.name || '').padEnd(16)} ${m.files} files ${(m.bytes / 1024).toFixed(0)} KB`); feed(); });
    w.on('error', rej);
    feed();
  })));
  const files = results.reduce((s, r) => s + r.files, 0), bytes = results.reduce((s, r) => s + r.bytes, 0);
  console.log(`${results.length} buddies, ${files} files, ${(bytes / 1048576).toFixed(2)} MB in ${opt.out}/r/${VER}/av/ (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  if (opt.publish) { const p = publish(opt.out); console.log(`published: ${p.added} new, ${p.kept} already archived with identical bytes; ${p.total} files under published/r/${VER}/`); }
  return 0;
}

const { isMainThread, parentPort, workerData } = await import('node:worker_threads');
if (!isMainThread && workerData && workerData.out) {
  parentPort.on('message', input => {
    try {
      const tree = exportBuddy(input), w = writeBuddy(workerData.out, tree);
      parentPort.postMessage({ hash: tree.hash, name: tree.name, files: w.length, bytes: w.reduce((s, f) => s + f.size, 0) });
    } catch (e) { parentPort.postMessage({ error: `${input}: ${e.stack || e.message}` }); }
  });
} else if (isMainThread && process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then(code => process.exit(code), e => { console.error(e.message); process.exit(1); });
}
