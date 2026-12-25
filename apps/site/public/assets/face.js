// The brand face: a buddy's 19% rounded square in one ink, with two eyes knocked out of it.
// Pure geometry in a 0..100 tile. Used by the wordmark builder (static SVG) and by mark.js (live).
// It is the logo, not a genome buddy: one ink, eyes only, no palette and no blocks.

export const TILE_D = 'M19 0H81A19 19 0 0 1 100 19V81A19 19 0 0 1 81 100H19A19 19 0 0 1 0 81V19A19 19 0 0 1 19 0Z';
/** v1.1.1: in the WORDMARK the o is a letter, so it's a true disc (a rounded square read as "black").
 *  The standalone mark, favicon and app icon keep the 19% tile. */
export const DISC_D = 'M100 50A50 50 0 0 1 0 50A50 50 0 0 1 100 50Z';

/** Eyes sit high and right of centre, like a buddy's face block set off in its tile. */
export const EYES = {
  dot: { cx: 59, cy: 41, sp: 28, w: 15, h: 15 },
  pill: { cx: 59, cy: 40, sp: 26, w: 12.5, h: 25 },
};

/** look: [dx, dy] in tile units; blink: [l, r], 1 open .. 0 shut; shape: open | arc (glad) | closed (asleep). */
export const NEUTRAL = { look: [0, 0], blink: [1, 1], shape: 'open', size: 1, tile: { dx: 0, dy: 0, rot: 0, sc: 1 } };
/** The logo's resting face (decided 10/17): smiling eyes. Static files and still logos use this. */
export const SMILE = { ...NEUTRAL, shape: 'arc' };
/** Small-size cut for 16-24px (the favicon). */
export const SMILE_SMALL = { ...SMILE, arcWeight: 1.3 };   // heavier stroke, slightly narrower arcs, so they never touch

const n = v => +v.toFixed(2);

export function eyesMarkup(kind = 'dot', p = NEUTRAL) {
  const E = EYES[kind] || EYES.dot, s = p.size ?? 1;
  const w = E.w * s, h = E.h * s;
  return [-1, 1].map((side, i) => {
    const cx = E.cx + side * E.sp / 2 + p.look[0], cy = E.cy + p.look[1];
    if (p.shape === 'arc' || p.shape === 'closed') {
      // glad: smile arcs (∩); asleep: closed lids (∪). Same stroke weight as the eye's width.
      const k = p.arcWeight ?? 1, hw = Math.max(w, 13) * (k > 1 ? 0.44 : 0.48), hh = hw * 0.72, up = p.shape === 'arc';
      const d = up
        ? `M${n(cx - hw)} ${n(cy + hh / 2)}Q${n(cx)} ${n(cy - hh * 1.5)} ${n(cx + hw)} ${n(cy + hh / 2)}`
        : `M${n(cx - hw)} ${n(cy - hh / 2)}Q${n(cx)} ${n(cy + hh * 1.5)} ${n(cx + hw)} ${n(cy - hh / 2)}`;
      return `<path d="${d}" fill="none" stroke="#000" stroke-width="${n(Math.min(w, 13) * 0.64 * k)}" stroke-linecap="round"/>`;
    }
    const b = Math.max(0.08, p.blink[i]), hh = h * b, rx = Math.min(w, hh) / 2;
    return `<rect x="${n(cx - w / 2)}" y="${n(cy - hh / 2)}" width="${n(w)}" height="${n(hh)}" rx="${n(rx)}" fill="#000"/>`;
  }).join('');
}

export function tileTransform(t = NEUTRAL.tile) {
  if (!t.dx && !t.dy && !t.rot && t.sc === 1) return '';
  return `translate(${n(50 + t.dx)} ${n(50 + t.dy)}) rotate(${n(t.rot)}) scale(${n(t.sc)}) translate(-50 -50)`;
}

/** The face in tile space. `id` must be unique on the page (the mask). */
export function faceMarkup(id, kind = 'dot', p = SMILE, shape = 'tile') {
  return `<defs><mask id="${id}" maskUnits="userSpaceOnUse" x="-30" y="-30" width="160" height="160">`
    + `<rect x="-30" y="-30" width="160" height="160" fill="#fff"/><g data-bb-eyes="">${eyesMarkup(kind, p)}</g></mask></defs>`
    + `<g data-bb-tile="" transform="${tileTransform(p.tile)}"><path d="${shape === 'disc' ? DISC_D : TILE_D}" fill="currentColor" mask="url(#${id})"/></g>`;
}
