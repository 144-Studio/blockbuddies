// The buddy engine for the site. Every buddy is drawn live by the frozen renderer (vendor/).
// A tile renders to SVG once; only tiles that are animating re-render, at most `max` at once.
import { genome, normalizeHash, traits, traitLine, FEATURES, hashFromId } from '../vendor/genome.js';
import { render as draw, pose, STATES, MOODS, EVENTS, RENDERER_VERSION } from '../vendor/render.js';
import { nickname, nicknameForId, nameHash, display, normalize, NAMES_VERSION_LABEL } from '../vendor/names.js';
import { TESTNET } from '../data/data.js';
import { PAGES } from '../data/pages.js';
import { scheme } from './site.js';
import { put, clean } from './csp.js';

// Names v1 are frozen: an id gives a nickname, and the nickname is the seed (never the display name).
export const nicknameFor = nickname, hashFromName = nameHash, displayName = display, normalizeName = normalize;
export { nicknameForId, NAMES_VERSION_LABEL, put };
/** The crowd: the i-th generated name (a nickname from a fixed id, so the crowd never reshuffles). */
export const nthName = i => nickname(hashFromId(`blockbuddies.io/crowd/${i}`));
/** The renderer's markup, CSP-clean (see csp.js). Use put(el, …) to write it, so a print's blink keeps its phase. */
export const render = (gen, opts) => clean(draw(gen, opts)).html;
export const renderRaw = draw;

export { genome, traits, traitLine, hashFromId, STATES, MOODS, EVENTS, RENDERER_VERSION, TESTNET };
/** Where a buddy lives: its static page (/b/<slug>, with its own unfurl card) if it has one, else the query page. */
export const slug = n => normalize(n).replace(/ /g, '-');
export const hrefFor = (name, token = null) => PAGES[slug(name)] ? `/b/${slug(name)}` : token != null ? `/buddy?id=${token}` : `/buddy?name=${encodeURIComponent(display(name))}`;

const rmq = matchMedia('(prefers-reduced-motion: reduce)');
export const reduced = () => rmq.matches;

/** The expression sheet order: 7 states, 3 moods, 1 event. */
export const EXPRESSIONS = [
  ...STATES.map(s => ({ key: s, kind: 'state', expr: { state: s } })),
  ...MOODS.map(m => ({ key: m, kind: 'mood', expr: { mood: m } })),
  ...EVENTS.map(e => ({ key: e, kind: 'event', expr: { event: e } })),
];
export const exprKey = x => x.event || (x.state && x.state !== 'idle' ? x.state : x.mood) || 'idle';

/**
 * Renderer 1.10 mouths, held still. A resting speaking tile is the speaking still: the closed personality line
 * (a one-space utterance, long over by t, rests on it). Under reduced motion it holds one half-open shape instead
 * (designer sign-off): v1.6, the renderer's own speech { hold: 'half' } (bb-render 1.10.2), no seed search.
 */
export const speakStill = (gen, size, still = reduced()) => (still ? { speech: { hold: 'half' } } : { speech: { text: ' ' } });

const cache = new Map();
export function g(hash) { if (!cache.has(hash)) cache.set(hash, genome(hash)); return cache.get(hash); }

/** `id` is a testnet token number (0-16) or a hash. Anything else is null: raw agent ids never go in URLs. */
export function resolve(id) {
  if (id == null || id === '') return null;
  const s = String(id).trim();
  if (/^\d{1,3}$/.test(s)) return TESTNET.tokens.find(t => t.token === +s) || null;
  try {
    const hash = normalizeHash(s);
    // a bare hash has no name of its own: it shows the nickname that hash would give an agent
    return TESTNET.tokens.find(t => t.hash === hash) || { hash, token: null, kind: 'face', name: nickname(hash) };
  } catch { return null; }
}
/** A name is a seed: any name has a buddy. */
export function resolveName(name) {
  if (!normalizeName(name || '')) return null;
  const t = TESTNET.tokens.find(x => normalizeName(x.name) === normalizeName(name));
  return t || { hash: hashFromName(name), token: null, kind: 'name', name: displayName(name) };
}

/** Trait table split by layer: avatar traits travel with the face; art traits exist only in the print. */
export function traitGroups(gen) {
  const all = traits(gen), artNames = new Set(FEATURES.filter(f => f.layer === 'art' && f.trait).map(f => f.trait));
  const avatar = [], art = [];
  for (const [k, v] of Object.entries(all)) (artNames.has(k) ? art : avatar).push([k, v]);
  return { avatar, art };
}

/* ---------------------------------------------------------------- tiles */

const tiles = new Set();
export class Tile {
  constructor(el, hash, { size = 36, list = false, rest = {}, label = null } = {}) {
    Object.assign(this, { el, hash, size, list, rest, label, gen: g(hash) });
    el.classList.add('bb-buddy');
    if (!el.dataset.fluid) el.style.width = el.style.height = `${size}px`;   // CSSOM, not an attribute: CSP-safe
    tiles.add(this);
    this.paint();
  }
  opts(extra = {}) {
    return { size: this.size, list: this.list, scheme: scheme(), motion: reduced() ? 'still' : 'full', ...this.rest, ...extra };
  }
  paint(extra = {}) {
    // A resting tile is drawn at a settled moment (gestures done, no blink caught mid-way), so held poses
    // like curious's tilt show. Animations pass their own t.
    if (extra.t === undefined) {
      extra = { motion: reduced() ? 'still' : 'active-only', ...extra, t: 2000 };
      if ((extra.state || this.rest.state) === 'speaking' && !(extra.event || this.rest.event)) extra = { ...extra, ...speakStill(this.gen, this.size) };
    }
    if (this.toy) return;   // a toy is up on this element: it paints itself
    put(this.el, draw(this.gen, this.opts(extra)));
    if (this.label) this.el.firstChild.setAttribute('aria-label', this.label);
  }
}
document.addEventListener('bb:scheme', () => tiles.forEach(t => (stage.active.has(t) ? null : t.paint())));
rmq.addEventListener('change', () => { stage.stopAll(); tiles.forEach(t => t.paint()); });

/* ---------------------------------------------------------------- the stage: one rAF loop for everything */

export const stage = {
  max: 8,
  active: new Map(),   // tile -> anim
  tickers: new Set(),  // fn(now) called each frame while running
  raf: 0,
  /**
   * Play an animation on a tile. anim: { opts, t0 = 0, dur = Infinity, end, priority }.
   * Ambient plays are refused at the budget; priority plays (hover, focus) evict the oldest ambient one.
   */
  play(tile, anim) {
    if (reduced()) { tile.paint({ ...(anim.end || anim.opts) }); anim.done?.(); return false; }
    if (!this.active.has(tile) && this.active.size >= this.max) {
      if (!anim.priority) return false;
      const victim = [...this.active].find(([, a]) => !a.priority);
      if (!victim) return false;
      this.finish(victim[0], victim[1]);
    }
    const prev = this.active.get(tile);
    if (prev && prev !== anim) { this.active.delete(tile); prev.done?.(); }
    anim.start = performance.now();
    this.active.set(tile, anim);
    this.wake();
    return true;
  },
  finish(tile, a) {
    this.active.delete(tile);
    tile.paint({ ...(a.end || a.opts), ...(a.endT != null ? { t: a.endT } : {}) });
    a.done?.();
  },
  stop(tile) { const a = this.active.get(tile); if (a) this.finish(tile, a); },
  stopAll() { for (const [t, a] of [...this.active]) this.finish(t, a); },
  wake() { if (!this.raf) this.raf = requestAnimationFrame(n => this.tick(n)); },
  tick(now) {
    this.raf = 0;
    if (document.hidden) { this.raf = 0; return; }
    for (const fn of this.tickers) fn(now);
    for (const [tile, a] of this.active) {
      const el = now - a.start;
      if (el >= a.dur) { this.finish(tile, a); continue; }
      tile.paint({ ...a.opts, t: (a.t0 || 0) + el });
    }
    if (this.active.size || this.tickers.size) this.wake();
  },
};
document.addEventListener('visibilitychange', () => { if (!document.hidden) stage.wake(); });

/** Interaction: hovering or focusing a tile plays its current expression engaged (loops run), from rest. */
export function engageOn(target, tile, getExpr = () => tile.rest) {
  const on = () => stage.play(tile, { opts: { ...getExpr(), hover: true, focus: true }, priority: true, end: getExpr() });
  const off = () => stage.stop(tile);
  target.addEventListener('pointerenter', on);
  target.addEventListener('pointerleave', off);
  target.addEventListener('focus', on);
  target.addEventListener('blur', off);
}

/**
 * When does this buddy's renderer blink next? Scans the real pose() for the blink after local time `from`.
 * Returns the local time the eyes start closing, or null. (No re-implementation: the renderer decides.)
 */
export function nextBlink(gen, size, from, horizon = 12000) {
  for (let t = from; t < from + horizon; t += 24) {
    const b = pose(gen, { size, list: true, t }).pose.blinkY;
    if (b && (b[0] < 1 || b[1] < 1)) return Math.max(from, t - 24);
  }
  return null;
}

/** A tiny seeded PRNG for page choreography (which buddy acts next). Not the genome. */
export function prng(seed = 144) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export const short = h => `${h.slice(0, 6)}…${h.slice(-4)}`;
export const no = n => `No. ${String(n).padStart(4, '0')}`;
export const RENDERER = RENDERER_VERSION;
