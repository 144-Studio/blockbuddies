// v1.6.1: a download button's face. The visible word ("Download", "Saved"…) sits in .bb-dl__t; on phones (≤600px) the
// word hides and a 44 × 44 icon shows instead: a down arrow, a check once saved. The icons are inline SVG built with
// presentation attributes only (the CSP has no style-src for attributes, and nothing goes through innerHTML). The
// button's aria-label (set by its owner) names the file, so the icon-only button still says what it downloads.
const NS = 'http://www.w3.org/2000/svg';
const ICON = { arrow: 'M10 3.5v9.5M5.5 9 10 13.5 14.5 9M4.5 16.5h11', check: 'M5 10.5l3.25 3.25L15 7' };
const svg = (k) => {
  const s = document.createElementNS(NS, 'svg');
  for (const [a, v] of Object.entries({ class: `bb-dl__i bb-dl__i--${k}`, viewBox: '0 0 20 20', width: '20', height: '20', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' })) s.setAttribute(a, v);
  const p = document.createElementNS(NS, 'path'); p.setAttribute('d', ICON[k]); s.append(p);
  return s;
};
/** Give a .bb-dl (button or link) its word and its icons, once. */
export function dlFace(btn, text = 'Download') {
  if (!btn.querySelector('.bb-dl__t')) btn.replaceChildren(svg('arrow'), svg('check'), Object.assign(document.createElement('span'), { className: 'bb-dl__t', textContent: text }));
  return btn;
}
/** The word now showing. */
export const dlText = btn => (btn.querySelector('.bb-dl__t') || btn).textContent;
/** Show a word and a state: '' (ready), 'busy', 'saved' or 'error'. */
export function dlSay(btn, text, state = '') {
  const t = btn.querySelector('.bb-dl__t');
  if (t) t.textContent = text; else btn.textContent = text;
  if (state) btn.dataset.state = state; else delete btn.dataset.state;
}
