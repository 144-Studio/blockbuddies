// v1.6: animated files in the browser, for any name (the browser kit). Cody's own pipeline, vendored read-only
// (tools/anim-vendor.mjs): each mode's 3.0 s loop from anim.js (render-anim 1.8.0 + the loop hook; speaking: the site's
// renderer, 1.10.x), rasterised by bb-raster, encoded by bb-gif / bb-webp-anim. Pure: no DOM. anim-worker.js runs it off
// the main thread, and the checks run it in node.
// The kit makes the GIFs and the WebPs. MP4 and the Telegram WebM sticker come only from /r/ (prebuilt names): there are
// no browser encoders worth shipping. Its WebP is lossless VP8L, about 50% bigger than libwebp's (the /r/ files).
import { frames, MODES } from '../vendor/anim.js';
import { encodeGIF } from '../vendor/gif.js';
import { encodeAnimWebP } from '../vendor/webp-anim.js';
import { genome } from '../vendor/genome.js';

export { MODES };
export const ANIM_VER = '1.9.0';
/** An animated file name (the /r/1.9.0 names: the mode is always there, idle too). */
export const ANIM_FILE_RE = new RegExp(`^(tile|pad)-(${MODES.join('|')})-(\\d+)\\.(gif|webp|mp4|webm)$`);
export const parseAnim = f => { const m = ANIM_FILE_RE.exec(f); return m && { variant: m[1], mode: m[2], size: +m[3], ext: m[4], type: { gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm' }[m[4]] }; };
/** Every animated file of a mode, in the order the page lists them; kit: the browser can make it. */
export const ANIM_FILES = mode => [
  { file: `pad-${mode}-128.gif`, kit: true, label: 'GIF 128', budget: 128 * 1024, hard: true },
  { file: `pad-${mode}-256.gif`, kit: true, label: 'GIF 256', budget: 500 * 1024 },
  { file: `pad-${mode}-512.webp`, kit: true, label: 'WebP 512', budget: 300 * 1024 },
  { file: `tile-${mode}-512.webp`, kit: true, label: 'WebP 512, transparent', budget: 300 * 1024 },
  { file: `pad-${mode}-512.mp4`, kit: false, label: 'MP4 512', budget: 400 * 1024 },
  { file: `tile-${mode}-512.webm`, kit: false, label: 'Telegram sticker (WebM)', budget: 256 * 1024, hard: true },
];
// GIF at 25 fps (4 cs a frame); WebP at 30 fps, 33/33/34 ms so 90 frames last exactly 3000 ms (as anim-export.mjs)
const MS30 = Array.from({ length: 90 }, (_, i) => (i % 3 === 2 ? 34 : 33));

/** The bytes of one animated file for a hash (the kit's: GIF and WebP only). */
export function animBytes(hash, file) {
  const p = parseAnim(file);
  if (!p || p.ext === 'mp4' || p.ext === 'webm') throw new Error(`anim-kit: ${file} is /r/ only`);
  const g = genome(hash);
  if (p.ext === 'gif') return encodeGIF(frames(g, p.mode, p.variant, p.size, 25).map(f => ({ rgba: f.rgba, cs: 4 })), p.size, p.size);
  return encodeAnimWebP(frames(g, p.mode, p.variant, p.size, 30).map((f, i) => ({ rgba: f.rgba, ms: MS30[i] })), p.size, p.size, { blend: p.variant === 'pad' });
}
