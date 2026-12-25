// v1.6: animated loops on the page. Every [data-bb-anim] block (the kit on /b/ and /buddy, the setup pages' slots)
// gets a mode picker, a preview and its files.
//   data-anim-files="all" | "pad-<mode>-128.gif tile-<mode>-512.webm …"   which files this block offers (<mode> = the picked mode)
//   data-anim-mode="idle"                                                 the mode it opens on
// Prebuilt names: every file is a plain link to /r/1.9.0 (and the hosted URL is shown). Any other name: the browser kit
// makes the GIFs and WebPs on this device (anim-worker.js); MP4 and the Telegram sticker are prebuilt names only, and the
// block says so. The preview is a <picture> whose reduced-motion source is the still (frame 0); it plays only while in
// view, and at most 8 play at once on a page (the wall's cap).
// v1.6.1: a block marked data-anim-slack (Slack, Dots) offers the Slack-safe speaking GIF for prebuilt names
// (/r/1.9.1/…/pad-speaking-128.gif, ≤50 frames); any other name gets the same 50-frame cut made here (the worker's
// slack: file, vendor/anim-slack.js). On phones every row is compact (dl-face.js, dl-face.css).
import { MODES, ANIM_FILES, parseAnim } from './anim-kit.js';
import { animPath, speakPath, slackPath, isPrebuilt, ORIGIN } from './prebuilt-anim.js';
import { hosted } from './prebuilt.js';
import { dlFace, dlText, dlSay } from './dl-face.js';

const LABEL = { 'needs-you': 'needs you' };
const MAX_PLAYING = 8;
const $ = (s, el = document) => el.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

/* ---------------------------------------------------------------- the worker: one, shared; results cached per file */
let worker = null, seq = 0;
const waiting = new Map(), made = new Map();
function make(hash, file) {
  const k = `${hash}/${file}`;
  if (made.has(k)) return made.get(k);
  worker ??= new Worker(new URL('./anim-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage ??= ({ data }) => { const w = waiting.get(data.id); if (!w) return; waiting.delete(data.id); data.error ? w.reject(new Error(data.error)) : w.resolve(data.bytes); };
  const p = new Promise((resolve, reject) => { const id = ++seq; waiting.set(id, { resolve, reject }); worker.postMessage({ id, hash, file }); });
  made.set(k, p);
  p.catch(() => made.delete(k));
  if (made.size > 40) made.delete(made.keys().next().value);
  return p;
}
const TYPE = { gif: 'image/gif', webp: 'image/webp', png: 'image/png' };
// img-src is 'self' data: (no blob:), so a preview made here is a data: URL
const dataURL = (bytes, type) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return `data:${type};base64,${btoa(s)}`; };

/* ---------------------------------------------------------------- playback: in view only, at most 8 at once */
const playing = new Set(), inView = new Set();
const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver(es => { for (const e of es) (e.isIntersecting ? inView.add(e.target) : inView.delete(e.target)); schedule(); }, { rootMargin: '80px' }) : null;
function schedule() {
  for (const img of [...playing]) if (!inView.has(img) || !img.isConnected) { playing.delete(img); if (img.isConnected) img.src = img.dataset.still; }
  for (const img of inView) {
    if (playing.size >= MAX_PLAYING) break;
    if (!playing.has(img) && img.dataset.anim) { playing.add(img); img.src = img.dataset.anim; }
  }
}
function watch(img) { if (io) io.observe(img); else { inView.add(img); schedule(); } }
const set = (img, still, anim) => {
  img.dataset.still = still; img.dataset.anim = anim || '';
  img.closest('picture').querySelector('source').srcset = still;
  img.src = playing.has(img) && anim ? anim : still;
  if (playing.has(img) && !anim) playing.delete(img);
  schedule();
};

/* ---------------------------------------------------------------- one block */
const stillPath = (hash, mode) => {
  if (mode === 'speaking') return speakPath(hash, 'pad-speaking-256.png');   // 1.10: the closed line
  const u = hosted(hash, mode === 'idle' ? 'pad-256.png' : `pad-${mode}-256.png`);
  return u ? u.replace(ORIGIN, '') : null;
};
const EXT = { gif: 'GIF', webp: 'WebP', mp4: 'MP4', webm: 'WebM' };
const human = f => { const p = parseAnim(f); return `${p.size} × ${p.size} ${EXT[p.ext]}${p.variant === 'tile' ? ', transparent corners' : ''}, 3 s loop`; };
// a Slack block's hosted file: the 1.9.1 cut where there is one (speaking), else /r/1.9.0
const hostedAnim = (box, hash, f) => ('animSlack' in box.dataset && slackPath(hash, f)) || animPath(hash, f);
// …and the kit's: the 50-frame cut, made in the worker
const SLACK_KIT = new Set(['pad-speaking-128.gif']);
const kitFile = (box, f) => ('animSlack' in box.dataset && SLACK_KIT.has(f) ? `slack:${f}` : f);

function build(box) {
  const pv = $('.bb-anim__pv', box) || box.prepend(el('span', { className: 'bb-anim__pv' })) || $('.bb-anim__pv', box);
  pv.setAttribute('aria-hidden', 'true');
  const img = el('img', { className: 'bb-anim__img', alt: '', width: 96, height: 96, decoding: 'async' });
  pv.replaceChildren(el('picture', {}, el('source', { media: '(prefers-reduced-motion: reduce)' }), img));
  const sel = el('select', { className: 'bb-field bb-anim__select' }, ...MODES.map(m => el('option', { value: m, textContent: LABEL[m] || m })));
  sel.value = MODES.includes(box.dataset.animMode) ? box.dataset.animMode : 'idle';
  const id = `bb-anim-${Math.random().toString(36).slice(2, 8)}`;
  sel.id = id;
  const pick = el('div', { className: 'bb-anim__pick' }, el('label', { htmlFor: id, textContent: 'Mode' }), sel);
  const list = el('ul', { className: 'bb-anim__files' }), host = el('p', { className: 'bb-anim__host bb-file__spec', hidden: true });
  const live = el('span', { className: 'bb-sr', role: 'status' });
  const txt = $('.bb-anim__txt', box);
  (txt || box).after(el('div', { className: 'bb-anim__ctl' }, pick, list, host, live));
  box.dataset.ready = '';
  const ui = { img, sel, list, host, live, b: null, n: 0 };
  sel.addEventListener('change', () => update(box, ui));
  watch(img);
  return ui;
}

function rows(box, ui, b, mode) {
  const pre = isPrebuilt(b.hash), spec = box.dataset.animFiles || 'all';
  const meta = new Map(ANIM_FILES(mode).map(x => [x.file, x]));
  const files = spec === 'all' ? [...meta.keys()] : spec.split(/\s+/).filter(Boolean).map(p => p.replaceAll('<mode>', mode));
  ui.list.replaceChildren(...files.map(f => {
    const m = meta.get(f) || { label: f, kit: /\.(gif|webp)$/.test(f) }, path = pre ? hostedAnim(box, b.hash, f) : null;
    const slack = path ? path.startsWith('/r/1.9.1/') : kitFile(box, f) !== f;
    const spec = slack ? `${human(f)}, 50 frames` : human(f);
    const name = `${b.slug}-${f}`, txt = el('span', { className: 'bb-anim__ftxt' }, el('b', { textContent: m.label }), el('span', { className: 'bb-mono', textContent: name }), el('span', { className: 'bb-file__spec', textContent: spec }));
    let act;
    if (path) {
      act = dlFace(el('a', { className: 'bb-dl', href: path, download: name }));
      act.setAttribute('aria-label', `Download ${name}, ${spec}`);
    } else if (m.kit) {
      act = dlFace(el('button', { type: 'button', className: 'bb-dl' }));
      act.dataset.animFile = kitFile(box, f);
      act.setAttribute('aria-label', `Make and download ${name}, ${human(f)}`);
    } else act = el('span', { className: 'bb-anim__na', textContent: 'Prebuilt names only for now' });
    return el('li', { className: 'bb-anim__file' }, txt, act);
  }));
}

async function update(box, ui, b = ui.b) {
  if (!b) return;
  ui.b = b;
  const mode = ui.sel.value, n = ++ui.n, pre = isPrebuilt(b.hash);
  rows(box, ui, b, mode);
  box.dataset.prebuilt = pre ? '1' : '0';
  // prebuilt: say once where the files live (they never change), instead of a URL on every row
  ui.host.hidden = !pre;
  const ver = 'animSlack' in box.dataset && [...ui.list.querySelectorAll('a.bb-dl')].some(a => a.getAttribute('href').startsWith('/r/1.9.1/')) ? '1.9.1' : '1.9.0';
  if (pre) ui.host.replaceChildren('Hosted, and never change: ', el('span', { className: 'bb-mono', textContent: `${ORIGIN}/r/${ver}/av/${b.hash}/<file>` }));
  if (pre) { set(ui.img, stillPath(b.hash, mode), animPath(b.hash, `pad-${mode}-256.gif`)); return; }
  // any other name: frame 0 as the still first, then the loop, both made here
  try {
    const still = await make(b.hash, `still:pad-${mode}-256.png`);
    if (n !== ui.n) return;
    set(ui.img, dataURL(still, TYPE.png), '');
    const gif = await make(b.hash, `pad-${mode}-256.gif`);
    if (n !== ui.n) return;
    set(ui.img, ui.img.dataset.still, dataURL(gif, TYPE.gif));
  } catch { /* the preview stays as it was; downloads say so if they fail */ }
}

/** Fill or refresh every animated block on the page for buddy b ({ name, slug, hash }). */
export function animate(b) {
  for (const box of document.querySelectorAll('[data-bb-anim]')) {
    box.__ui ??= build(box);
    update(box, box.__ui, b);
  }
}

// a kit download: make it (or take it from the cache), then save it. The button never disables (it would drop focus):
// its label says what's happening, and a live region says it once.
document.addEventListener('click', async e => {
  const btn = e.target.closest('button[data-anim-file]');
  if (!btn || btn.dataset.busy) return;
  const box = btn.closest('[data-bb-anim]'), ui = box?.__ui, b = ui?.b, key = btn.dataset.animFile, f = key.replace(/^slack:/, '');
  if (!b) return;
  btn.dataset.busy = '1';
  const label = dlText(btn), say = t => { if (ui.live) ui.live.textContent = t; };
  dlSay(btn, 'Making…', 'busy'); say(`Making ${b.slug}-${f}.`);
  try {
    const bytes = await make(b.hash, key), p = parseAnim(f);
    const url = URL.createObjectURL(new Blob([bytes], { type: p.type }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${b.slug}-${f}` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    dlSay(btn, 'Saved', 'saved'); say(`${b.slug}-${f} saved, ${Math.round(bytes.length / 1024)} KB.`);
  } catch { dlSay(btn, 'Try again', 'error'); say('Couldn’t make that file.'); }
  setTimeout(() => { dlSay(btn, label); delete btn.dataset.busy; }, 1600);
});
