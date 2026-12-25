// bb-webp-anim: a deterministic, pure-JS animated WebP encoder for the 1.9 loops, on bb-vp8l (lossless VP8L with a colour cache and long-range LZ77).
//
//   encodeAnimWebP(frames, w, h, { blend })   frames = [{ rgba, ms }] -> RIFF WEBP (VP8X + ANIM + ANMF…) bytes
//
// Every frame is lossless, so frame 0 is the still exactly. Frame 0 is the whole canvas; each later frame is the
// bounding box (on even offsets, as ANMF requires) of the pixels that changed. blend: true (opaque frames, pad):
// unchanged pixels inside the box are written transparent and the frame alpha-blends over the last one, which
// compresses much better. blend: false (alpha frames, tile): the box carries the new pixels as they are and replaces.
// Disposal is always 'none'. Identical frames are merged into one longer duration. Loops forever.

import { encodeVP8L, VP8L_VERSION } from './vp8l.js';

export const WEBP_ANIM_VERSION = 'bb-webp-anim 1.0.0';
export const WEBP_ANIM_SETTINGS = `VP8X + ANIM (loop 0, background 0x00000000) + one ANMF per distinct frame, each a ${VP8L_VERSION} lossless VP8L; frame 0 full canvas; later frames = changed bounding box on even offsets; opaque frames alpha-blend with unchanged pixels transparent, alpha frames replace (no blend); disposal none; identical frames merged`;

const same = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
const le24 = v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255];
const le32 = v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const chunk = (tag, ...data) => { const n = data.reduce((s, d) => s + d.length, 0), out = new Uint8Array(8 + n + (n & 1)); out.set([...tag].map(c => c.charCodeAt(0)), 0); out.set(le32(n), 4); let o = 8; for (const d of data) { out.set(d, o); o += d.length; } return out; };
const cat = list => { const out = new Uint8Array(list.reduce((s, d) => s + d.length, 0)); let o = 0; for (const d of list) { out.set(d, o); o += d.length; } return out; };

export function encodeAnimWebP(frames, w, h, { blend = true } = {}) {
  const F = [];
  for (const f of frames) { if (F.length && same(F[F.length - 1].rgba, f.rgba)) F[F.length - 1].ms += f.ms; else F.push({ rgba: f.rgba, ms: f.ms }); }
  let alpha = false;
  for (const f of F) for (let i = 3; i < f.rgba.length; i += 4) if (f.rgba[i] !== 255) { alpha = true; break; }
  const parts = [];
  let prev = null;
  for (const f of F) {
    let x0 = 0, y0 = 0, x1 = w - 1, y1 = h - 1;
    if (prev) {
      x0 = w; y0 = h; x1 = -1; y1 = -1;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const k = (y * w + x) * 4;
        if (f.rgba[k] !== prev[k] || f.rgba[k + 1] !== prev[k + 1] || f.rgba[k + 2] !== prev[k + 2] || f.rgba[k + 3] !== prev[k + 3]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      if (x1 < 0) { x0 = y0 = x1 = y1 = 0; }
      x0 &= ~1; y0 &= ~1;
    }
    const fw = x1 - x0 + 1, fh = y1 - y0 + 1, sub = new Uint8Array(fw * fh * 4);
    const useBlend = !!prev && blend;
    if (useBlend) alpha = true; // a blended frame carries transparent pixels, and VP8X must say so
    for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
      const k = ((y0 + y) * w + x0 + x) * 4, o = (y * fw + x) * 4;
      if (useBlend && f.rgba[k] === prev[k] && f.rgba[k + 1] === prev[k + 1] && f.rgba[k + 2] === prev[k + 2] && f.rgba[k + 3] === prev[k + 3]) continue; // transparent: keep what is there
      sub[o] = f.rgba[k]; sub[o + 1] = f.rgba[k + 1]; sub[o + 2] = f.rgba[k + 2]; sub[o + 3] = f.rgba[k + 3];
    }
    const vp8l = encodeVP8L(sub, fw, fh); // the VP8L chunk, header and pad included
    const flags = (useBlend ? 0 : 0b10) | 0; // bit 1: do not blend; bit 0: dispose to background (never)
    parts.push(chunk('ANMF', [...le24(x0 / 2), ...le24(y0 / 2), ...le24(fw - 1), ...le24(fh - 1), ...le24(f.ms), flags], vp8l));
    prev = f.rgba;
  }
  const vp8x = chunk('VP8X', [(alpha ? 0x10 : 0) | 0x02, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)]);
  const anim = chunk('ANIM', [0, 0, 0, 0, 0, 0]);
  const body = cat([Uint8Array.from([...'WEBP'].map(c => c.charCodeAt(0))), vp8x, anim, ...parts]);
  return cat([Uint8Array.from([...[...'RIFF'].map(c => c.charCodeAt(0)), ...le32(body.length)]), body]);
}

/** The frames of an animated WebP as [{ x, y, w, h, ms, blend }], for tests (the pixels are checked with libwebp). */
export function anmfList(buf) {
  const out = [];
  for (let o = 12; o + 8 <= buf.length;) {
    const tag = String.fromCharCode(...buf.subarray(o, o + 4)), len = buf[o + 4] | (buf[o + 5] << 8) | (buf[o + 6] << 16) | (buf[o + 7] << 24);
    if (tag === 'ANMF') { const d = buf.subarray(o + 8), r24 = j => d[j] | (d[j + 1] << 8) | (d[j + 2] << 16); out.push({ x: r24(0) * 2, y: r24(3) * 2, w: r24(6) + 1, h: r24(9) + 1, ms: r24(12), blend: !(d[15] & 2) }); }
    o += 8 + len + (len & 1);
  }
  return out;
}
