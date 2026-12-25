// v1.7: the reveal, and the celebrate after a claim. Both are drawn by the renderer itself, frame by frame, over the
// print's tile (the same box toys.js uses), through render()'s own toy hooks: per-block offsets and opacity, the
// blink curve (blinkOpen) for the eyes opening, and the gaze clamp from toy.js. Nothing in vendor/ changes.
//
// The reveal, ~900 ms, critically damped, no overshoot anywhere:
//   0–560   the blocks drop in and settle, bottom row first (each a critically damped spring, ω = 15/s)
//   470–620 the eyes open (the renderer's blink-open curve, stretched ×1.6)
//   470–900 the gaze comes up from below to meet you, and settles dead centre (ω = 16/s)
//   520–800 the name sets underneath (CSS: opacity and an 8 px rise, ease-out)
// Any key, click, tap or wheel finishes it at once; it never takes input (pointer-events: none). It plays on the
// first plain visit only (reveal-pre.js). Reduced motion: no motion at all, a 150 ms crossfade.
import { render, put } from './buddies.js';
import { blinkOpen, BLINK } from '../vendor/render.js';
import { clampLook, foreshorten } from '../vendor/toy.js';
import { scheme } from './site.js';

const root = document.documentElement;
const T = { open: 470, name: 520, end: 900, fade: 150 };
const damp = (w, t) => (t <= 0 ? 1 : (1 + w * t) * Math.exp(-w * t));   // critically damped: 1 → 0, never past 0

/** The print's tile, as a share of the sheet: poster-margin prints mount it at 14/10, 72% wide. */
export const tileBox = gen => (gen.derived.art.mount === 'poster-margin' ? { x: 14, y: 10, s: 72 } : { x: 0, y: 0, s: 100 });

function overlay(host, gen) {
  const box = tileBox(gen), el = document.createElement('div');
  el.className = 'bb-reveal';
  el.setAttribute('aria-hidden', 'true');
  Object.assign(el.style, { left: box.x + '%', top: box.y + '%', width: box.s + '%', height: box.s + '%' });   // CSSOM
  host.append(el);
  host.classList.add('is-reveal');
  const size = Math.max(48, Math.round(host.clientWidth * box.s / 100));
  return { el, size, remove(fade = true) {
    host.classList.remove('is-reveal');
    if (!fade) return el.remove();
    el.classList.add('is-out');
    setTimeout(() => el.remove(), T.fade + 30);
  } };
}

let settled = null;
/** Resolves when the name has set (at once when there's no reveal), so the status line can follow it. */
export const nameSet = new Promise(r => { settled = r; });

/** Play the reveal on this page's print, if reveal-pre.js asked for it. */
export function reveal(host, gen) {
  const mode = root.dataset.bbReveal;
  if (!mode || !host) { delete root.dataset.bbReveal; settled(); return; }
  if (mode === 'fade') {
    // reduced motion: everything is already in place; it crossfades in over 150 ms
    requestAnimationFrame(() => { root.dataset.bbReveal = 'in'; setTimeout(() => { delete root.dataset.bbReveal; }, T.fade + 30); settled(); });
    return;
  }
  const o = overlay(host, gen), D = gen.derived, n = D.n, sch = scheme();
  const rows = D.blocks.map(b => n - 1 - b.r);                 // 0 = the bottom row: it lands first
  let t0 = 0, raf = 0, nameDone = false, done = false;
  const frame = t => {
    const toy = {};
    toy.blocks = D.blocks.map((b, i) => {
      const u = (t - 40 * rows[i]) / 1000, x = damp(15, u), a = Math.min(1, Math.max(0, u * 1000 / 140));
      return u <= 0 ? [0, -0.16, 1, 0.92, 0] : [0, -0.16 * x, 1, 1 - 0.08 * x, 1 - (1 - a) ** 3];
    });
    const open = t < T.open ? 0 : blinkOpen(BLINK.close * 1.6 + BLINK.hold * 1.6 + (t - T.open), 1.6);
    if (open < 1) toy.blink = [open, open];
    const y = 0.55 * damp(16, (t - T.open) / 1000);
    if (y > 0.002) {
      const L = clampLook(gen, o.size, [0, y]);
      if (L[0] || L[1]) { toy.look = L; const F = foreshorten(gen, o.size, L); if (F[0] !== 1 || F[1] !== 1) toy.fore = F; }
    }
    put(o.el, render(gen, { size: o.size, scheme: sch, motion: 'still', toy }));
  };
  const setName = () => { if (nameDone) return; nameDone = true; root.dataset.bbReveal = 'name'; settled(); };
  const finish = (instant = false) => {
    if (done) return; done = true;
    cancelAnimationFrame(raf);
    for (const ev of STOP) removeEventListener(ev, skip, true);
    if (instant) root.classList.add('bb-reveal-skip');
    setName();
    o.remove(!instant);
    delete root.dataset.bbReveal;
    if (instant) requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('bb-reveal-skip')));
  };
  const tick = now => {
    if (!t0) t0 = now;
    const t = now - t0;
    frame(Math.min(t, T.end));
    if (t >= T.name) setName();
    if (t >= T.end) return finish();
    raf = requestAnimationFrame(tick);
  };
  const STOP = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
  const skip = () => finish(true);
  for (const ev of STOP) addEventListener(ev, skip, { capture: true, passive: true });
  frame(0);
  raf = requestAnimationFrame(tick);
  return { finish };
}

/**
 * The buddy's own celebrate (renderer event 'celebrate': its hops, then glad), over the print for ~1.6 s, after a
 * claim lands. Reduced motion: nothing moves (the seal still crossfades on).
 */
export function celebrate(host, gen, reduce = matchMedia('(prefers-reduced-motion: reduce)').matches) {
  if (reduce || !host) return Promise.resolve();
  const o = overlay(host, gen), sch = scheme(), DUR = 1600;
  let t0 = 0;
  return new Promise(res => {
    const tick = now => {
      if (!t0) t0 = now;
      const t = now - t0;
      put(o.el, render(gen, { size: o.size, scheme: sch, motion: 'active-only', event: 'celebrate', t: Math.min(t, DUR) }));
      if (t >= DUR) { o.remove(); return res(); }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
