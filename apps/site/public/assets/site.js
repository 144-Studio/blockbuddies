// Shared page chrome: theme (auto, light, dark), the wordmark, copy buttons, keyboard scrolling.
import { WORDMARKS } from './wordmark.js';
import { faceMarkup } from './face.js';
import { animateFaces } from './mark.js';

const KEY = 'bb-theme';
const media = matchMedia('(prefers-color-scheme: dark)');
export const scheme = () => document.documentElement.dataset.scheme === 'dark' ? 'dark' : 'light';

function apply(pref) {
  const s = pref === 'auto' ? (media.matches ? 'dark' : 'light') : pref;
  if (document.documentElement.dataset.scheme !== s) {
    document.documentElement.dataset.scheme = s;
    document.dispatchEvent(new CustomEvent('bb:scheme', { detail: s }));
  }
  const b = document.querySelector('.bb-theme'), next = { auto: 'light', light: 'dark', dark: 'auto' }[pref];
  if (b) { b.querySelector('[data-bb-theme]').textContent = pref; b.setAttribute('aria-label', `Theme: ${pref}. Switch to ${next}`); }
}
const pref = () => { try { return localStorage.getItem(KEY) || 'auto'; } catch { return 'auto'; } };
media.addEventListener('change', () => apply(pref()));

// Wordmarks and logo marks are inline SVG, so their faces can move. Each gets its own mask id.
let uid = 0;
document.querySelectorAll('[data-bb-wordmark]').forEach(el => {
  el.innerHTML = WORDMARKS[el.dataset.bbWordmark || 'a'].replaceAll('__ID__', `bbw${uid++}`);
  el.querySelector('svg').setAttribute('aria-hidden', 'true');
});
document.querySelectorAll('[data-bb-mark]').forEach(el => {
  el.innerHTML = `<svg viewBox="0 0 100 100" role="img" aria-label="${el.dataset.label || 'Block Buddies'}"><g data-bb-face="${el.dataset.bbMark || 'dot'}">${faceMarkup(`bbm${uid++}`, el.dataset.bbMark || 'dot')}</g></svg>`;
});
animateFaces();
document.querySelector('.bb-theme')?.addEventListener('click', () => {
  const order = ['auto', 'light', 'dark'], next = order[(order.indexOf(pref()) + 1) % 3];
  try { localStorage.setItem(KEY, next); } catch {}
  apply(next);
});
apply(pref());

// Copy buttons: <button class="bb-copy" data-copy="#id-of-pre">
document.addEventListener('click', async e => {
  const b = e.target.closest('.bb-copy[data-copy]'); // other buttons share the look
  if (!b) return;
  const src = document.querySelector(b.dataset.copy);
  try { await navigator.clipboard.writeText(src.textContent); b.textContent = 'copied'; }
  catch { b.textContent = 'select + copy'; }
  setTimeout(() => { b.textContent = 'copy'; }, 1400);
});

// A code block or table wider than its space scrolls sideways. While it does, it takes keyboard focus, so the arrow
// keys can scroll it. One that fits is left alone, so nobody tabs through boxes that don't scroll.
const boxes = document.querySelectorAll('pre.bb-code, .bb-table-wrap');
function markScroll(el) {
  if (el.scrollWidth > el.clientWidth) {
    el.tabIndex = 0;
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', `${el.matches('pre') ? 'Code' : 'Table'}, scrolls sideways`);
  } else for (const a of ['tabindex', 'role', 'aria-label']) el.removeAttribute(a);
}
const sizes = new ResizeObserver(list => list.forEach(e => markScroll(e.target)));
boxes.forEach(el => sizes.observe(el));   // also reports each box once at the start, and when a closed section opens
document.fonts.ready.then(() => boxes.forEach(markScroll));
