// v1.6.2: Share this buddy, on /b/<slug> and /buddy. No inline script, no innerHTML: the row and its icons are built
// with createElement / createElementNS.
// Mount point: a `.bb-act` row (data-bb-act) inserted right after the name block's `.bb-hash`. Other actions (v1.7's
// claim) append to that same row. Self-contained: this module + the share.css block; reuse with
// mountShare(row, shareTarget()).
// The name only reaches the shared text and URL through safeName (assets/prompt.js, the any-name card's check(), at most
// 3 words): the same filter as the copy prompts. A name the filter refuses, or would change, gets no Share button, so
// a share never names a different buddy from the one on the page. Nothing typed reaches a URL raw.
// URL: https://blockbuddies.io/b/<slug> for a buddy with a static page (data/pages.js), else /buddy?name=<filtered>;
// a bare hash (whose nickname isn't its seed) shares /buddy?id=<0x hash>.
// Phones (a coarse pointer with navigator.share) get the system sheet; everything else gets a small popover with
// Copy link and Post on X. Esc closes it and returns focus to the button.
import { resolve, resolveName, normalizeName, slug } from './buddies.js';
import { PAGES } from '../data/pages.js';
import { safeName } from './prompt.js';

const ORIGIN = 'https://blockbuddies.io';
const NS = 'http://www.w3.org/2000/svg';
const $ = s => document.querySelector(s);

/** What this page shares: { name, url } or null (no buddy, or a name the filter won't pass as it is). */
export function shareTarget(params = new URLSearchParams(location.search), fixed = $('meta[name="bb-name"]')?.content) {
  const raw = fixed ?? (params.has('name') ? params.get('name') : null);
  const hit = raw != null ? resolveName(raw) : resolve(params.get('id') ?? '0');
  if (!hit) return null;
  const said = raw ?? hit.name, name = safeName(said);
  if (normalizeName(name) !== normalizeName(said)) return null;   // refused, blocked, too long, or changed by the filter
  // a bare hash first: its nickname names another buddy, so its link carries the hash
  if (hit.kind === 'face') return /^0x[0-9a-f]{64}$/.test(hit.hash) ? { name, url: `${ORIGIN}/buddy?id=${hit.hash}` } : null;
  const s = slug(name);
  if (PAGES[s]) return { name, url: `${ORIGIN}/b/${s}` };
  return { name, url: `${ORIGIN}/buddy?name=${encodeURIComponent(name)}` };
}

export const shareText = name => `Meet my agent's buddy, ${name}.`;
export const xIntent = ({ name, url }) =>
  `https://x.com/intent/post?text=${encodeURIComponent(shareText(name))}&url=${encodeURIComponent(url)}`;

/* icons: 20px, 1.75 stroke, round caps, currentColor */
function icon(paths) {
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 20 20', width: '20', height: '20', fill: 'none', stroke: 'currentColor',
    'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false', class: 'bb-share__i' })) svg.setAttribute(k, v);
  for (const d of paths) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); svg.append(p); }
  return svg;
}
const SHARE = ['M10 12.5V3', 'M6.5 6.5 10 3l3.5 3.5', 'M6 9.5H5a1.5 1.5 0 0 0-1.5 1.5v4.5A1.5 1.5 0 0 0 5 17h10a1.5 1.5 0 0 0 1.5-1.5V11A1.5 1.5 0 0 0 15 9.5h-1'];
const LINK = ['M8.5 11.5a3.25 3.25 0 0 0 4.6 0l2.4-2.4a3.25 3.25 0 0 0-4.6-4.6l-.9.9', 'M11.5 8.5a3.25 3.25 0 0 0-4.6 0l-2.4 2.4a3.25 3.25 0 0 0 4.6 4.6l.9-.9'];
const CHECK = ['M4.5 10.5 8 14l7.5-8'];
const OUT = ['M6.5 13.5 14 6', 'M8 6h6v6'];   // opens a new tab (not an x, which reads as close)
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

/** Put a Share button for target ({ name, url } from shareTarget) into row. No target, no button. */
export function mountShare(row, target) {
  if (!row || !target) return null;
  const wrap = el('div', 'bb-share');
  {
    const btn = el('button', 'bb-share__btn'); btn.type = 'button';
    btn.append(icon(SHARE), el('span', null, 'Share'));
    btn.setAttribute('aria-label', `Share ${target.name}`);
    btn.dataset.bbShare = target.url;
    const pop = el('div', 'bb-share__pop'); pop.id = 'bb-share-pop'; pop.hidden = true;
    pop.setAttribute('role', 'group'); pop.setAttribute('aria-label', `Share ${target.name}`);
    btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-controls', pop.id);

    const copyBtn = el('button', 'bb-share__item'); copyBtn.type = 'button'; copyBtn.dataset.bbShareCopy = '';
    const copyLabel = el('span', null, 'Copy link'), linkI = icon(LINK), checkI = icon(CHECK); checkI.classList.add('bb-share__i--ok');
    copyBtn.append(linkI, checkI, copyLabel);
    const x = el('a', 'bb-share__item'); x.href = xIntent(target); x.target = '_blank'; x.rel = 'noopener noreferrer'; x.dataset.bbShareX = '';
    x.append(icon(OUT), el('span', null, 'Post on X'));
    const fallback = el('p', 'bb-share__url bb-mono', target.url); fallback.hidden = true;
    pop.append(copyBtn, x, fallback);
    const live = el('span', 'bb-share__live'); live.setAttribute('aria-live', 'polite'); live.dataset.bbShareLive = '';
    wrap.append(btn, pop, live);

    const items = () => [copyBtn, x];
    const open = () => { pop.hidden = false; btn.setAttribute('aria-expanded', 'true'); copyBtn.focus(); };
    const close = (refocus = true) => {
      if (pop.hidden) return;
      pop.hidden = true; btn.setAttribute('aria-expanded', 'false');
      if (refocus) btn.focus();
    };
    const native = () => navigator.share && matchMedia('(pointer: coarse)').matches;
    btn.addEventListener('click', async () => {
      if (native()) {
        try { await navigator.share({ title: `${target.name} · Block Buddies`, text: shareText(target.name), url: target.url }); return; }
        catch (e) { if (e?.name === 'AbortError') return; }   // anything else: fall through to the popover
      }
      pop.hidden ? open() : close();
    });
    wrap.addEventListener('keydown', e => {
      if (pop.hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const list = items(), i = list.indexOf(document.activeElement);
        if (i < 0) return;
        e.preventDefault(); list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length].focus();
      }
    });
    // Tab out of it, or click anywhere else: it closes, and focus stays where it went
    wrap.addEventListener('focusout', e => { if (e.relatedTarget && !wrap.contains(e.relatedTarget)) close(false); });
    document.addEventListener('pointerdown', e => { if (!wrap.contains(e.target)) close(false); });
    x.addEventListener('click', () => close(false));

    let back = 0;
    copyBtn.addEventListener('click', async () => {
      let ok = false;
      try { await navigator.clipboard.writeText(target.url); ok = true; } catch {}
      clearTimeout(back);
      copyBtn.dataset.state = ok ? 'copied' : 'failed';
      copyLabel.textContent = ok ? 'Copied' : 'Select and copy';
      live.textContent = ok ? 'Link copied.' : 'Couldn’t copy. The link is shown; select and copy it.';
      if (!ok) {
        fallback.hidden = false;
        const r = document.createRange(); r.selectNodeContents(fallback);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      }
      back = setTimeout(() => { delete copyBtn.dataset.state; copyLabel.textContent = 'Copy link'; live.textContent = ''; }, 1500);
    });
    row.append(wrap);
  }
  return wrap;
}

/** The action row under the name block (made once; v1.7 adds to it). */
export function actionRow() {
  const hash = $('.bb-portrait .bb-hash');
  if (!hash) return null;
  let row = $('[data-bb-act]');
  if (!row) { row = el('div', 'bb-act'); row.dataset.bbAct = ''; hash.after(row); }
  return row;
}

if (typeof document !== 'undefined' && $('.bb-portrait')) { const t = shareTarget(); if (t) mountShare(actionRow(), t); }
