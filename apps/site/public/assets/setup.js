// /setup/<platform> pages and the "Get the files" kit on /buddy. Everything renders in the browser (kit.js).
//   [data-bb-name]       the name field (setup pages): redraws everything as you type, keeps ?name= in the URL
//   [data-bb-crop]       the hero: this buddy in the platform's real crop (circle | squircle | square)
//   [data-bb-files] li   one row per file: a preview in its crop, the file name, a Download button
//   [data-bb-kit=full]   /buddy: every crop at every size, plus tile.svg
//   [data-bb-spec]       the "For agents" block; the default buddy's name, slug and hash are swapped for this one's
// v1.3: for a buddy with hosted files (the prebuilt names in prebuilt.js), file rows and specs also print the
// /r/ URL. Any other name stays download-only: no /r/ URL is ever shown for a file that isn't deployed.
import { buddy, download, preview, paint, parseFile, human, SIZES, VARIANTS, ground } from './kit.js';
import { hosted } from './prebuilt.js';
import { animate } from './anim-ui.js';   // v1.6: the animated loops ([data-bb-anim])
import { dlFace, dlText, dlSay } from './dl-face.js';
import { check as checkName } from '../vendor/name.mjs';
// v1.7.2: a typed name the card's check() refuses or blocks is never echoed: not in file names, the kit or the agent text
const named = raw => { const b = buddy(raw); if (!b) return b; const c = checkName(String(raw).trim());
  return c.ok && !c.blocked ? b : { ...b, name: 'Unnamed buddy', slug: 'buddy-' + b.hash.replace(/^0x/, '').slice(0, 8), refused: true }; };   // v1.6.1: the icon-only button on phones

const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
const DEFAULT = 'Brass Otto';
const params = new URLSearchParams(location.search);
const field = $('[data-bb-name]');
let cur = null;

async function initial() {
  const fixed = $('meta[name="bb-name"]')?.content;
  if (fixed) return buddy(fixed);
  if (params.get('name')) return named(params.get('name')) || buddy(DEFAULT);
  if (field || !$('[data-bb-kit]')) return buddy(DEFAULT);   // a setup page
  // /buddy?id=<token | hash> (or no id: token 0), resolved exactly as the portrait does
  const { resolve, g } = await import('./buddies.js');
  const hit = resolve(params.get('id') ?? '0');
  if (!hit) return null;
  const b = buddy(hit.name);
  // a bare hash has no name of its own: draw that hash, and name its files by the nickname it shows
  return b && b.hash === hit.hash ? b : { name: hit.name, slug: b?.slug || 'buddy', hash: hit.hash, g: g(hit.hash) };
}

const CROP_SIZE = { hero: 208, row: 44 };
function crops(b) {
  for (const el of $$('[data-bb-crop]')) {
    const cssPx = el.dataset.size ? +el.dataset.size : CROP_SIZE[el.dataset.role] || 96;
    el.replaceChildren(preview(b.g, el.dataset.variant || 'pad', cssPx));
  }
  // v1.4.1: the Teams outline icon at its real 32 px, shown at 4× (CSS, pixelated) so every pixel can be seen
  for (const el of $$('[data-bb-mono]')) { const c = paint(b.g, 'mono', 32); c.setAttribute('aria-hidden', 'true'); el.replaceChildren(c); }
}

function fileRows(b) {
  for (const li of $$('[data-bb-files] [data-file]')) {
    const f = li.dataset.file, p = parseFile(f);
    let pv = $('.bb-file__pv', li), name = $('[data-fname]', li), btn = $('.bb-dl', li);
    if (!btn) {
      pv = Object.assign(document.createElement('span'), { className: `bb-file__pv bb-file__pv--${p.variant}` });
      li.prepend(pv);
      btn = dlFace(Object.assign(document.createElement('button'), { type: 'button', className: 'bb-dl' }));
      li.append(btn);
    }
    pv.replaceChildren(preview(b.g, p.variant, 44));
    if (name) name.textContent = `${b.slug}-${f}`;
    // the hosted copy, when this buddy has one: a plain, selectable URL under the file name
    const url = hosted(b.hash, f), txt = $('.bb-file__txt', li);
    let u = $('.bb-file__url', li);
    if (url && txt && !u) { u = Object.assign(document.createElement('span'), { className: 'bb-file__url bb-mono' }); txt.append(u); }
    if (u) { u.hidden = !url; u.textContent = url ? `Hosted: ${url}` : ''; }
    btn.dataset.file = f;
    btn.setAttribute('aria-label', `Download ${b.slug}-${f}, ${human(f)}`);
  }
}

function fullKit(b) {
  const kit = $('[data-bb-kit="full"]');
  if (!kit) return;
  for (const v of VARIANTS) {
    const card = $(`[data-variant-card="${v}"]`, kit);
    if (!card) continue;
    $('.bb-kit__pv', card).replaceChildren(preview(b.g, v, 112));
    const sizes = $('.bb-kit__sizes', card);
    if (!sizes.children.length) {
      const files = [...(v === 'tile' ? ['tile.svg'] : []), ...SIZES[v].map(s => `${v}-${s}.png`), ...(v === 'pad' ? ['pad-800.jpg'] : [])];
      for (const f of files) {
        const btn = Object.assign(document.createElement('button'), { type: 'button', className: 'bb-dl bb-dl--size' });
        const p = parseFile(f);
        btn.textContent = p.ext === 'svg' ? 'SVG' : p.ext === 'jpg' ? `${p.size} JPG` : String(p.size);
        btn.dataset.file = f;
        sizes.append(btn);
      }
    }
    for (const btn of $$('.bb-dl', sizes)) btn.setAttribute('aria-label', `Download ${b.slug}-${btn.dataset.file}, ${human(btn.dataset.file)}`);
  }
}

// v1.4: the ground colour as #rrggbb, for hosts that take a hex colour (GitHub's badge background)
const hex = g => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = ground(g); c.fillRect(0, 0, 1, 1); return '#' + [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join(''); };

// …and as r;g;b, for a 24-bit ANSI colour (a terminal statusline)
const rgb = g => hex(g).slice(1).match(/../g).map(h => parseInt(h, 16)).join(';');

function spec(b) {
  for (const pre of $$('[data-bb-spec]')) {
    pre.__tpl ??= pre.textContent;
    const d = buddy(DEFAULT);
    let t = pre.__tpl.replaceAll(d.hash, b.hash).replaceAll(d.slug, b.slug).replaceAll(d.name, b.name).replaceAll(hex(d.g), hex(b.g)).replaceAll(rgb(d.g), rgb(b.g));
    // hosted files: the placeholder domain becomes the real URL, and a url: line follows the file: line
    t = t.replace(new RegExp(`https://YOUR-DOMAIN/${b.slug}-([\\w.-]+)`, 'g'), (m, f) => hosted(b.hash, f) || m);
    t = t.replace(new RegExp(`^(file: +)${b.slug}-([\\w.-]+)$`, 'm'), (m, k, f) => hosted(b.hash, f) ? `${m}\nurl:      ${hosted(b.hash, f)}` : m);
    if (/^host: /m.test(t) && hosted(b.hash, 'pad-512.png')) t = t.replace(/^(host: .*)$/m, `$1\nhosted:   ${hosted(b.hash, 'pad-512.png').replace('pad-512.png', '<file>')} (this name is prebuilt; the files never change)`);
    pre.textContent = t;
  }
}

// a prebuilt name: say once, under "For agents", that its files are already hosted (and never change)
function hostedNote(b) {
  const sec = $('.bb-agents'), url = hosted(b.hash, 'pad-512.png');
  if (!sec) return;
  let n = $('.bb-hosted', sec);
  if (url && !n) { n = Object.assign(document.createElement('p'), { className: 'bb-note bb-note--small bb-hosted' }); $('.bb-intro', sec)?.after(n); }
  if (n) { n.hidden = !url; n.textContent = url ? `${b.name} is prebuilt, so its files are already hosted on blockbuddies.io and never change. The URLs below work as they are; any other name, download the files and host them yourself.` : ''; }
}

function words(b) {
  for (const el of $$('[data-bb-buddyname]')) el.textContent = b.name;
  for (const el of $$('[data-bb-ground]')) el.textContent = ground(b.g);
  for (const el of $$('[data-bb-hex]')) el.textContent = hex(b.g);
  // other setup pages keep this buddy
  for (const a of $$('a[href^="/setup/"]')) {
    const u = new URL(a.getAttribute('href'), location.origin);
    if (b.name === DEFAULT || b.refused) u.searchParams.delete('name'); else u.searchParams.set('name', b.name);
    a.setAttribute('href', u.pathname + u.search);
  }
}

function show(b) {
  if (!b) return;
  cur = b;
  crops(b); fileRows(b); fullKit(b); spec(b); hostedNote(b); words(b); animate(b);
}

document.addEventListener('click', e => {
  const btn = e.target.closest('.bb-dl');
  if (!btn || !cur || btn.dataset.busy || btn.tagName === 'A' || btn.dataset.animFile) return;   // v1.6: anim-ui.js handles its own
  // never disabled: a disabled button drops keyboard focus. The label says what happened, then comes back.
  btn.dataset.busy = '1';
  const label = dlText(btn);
  try { download(cur, btn.dataset.file); dlSay(btn, 'Saved', 'saved'); }
  catch { dlSay(btn, 'Try again', 'error'); }
  setTimeout(() => { dlSay(btn, label); delete btn.dataset.busy; }, 1200);
});

if (field) {
  let t = 0;
  field.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(() => {
      const b = named(field.value) || buddy(DEFAULT);
      show(b);
      const u = new URL(location.href);
      if (field.value.trim()) u.searchParams.set('name', b.refused ? field.value.trim() : b.name); else u.searchParams.delete('name');
      history.replaceState(null, '', u.pathname + u.search + u.hash);
    }, 120);
  });
  $('form[data-bb-nameform]')?.addEventListener('submit', e => e.preventDefault());
}

const first = await initial();
if (field && first && params.get('name')) field.value = first.name;
show(first);
