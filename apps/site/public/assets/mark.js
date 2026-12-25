// Brings the brand face to life: the wordmark's o and the standalone logo mark.
//   - the logo rests smiling (glad). When the pointer comes near, the eyes open and watch it,
//     blinking now and then; when the pointer leaves or goes still, it settles back into the smile.
//   - a face with data-bb-emote (the standalone mark) now and then shows another mood, then smiles
//     again; a click makes it celebrate
// One rAF loop for all faces, and it sleeps when nothing is moving. Reduced motion: still faces, nothing follows.
import { eyesMarkup, tileTransform, NEUTRAL } from './face.js';

const rmq = matchMedia('(prefers-reduced-motion: reduce)');
const faces = [];
let pointer = null, pointerAt = -1e9, raf = 0;
// v1.3.2: the face's box, cached in page coordinates (refreshed on resize and at most every 500ms). Reading it
// every frame forced a layout right after the wall's toys repaint, the biggest cost on a slow device.
let sx = scrollX, sy = scrollY;
addEventListener('scroll', () => { sx = scrollX; sy = scrollY; }, { passive: true });
addEventListener('resize', () => { sx = scrollX; sy = scrollY; faces.forEach(f => { f.box = null; }); }, { passive: true });

// Easing from the renderer's motion language: ease-out for arrivals, a sway for gestures.
const easeOut = u => 1 - Math.pow(1 - Math.min(1, Math.max(0, u)), 3);
const sway = u => (u = Math.min(1, Math.max(0, u)), u * u * (3 - 2 * u));
const lerp = (a, b, u) => a + (b - a) * u;

/** Emotions in one ink: eyes and the tile only, never colour. Each: gaze, eye shape, pupil size, a held tile pose, an on-set gesture. */
const EMOTIONS = {
  idle: { look: [0, 0] },
  curious: { look: [5, -2], size: 1.15, tile: { rot: 6 }, settle: 400 },
  glad: { look: [0, -1], shape: 'arc', lift: 4, settle: 500 },
  thinking: { look: [-5, -6], settle: 600 },
  sheepish: { look: [-2, 7], tile: { sc: 0.96 }, settle: 300 },
  celebrate: { look: [0, -1], shape: 'arc', hops: 2, settle: 900 },
  asleep: { look: [0, 2], shape: 'closed', tile: { sc: 0.98 }, settle: 600 },
};
export const EMOTION_NAMES = Object.keys(EMOTIONS);
const REST = 'glad';
const MOODS = ['curious', 'thinking', 'sheepish', 'celebrate'];

class Face {
  constructor(g, { follow = 1, emote = false, onEmotion = null } = {}) {
    this.g = g; this.kind = g.dataset.bbFace || 'dot'; this.follow = follow; this.emote = emote; this.onEmotion = onEmotion;
    this.eyes = g.querySelector('[data-bb-eyes]'); this.tile = g.querySelector('[data-bb-tile]');
    this.gaze = [0, 0]; this.emo = REST; this.from = { shape: 'arc' }; this.emoAt = -1e9; this.blinkAt = -1e9; this.last = '';
    this.reach = emote ? 420 : 200;   // how close the pointer must be before the eyes open to watch it
    this.svg = g.ownerSVGElement;
    this.scheduleBlink(); if (emote) this.scheduleEmotion(5000);
  }
  scheduleBlink() {
    clearTimeout(this.bt);
    this.bt = setTimeout(() => { if (!rmq.matches && !document.hidden) { this.blinkAt = performance.now(); wake(); } this.scheduleBlink(); }, 2600 + Math.random() * 4200);
  }
  scheduleEmotion(ms = 9000 + Math.random() * 6000) {
    clearTimeout(this.et);
    this.et = setTimeout(() => {
      // only from the resting smile, and never while it's watching someone
      if (!rmq.matches && !document.hidden && this.emo === REST) {
        this.set(MOODS[Math.floor(Math.random() * MOODS.length)]);
        setTimeout(() => { if (MOODS.includes(this.emo)) this.set(REST); }, this.emo === 'celebrate' ? 1500 : 2600);
      }
      this.scheduleEmotion();
    }, ms);
  }
  /** The face's box in viewport coordinates, from the page-coordinate cache. */
  rect(now) {
    if (!this.box || now - this.box.at > 500) { const r = this.g.getBoundingClientRect(); this.box = { at: now, left: r.left + sx, top: r.top + sy, width: r.width, height: r.height }; }
    const b = this.box;
    return { left: b.left - sx, top: b.top - sy, width: b.width, height: b.height };
  }
  /** Is the pointer near enough, and recent enough, that this face should be watching it? */
  near(now) {
    if (!this.follow || !pointer || now - pointerAt > 2200) return false;
    const r = this.rect(now);
    return Math.hypot(pointer[0] - (r.left + r.width / 2), pointer[1] - (r.top + r.height / 2)) < this.reach + r.width / 2;
  }
  set(name) {
    if (!EMOTIONS[name]) return;
    this.from = this.pose(performance.now()).held; this.emo = name; this.emoAt = performance.now();
    this.onEmotion?.(name);
    if (rmq.matches) this.draw(performance.now(), true); else wake();
  }
  /** Where the eyes should look: at the pointer while it moved recently, else where the emotion looks. */
  target(now) {
    const E = EMOTIONS[this.emo];
    if (this.emo === 'idle' && this.near(now)) {
      const r = this.rect(now), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const dx = pointer[0] - cx, dy = pointer[1] - cy, d = Math.hypot(dx, dy) || 1, m = Math.min(1, d / 260);
      return [(dx / d) * m * 7 * this.follow, (dy / d) * m * 6 * this.follow];
    }
    return E.look;
  }
  pose(now) {
    const E = EMOTIONS[this.emo], u = (now - this.emoAt) / (E.settle || 300);
    const held = { size: E.size ?? 1, rot: E.tile?.rot ?? 0, sc: E.tile?.sc ?? 1 };
    const F = this.from;
    const k = easeOut(u);
    const tile = { dx: 0, dy: 0, rot: lerp(F.rot ?? 0, held.rot, sway(u)), sc: lerp(F.sc ?? 1, held.sc, sway(u)) };
    if (E.lift && u < 1) tile.dy = -E.lift * Math.sin(Math.PI * k);
    if (E.hops) { const v = (now - this.emoAt) / 450; if (v < E.hops) tile.dy = -7 * Math.sin(Math.PI * (v % 1)); }
    // blink: 170ms, down 45% / up 55%, never while the eyes are arcs or shut
    const b = (now - this.blinkAt) / 170;
    const lid = b >= 0 && b < 1 && !E.shape ? (b < 0.45 ? lerp(1, 0.08, sway(b / 0.45)) : lerp(0.08, 1, sway((b - 0.45) / 0.55))) : 1;
    // the arc / closed shape swaps once the change is a third of the way in
    const shape = u < 0.33 && F.shape ? F.shape : (E.shape || 'open');
    const moving = u < 1 || (b >= 0 && b < 1) || (E.hops && (now - this.emoAt) / 450 < E.hops);
    return { pose: { look: this.gaze, blink: [lid, lid], shape, size: lerp(F.size ?? 1, held.size, k), tile }, held: { ...held, shape: E.shape }, moving };
  }
  draw(now, snap = false) {
    // attention: open the smile to watch a pointer that comes near; smile again once it's gone
    if (!snap && !rmq.matches) {
      const near = this.near(now);
      if (near && this.emo === REST) { this.watching = true; this.set('idle'); }
      else if (!near && this.watching && this.emo === 'idle') { this.watching = false; this.set(REST); }
    }
    const t = this.target(now);
    if (snap || rmq.matches) this.gaze = [...EMOTIONS[this.emo].look];
    else { const a = 1 - Math.exp(-16.7 / 90); this.gaze = [lerp(this.gaze[0], t[0], a), lerp(this.gaze[1], t[1], a)]; }
    const { pose, moving } = this.pose(snap ? now + 1e5 : now);
    const out = eyesMarkup(this.kind, pose), tf = tileTransform(pose.tile);
    if (out + tf !== this.last) { this.eyes.innerHTML = out; this.tile.setAttribute('transform', tf); this.last = out + tf; }
    return moving || Math.abs(this.gaze[0] - t[0]) + Math.abs(this.gaze[1] - t[1]) > 0.05;
  }
}

function tick(now) {
  raf = 0;
  let busy = false;
  for (const f of faces) if (f.draw(now)) busy = true;
  if (busy || now - pointerAt < 2400 || faces.some(f => f.watching)) raf = requestAnimationFrame(tick);
}
function wake() { if (!raf && !rmq.matches) raf = requestAnimationFrame(tick); }

addEventListener('pointermove', e => { pointer = [e.clientX, e.clientY]; pointerAt = performance.now(); wake(); }, { passive: true });
document.addEventListener('visibilitychange', wake);
rmq.addEventListener('change', () => faces.forEach(f => f.draw(performance.now(), true)));

/** Wire every face inside `root`. Logo marks opt in to emotions with data-bb-emote. */
export function animateFaces(root = document) {
  root.querySelectorAll('[data-bb-face]').forEach(g => {
    if (g.__bbFace) return;
    const host = g.closest('[data-bb-emote], [data-bb-wordmark], [data-bb-mark]');
    const emote = !!g.closest('[data-bb-emote]');
    const face = new Face(g, { follow: emote ? 1 : 0.7, emote, onEmotion: name => host?.dispatchEvent(new CustomEvent('bb:emotion', { detail: name })) });
    g.__bbFace = face; faces.push(face);
    if (emote) host.addEventListener('click', () => { face.set('celebrate'); setTimeout(() => { if (face.emo === 'celebrate') face.set(REST); }, 1500); });
  });
}
export const faceOf = el => el.querySelector('[data-bb-face]')?.__bbFace;
