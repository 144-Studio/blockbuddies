// The portrait / token page: /buddy?id=<0-16 | 0x hash> or /buddy?name=<any name>
import { Tile, stage, resolve, resolveName, g, render, put, traitLine, traitGroups, EXPRESSIONS, no, reduced, TESTNET, RENDERER } from './buddies.js';
import { overPrint } from './toys.js';
import { scheme } from './site.js';
import { captionMark } from './caption-mark.js';
import { check as checkName } from '../vendor/name.mjs';

const $ = s => document.querySelector(s);
const params = new URLSearchParams(location.search);
// /b/<slug> pages carry their name in a meta tag (they're static, so their unfurl card is right)
const fixed = document.querySelector('meta[name="bb-name"]')?.content;
const hit = fixed ? resolveName(fixed) : params.has('name') ? resolveName(params.get('name')) : resolve(params.get('id') ?? '0');
const main = $('#main');
// /b/<slug> pages are reached by a 301 from /buddy?name=… or ?id=…, and Vercel carries the query over: drop those two
// (the page is the buddy already), keep any other params and the hash
if (fixed && (params.has('name') || params.has('id'))) {
  const u = new URL(location.href); u.searchParams.delete('name'); u.searchParams.delete('id');
  history.replaceState(history.state, '', u.pathname + u.search + u.hash);
}

if (!hit) {
  main.innerHTML = `<div class="bb-lost"><h1 class="bb-portrait__title">No buddy here.</h1>
    <p class="bb-lede">Use a testnet token number (0 to ${TESTNET.tokens.length - 1}), a name, or a hash: <code>0x</code> and 64 hex characters. An agent id never goes in a URL; hash it first.</p>
    <p class="bb-lost__links"><a href="/agents#find">Find your agent's buddy</a> · <a href="/">Back to the wall</a></p></div>`;
  document.title = 'No buddy here · Block Buddies';
} else {
  const gen = g(hit.hash), isToken = hit.token != null;
  // The nickname is the headline; number and palette sit under it, small, in mono.
  const said = fixed ?? (params.has('name') ? params.get('name') : null), cn = said == null ? null : checkName(String(said).trim());
  const hideName = !!cn && (!cn.ok || cn.blocked);
  const name = hideName ? 'Unnamed buddy' : hit.name, line = `${isToken ? no(hit.token) + ' · ' : ''}${traitLine(gen)}`;
  document.title = `${name} · ${line} · Block Buddies`;
  $('[data-title]').textContent = name;
  $('[data-line]').textContent = line;
  // the hash never wraps mid-hex: shortened, full value in the title and on copy
  const hashEl = $('[data-hash]');
  hashEl.textContent = `${hit.hash.slice(0, 6)}…${hit.hash.slice(-5)}`;
  hashEl.title = hit.hash;
  $('#bb-hash-full').textContent = hit.hash;

  // The caption's wordmark. Its o is the buddy face only where it renders 14px or more (a print of 1328px);
  // below that the face turns to mud, so the o is the plain letter (captionMark, by the print's CSS size).
  const printEl = $('.bb-print');
  // a full-bleed print's paper only shows in its four corners, which on a dark page read as a light box
  // behind the tile: show it clipped to the tile's own 19% instead (a poster-margin print keeps its sheet)
  printEl.classList.toggle('is-bleed', gen.derived.art.mount !== 'poster-margin');
  const capMark = () => captionMark(printEl.clientWidth);

  /* the print: art mode, full scale. It blinks (the renderer's own blink, as a stylesheet rule), and a toy sits over its tile */
  const paintPrint = () => {
    const keep = [...printEl.querySelectorAll(':scope > .bb-print__toy')];
    put(printEl, render(gen, { art: true, size: 1000, scheme: scheme(), token: hit.token, animate: !reduced(), caption: { title: name, subline: line, mark: capMark() } }));
    printEl.append(...keep);
    const svg = printEl.querySelector('svg');
    svg.setAttribute('aria-label', `${name}, the print: ${svg.getAttribute('aria-label')}`);
  };
  paintPrint();
  document.addEventListener('bb:scheme', paintPrint);
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', paintPrint);
  const played = overPrint(printEl, gen, name);
  if (!played.toy?.mounted) $('[data-bb-hint]').hidden = true;
  else modes(played);

  /* traits */
  const { avatar, art } = traitGroups(gen);
  const rows = list => list.map(([k, v]) => `<tr><th scope="row">${k}</th><td>${v}</td></tr>`).join('');
  $('[data-traits]').innerHTML =
    `<table class="bb-traits"><caption>Avatar traits: the face, everywhere</caption><tbody>${rows(avatar)}</tbody></table>`
    + `<table class="bb-traits"><caption>Art traits: the print only</caption><tbody>${rows(art)}</tbody></table>`;

  /* bound to an agent? */
  const bound = $('[data-bound]');
  if (hit.kind === 'named') {
    bound.innerHTML = `<p><b>Bound to an agent.</b> This is an agent's own buddy: its name is the agent's nickname, and the name is the seed. Testnet tokens will be replaced when Base mainnet opens.</p>`
      + `<p class="bb-muted">Anyone who knows an agent's id can find its token. Binding is not private.</p>`;
  } else if (hit.kind === 'genesis') {
    bound.innerHTML = `<p><b>Bound to an agent?</b> No. This is a Genesis buddy from the open collection. Its name was generated, and the name is its seed.</p>`;
  } else if (hit.kind === 'name' && hideName) {
    bound.innerHTML = `<p><b>A name is a seed.</b> This one can't be shown or claimed, but its face is drawn from it like any other.</p>`;
  } else if (hit.kind === 'name') {
    bound.innerHTML = `<p><b>A name is a seed.</b> Say “${name}” anywhere and you get this buddy. Bound to an agent? Not that we know of.</p>`;
  } else {
    bound.innerHTML = `<p><b>Bound to an agent?</b> Not that we know of. If an agent's nickname seeds this, it's already that agent's face, free. Binding it to a token is optional.</p>`;
  }
  if (isToken) {
    $('[data-chain]').innerHTML = `<span class="bb-tag">testnet</span> A token on Base Sepolia, the testnet. Testnet tokens will be replaced when Base mainnet opens. <a href="https://resolver.abx.io/a/${TESTNET.chainId}/${TESTNET.contract}/${hit.token}" rel="noopener noreferrer">Live view on testnet</a>`;
  }

  /* the expression sheet: every expression held still; hover or focus plays it */
  const sheet = $('.bb-sheet');
  const sheetSize = () => (matchMedia('(max-width: 640px)').matches ? 64 : 96);
  EXPRESSIONS.forEach(x => {
    const li = document.createElement('li'); li.className = 'bb-sheet__item';
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'bb-sheet__btn';
    btn.setAttribute('aria-label', `Play ${x.key}`);
    const span = document.createElement('span'); span.dataset.fluid = '1';
    span.setAttribute('aria-hidden', 'true');   // the button has its own name; the drawing's title would be a second one
    btn.append(span);
    const lab = Object.assign(document.createElement('span'), { className: 'bb-sheet__label', textContent: x.key });
    lab.dataset.kind = x.kind;
    li.append(btn, lab); sheet.append(li);
    const tile = new Tile(span, hit.hash, { size: sheetSize(), rest: x.expr });
    const play = () => {
      // from idle into the expression; loops (thinking, working, speaking) keep going while engaged
      const loops = ['thinking', 'working', 'speaking'].includes(x.key);
      stage.play(tile, { opts: { ...x.expr, from: {}, hover: true, focus: true }, dur: loops ? Infinity : 2200, end: x.expr, priority: true });
    };
    btn.addEventListener('pointerenter', play); btn.addEventListener('focus', play); btn.addEventListener('click', play);
    btn.addEventListener('pointerleave', () => stage.stop(tile)); btn.addEventListener('blur', () => stage.stop(tile));
  });

  /* sizes, on both papers */
  for (const strip of document.querySelectorAll('.bb-sizes__strip')) {
    const sch = strip.dataset.paper;
    for (const size of [18, 28, 36, 96]) {
      const item = document.createElement('div'); item.className = 'bb-sizes__item';
      const span = document.createElement('span'); span.className = 'bb-buddy';
      put(span, render(gen, { size, scheme: sch }));
      item.append(span, document.createTextNode(String(size)));
      strip.append(item);
    }
  }

  /* snippets: pose URLs are a pose, not a claim */
  const host = 'https://blockbuddies.io';
  $('#snip-url').textContent = `${host}/${hit.hash}.svg?size=64`;
  $("#snip-md").textContent = `![${name}](${host}/${hit.hash}.svg?size=32)`;
}
const rEl = $("[data-renderer]"); if (rEl) rEl.textContent = RENDERER;

/* ---------------------------------------------------------------- the modes row: Auto, then every state and mood */
function modes(played) {
  const row = $('[data-bb-modes]');
  const LIST = [...EXPRESSIONS.map(x => x.key)];
  const chips = new Map();
  for (const k of LIST) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'bb-chip', textContent: k === 'needs-you' ? 'needs you' : k });
    b.dataset.mode = k; b.setAttribute('aria-pressed', String(k === 'idle'));
    row.append(b); chips.set(k, b);
  }
  const autoBtn = row.querySelector('[data-mode="auto"]');
  const life = autoplay(played, shown => chips.forEach((b, k) => b.setAttribute('aria-pressed', String(k === shown))));
  const setAuto = on => { autoBtn.setAttribute('aria-pressed', String(on)); life.auto(on); };
  life.onAuto(on => autoBtn.setAttribute('aria-pressed', String(on)));
  row.addEventListener('click', ev => {
    const b = ev.target.closest('.bb-chip'); if (!b) return;
    if (b.dataset.mode === 'auto') return setAuto(autoBtn.getAttribute('aria-pressed') !== 'true');
    setAuto(false); life.mode(b.dataset.mode);
  });
  row.hidden = false;
}

/**
 * Autoplay is the renderer's life sim (1.7.3): the buddy keeps its own working day. Any input pauses it;
 * about 6s after the last input it resumes (built into toy.js, not duplicated here). A chip holds a mode,
 * and the sim takes it back after the same 6s with no input, so the Auto switch lights up again then.
 */
function autoplay(played, onShown) {
  const toy = played.toy, RESUME = 6000;
  let back = 0, setAuto = () => {};
  const arm = () => { clearTimeout(back); back = setTimeout(() => setAuto(true), RESUME + 100); };
  toy.on('expression', onShown);
  toy.on('input', () => { if (back) arm(); });
  return {
    onAuto(f) { setAuto = f; },
    auto: on => { clearTimeout(back); back = 0; if (on) played.setMode('auto'); },
    mode: x => { played.setMode(x); arm(); },
  };
}
