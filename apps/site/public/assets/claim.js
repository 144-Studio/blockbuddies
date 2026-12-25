// v1.7: who owns this buddy, and claiming it (decisions/0003). On /b/<slug> and /buddy, after portrait.js and share.js.
// No innerHTML, no inline styles or handlers: DOM by createElement, SVG by createElementNS, renderer output through put().
//
//   the status line, under the name, in a box that's reserved in the page (no layout shift):
//     loading      a skeleton
//     Share is the primary action in every state: the main path is name → buddy → use → share, no wallet. Claiming is
//     an optional add-on.
//     available    "No one owns <Name> yet." (quiet) + Share + a quiet "Make it yours" with one line under it
//     owned        "No. 0018 · owned by 0x85…70DC" + the seal on the print; after your own claim, "Link your agent"
//     reserved     a generated name: "Saved for an agent". Names like this go to agents automatically.
//     unclaimable  "This face is yours to use, but names with only letters and spaces can be claimed."
//     error        "Couldn't check ownership." + Try again. Unknown is never shown as available.
//   the seal: a round ink stamp on the print's bottom-right, "No. 0018". Only when the API says owned.
//   the claim sheet: a modal <dialog> (focus stays in it, Esc closes, focus goes back); a bottom sheet on phones.
//     1 Where should it live?  Connect a wallet (EIP-6963, eth_requestAccounts only) or paste an address (EIP-55)
//     2 Claim                  one POST; the server signs and pays. Minting on Base Sepolia… → the tx → Done
//     PENDING (sent, not confirmed in 25 s), or an answer we can't read: never "failed". Claiming this name is locked for
//     the session and the page only polls GET /api/name (fresh=<tx>) every 5 s for 2 min, then says "Check later".
//     Try again exists only for BUSY, where nothing was sent.
//     success: the sheet closes, the buddy celebrates, the seal stamps on, the page is the owned version, and
//     "Link your agent": still a link to /agents#own (a new tab, no script), but a click opens the link sheet (v1.8, link.js)
// The seal means "owns this buddy". It never says who anyone is.
import { resolve, resolveName, g, render, put, no } from './buddies.js';
import { scheme } from './site.js';
import { claimableName, nameStatus, claim, txUrl } from './claim-api.js';
import { check as checkName } from '../vendor/name.mjs';
import { parseAddress, shortAddress } from './address.js';
import { reveal, nameSet, celebrate, tileBox } from './reveal.js';
import { actionRow } from './share.js';
import { linkPart } from './link.js';

const NS = 'http://www.w3.org/2000/svg';
const $ = s => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const tag = text => el('span', 'bb-tag', text);
const svgEl = (name, attrs) => { const e = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
function icon(paths, cls = 'bb-own__i') {
  const s = svgEl('svg', { viewBox: '0 0 20 20', width: '20', height: '20', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.75',
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false', class: cls });
  for (const d of paths) s.append(svgEl('path', { d }));
  return s;
}
const I = {
  close: ['M5.5 5.5l9 9', 'M14.5 5.5l-9 9'],
  wallet: ['M3.5 6.5A2 2 0 0 1 5.5 4.5h8', 'M3.5 6.5v8a2 2 0 0 0 2 2h10a1 1 0 0 0 1-1v-7a1 1 0 0 0-1-1h-11.5a.5.5 0 0 1-.5-1z', 'M13.5 11.25h.01'],
  paste: ['M7 4.5h-.5A1.5 1.5 0 0 0 5 6v9.5A1.5 1.5 0 0 0 6.5 17h7a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 0-1.5-1.5H13', 'M8 3.5h4v2.5H8z'],
  out: ['M6.5 13.5 14 6', 'M8 6h6v6'],
  chev: ['M8 5.5 12.5 10 8 14.5'],
};

/* ---------------------------------------------------------------- which buddy, and can its name be owned */
const params = new URLSearchParams(location.search);
const fixed = $('meta[name="bb-name"]')?.content;
const raw = fixed ?? (params.has('name') ? params.get('name') : null);
const hit = raw != null ? resolveName(raw) : resolve(params.get('id') ?? '0');
const box = $('[data-bb-own]'), host = $('.bb-print');
const gen = hit ? g(hit.hash) : null;

reveal(hit ? host : null, gen);
if (box && hit && hit.kind !== 'face') init();
else if (box) box.hidden = true;

function init() {
  const said = String(raw ?? hit.name).trim();
  const ok = claimableName(said);
  // a name the card's check() refuses or blocks is never shown back, anywhere: no name in any copy, only "this name"
  const c0 = checkName(said), refusedHere = !c0.ok || c0.blocked;
  const name = refusedHere ? null : ok ? ok.name : hit.name;
  const ask = ok ? ok.name : said.slice(0, 64);   // the server decides; it gets what was typed
  const S = { state: 'loading', tokenId: null, owner: null, mine: null, tx: null, taken: false };
  const LOCK = 'bb-claim-sent:' + (name || ask).toLowerCase();
  const locked = () => { try { return sessionStorage.getItem(LOCK); } catch { return null; } };
  // the address we sent a claim to: kept in memory too, so a storage error can't bring Make it yours back (one POST, ever)
  let sentTo = null;
  const sentAddr = () => sentTo ?? locked();
  const same = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

  /* v1.6.2's action row (.bb-act: Share) moves up under the status line; Make it yours joins it after Share */
  const acts = actionRow() || el('div', 'bb-act');
  acts.classList.add('bb-own__acts');
  const shareWrap = acts.querySelector('.bb-share');
  const shareBtn = shareWrap?.querySelector('.bb-share__btn');
  const line = el('p', 'bb-own__line'), note = el('p', 'bb-own__note');
  line.id = 'bb-own-line'; line.tabIndex = -1; note.id = 'bb-own-note';
  const live = el('p', 'bb-own__live'); live.setAttribute('role', 'status');
  box.replaceChildren(line, acts, note, live);

  const claimBtn = el('button', 'bb-own__text bb-own__claim', 'Make it yours'); claimBtn.type = 'button';
  claimBtn.dataset.bbClaimOpen = ''; claimBtn.setAttribute('aria-describedby', 'bb-own-note');
  claimBtn.addEventListener('click', () => sheet.open(claimBtn));
  const retry = el('button', 'bb-own__btn', 'Try again'); retry.type = 'button';
  retry.addEventListener('click', () => check());
  const agent = el('a', 'bb-own__btn', null); agent.href = '/agents#own';
  agent.append(el('span', null, 'Link your agent'), icon(I.chev));

  /* the seal, built once and shown only when owned */
  const seal = makeSeal();
  const placeSeal = () => {
    const b = tileBox(gen), d = 7;   // centred 7% in from the tile's bottom-right corner
    Object.assign(seal.style, { left: `${b.x + b.s - d}%`, top: `${b.y + b.s - d}%` });   // CSSOM
  };
  placeSeal();
  // v1.8: the link state (read before an owned paint, so nothing moves), the key mark and the link sheet
  const link = linkPart({ name, gen, seal, onChange: () => paint() });

  function paint() {
    const st = S.state;
    box.dataset.state = st;
    box.setAttribute('aria-busy', String(st === 'loading'));
    line.replaceChildren(); note.replaceChildren(); acts.replaceChildren();
    if (shareBtn) shareBtn.classList.toggle('is-primary', st !== 'loading');
    if (st === 'loading') {
      line.append(el('span', 'bb-skel bb-skel--line'));
      acts.append(el('span', 'bb-skel bb-skel--btn'), el('span', 'bb-skel bb-skel--btn bb-skel--short'));
      note.append(el('span', 'bb-skel bb-skel--note'));
    } else if (st === 'available') {
      line.append(`No one owns ${name} yet.`);
      if (shareWrap) acts.append(shareWrap);
      acts.append(claimBtn);
      note.append('Claim the name so only you own it. Free, on testnet.');
    } else if (st === 'owned') {
      const m = el('span', 'bb-mono bb-own__no', hit.token != null ? 'Owned by ' : `${no(S.tokenId)} · owned by `);   // a token page shows its number already
      const who = el('span', null, shortAddress(S.owner)); who.title = S.owner;
      m.append(who);
      line.append(m, ' ', tag('testnet'));
      if (shareWrap) acts.append(shareWrap);
      // v1.8: `mine` (we sent the claim here) or "I own this" (a wallet that is ownerOf): owner actions, UI only
      const mine = !!S.mine || link.managing();
      acts.append(...(mine ? [link.action(agent)] : link.own()));
      const linked = link.note(mine);
      if (linked) note.append(...linked);
      else if (mine) note.append(`It's yours. The owner of ${name} can prove it.`);
      else note.append(name ? `You can still use this face. The owner of ${name} can prove it.` : 'You can still use this face. Its owner can prove it.');
    } else if (st === 'sent') {
      line.append(`A claim for ${name} is on its way.`);
      if (shareWrap) acts.append(shareWrap);
      note.append('This page updates once the chain has it. You can still use this face.');
    } else if (st === 'reserved') {
      line.append('Saved for an agent');
      if (shareWrap) acts.append(shareWrap);
      note.append('Names like this one go to agents automatically. Anyone can still use the face.');
    } else if (st === 'taken') {
      line.append(`Someone just claimed ${name}.`);
      if (shareWrap) acts.append(shareWrap);
      note.append('Its number shows here in a moment. You can still use this face.');
    } else if (st === 'refused') {
      line.append('This name can’t be claimed.');
      if (shareWrap) acts.append(shareWrap);
    } else if (st === 'unclaimable') {
      line.append('This face is yours to use, but names with only letters and spaces can be claimed.');
      if (shareWrap) acts.append(shareWrap);
    } else {
      line.append('Couldn’t check ownership.');
      if (shareWrap) acts.append(shareWrap);
      acts.append(retry);
      note.append('We only say a name is free once the chain says so.');
    }
    seal.toggleAttribute('hidden', st !== 'owned');
    if (st === 'owned') seal.querySelector('[data-no]').textContent = String(S.tokenId).padStart(4, '0');
    if (st === 'owned') seal.setAttribute('aria-label', `Owned: ${no(S.tokenId)}, on testnet`);
    link.mark(st === 'owned');
  }

  let gen0 = 0;
  async function check(fresh) {
    const my = ++gen0;
    if (!fresh && S.state !== 'sent') { S.state = 'loading'; paint(); }
    const r = await nameStatus(ask, { fresh });
    if (r.state === 'owned') await link.load(r.tokenId, r.owner);
    if (my !== gen0) return r;
    if (r.state === 'owned') Object.assign(S, { state: 'owned', tokenId: r.tokenId, owner: r.owner, mine: same(r.owner, sentAddr()) ? r.owner : null });   // yours only if the chain's owner is the address we sent to
    else if (refusedHere && r.state !== 'error') S.state = 'refused';   // never offer a name we won't show
    else if (S.taken && r.state === 'available') S.state = 'taken';   // the edge cache hasn't caught up; never say free
    else if (sentAddr() && r.state === 'available') S.state = 'sent';   // our claim may be landing: never offer it again
    else if (r.state === 'error' && refusedHere) S.state = 'refused';
    else if (r.state === 'error' && !ok) S.state = 'unclaimable';      // can't ask, but it can't be minted anyway
    else S.state = r.state;
    show();
    return r;
  }
  const show = paint;
  // the status follows the name in: it shows when the reveal has set the name (at once without a reveal)
  nameSet.then(() => box.classList.add('is-in'));

  // a claim that may still land: poll GET only (fresh=<tx> when we have it), every 5 s for up to 2 min
  let watching = 0;
  function watch(tx) {
    clearInterval(watching);
    const until = Date.now() + 120000;
    watching = setInterval(async () => {
      const r = await check(tx || undefined);
      if (r?.state === 'owned' || Date.now() > until) clearInterval(watching);
      if (r?.state === 'owned' && S.mine) { seal.classList.add('is-stamp'); celebrate(host, gen); }
    }, 5000);
  }

  /* ---------------------------------------------------------------- the claim sheet */
  const sheet = claimSheet({
    name, gen,
    onDone: async ({ tx, tokenId, to }) => {
      Object.assign(S, { state: 'owned', tokenId, owner: to, mine: to, tx });
      await link.load(tokenId, to);
      paint();
      seal.classList.add('is-stamp');
      host?.append(seal);
      live.textContent = `Claimed. ${no(tokenId)} is yours.`;
      line.focus({ preventScroll: true });
      await celebrate(host, gen);
    },
    onTaken: () => { S.taken = true; check(); setTimeout(() => check(), 16000); },
    // sent, or maybe sent: lock the name for this session, and from here on only read
    onSent: ({ tx, to }) => {
      sentTo = to;
      try { sessionStorage.setItem(LOCK, to); } catch {}
      S.state = 'sent'; paint();
    },
    onWatch: tx => watch(tx),
  });

  nameSet.then(() => host?.append(seal));   // the seal lands after the name has set, never mid-reveal
  check().then(() => { if (S.state === 'sent') watch(); });
}

/* ---------------------------------------------------------------- the seal */
function makeSeal() {
  const s = svgEl('svg', { viewBox: '0 0 100 100', class: 'bb-seal', role: 'img', 'aria-label': 'Owned' });
  s.append(svgEl('circle', { cx: 50, cy: 50, r: 49, class: 'bb-seal__rim' }));
  s.append(svgEl('circle', { cx: 50, cy: 50, r: 45.5, class: 'bb-seal__disc' }));
  s.append(svgEl('circle', { cx: 50, cy: 50, r: 39, class: 'bb-seal__ring' }));
  const t1 = svgEl('text', { x: 50, y: 42, class: 'bb-seal__k', 'text-anchor': 'middle' }); t1.textContent = 'NO.';
  const t2 = svgEl('text', { x: 50, y: 67, class: 'bb-seal__n', 'text-anchor': 'middle', 'data-no': '' });
  s.append(t1, t2);
  s.setAttribute('hidden', '');
  return s;
}

/* ---------------------------------------------------------------- wallets: EIP-6963, with window.ethereum as a fallback */
const wallets = new Map();
addEventListener('eip6963:announceProvider', e => {
  const d = e.detail;
  if (!d || !d.info || !d.provider || typeof d.provider.request !== 'function' || typeof d.info.uuid !== 'string') return;
  wallets.set(d.info.uuid, { name: String(d.info.name || 'Browser wallet').slice(0, 40), icon: String(d.info.icon || ''), provider: d.provider });
});
const askWallets = () => dispatchEvent(new Event('eip6963:requestProvider'));
askWallets();
function walletList() {
  if (wallets.size) return [...wallets.values()];
  const eth = globalThis.ethereum;
  return eth && typeof eth.request === 'function' ? [{ name: 'Browser wallet', icon: '', provider: eth }] : [];
}
const safeIcon = s => /^data:image\/(png|svg\+xml|webp|jpeg|gif);base64,[A-Za-z0-9+/=]+$/.test(s) ? s : '';

const SAY = {
  NameTaken: 'Someone just claimed it.',
  WalletCap: 'This address already holds 10, the most one address can. Use another address.',
  Unavailable: 'Claims are unavailable right now. Try again later.',
  Failed: 'That didn’t go through, and nothing was minted. Try again later.',
  DailyCapReached: 'Today’s testnet claims are used up. Try tomorrow.',
  AddressCapReached: 'This address has claimed 3 today. Try tomorrow or use another address.',
  ClaimsPaused: 'Claims are paused for today.',
  RateLimited: 'Too many tries from here. Wait a minute, then try again.',
  Busy: 'Busy for a moment. Try again.',
  BadName: 'This name can’t be claimed.',
  BadAddress: 'That address doesn’t look right. Check it and try again.',
  Unsure: 'We couldn’t confirm the claim. It may still land, so this page will keep checking.',
};

function claimSheet({ name, gen, onDone, onTaken, onSent, onWatch }) {
  let dlg = null, opener = null, to = null, busy = false;
  const parts = {};

  function build() {
    dlg = el('dialog', 'bb-claim');
    dlg.setAttribute('aria-labelledby', 'bb-claim-h');
    const inner = el('div', 'bb-claim__in');
    // head: the buddy, the name, the testnet tag, close
    const head = el('header', 'bb-claim__head');
    const face = el('span', 'bb-claim__face'); face.setAttribute('aria-hidden', 'true');
    put(face, render(gen, { size: 48, scheme: scheme() }));
    const ttl = el('div', 'bb-claim__ttl');
    const h = el('h2', 'bb-claim__h', `Claim ${name}`); h.id = 'bb-claim-h';
    const sub = el('p', 'bb-claim__sub'); sub.append(tag('testnet'), ' We pay the fee.');   // v1.7.2: one line next to the tag on a phone
    ttl.append(h, sub);
    const x = el('button', 'bb-claim__x'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.append(icon(I.close));
    x.addEventListener('click', () => dlg.close());
    head.append(face, ttl, x);

    // step 1: where should it live?
    const s1 = el('section', 'bb-claim__step'); s1.dataset.step = '1'; s1.setAttribute('aria-labelledby', 'bb-claim-s1');
    const k1 = el('h3', 'bb-claim__k', 'Where should it live?'); k1.id = 'bb-claim-s1';
    const opts = el('div', 'bb-claim__opts');
    const connect = option(I.wallet, 'Connect a wallet', 'Any browser wallet. No signature, no fee.');
    connect.dataset.bbConnect = '';
    const list = el('div', 'bb-claim__wallets'); list.hidden = true; list.setAttribute('role', 'group'); list.setAttribute('aria-label', 'Choose a wallet');
    const pasteOpt = option(I.paste, 'Paste an address', 'An 0x address on Base.');
    pasteOpt.dataset.bbPaste = '';
    const form = el('form', 'bb-claim__paste'); form.hidden = true; form.noValidate = true;
    const lab = el('label', 'bb-claim__lab', 'Wallet address'); lab.htmlFor = 'bb-claim-addr';
    const input = el('input', 'bb-claim__input'); input.id = 'bb-claim-addr'; input.name = 'address';
    Object.assign(input, { type: 'text', placeholder: '0x…', autocomplete: 'off', spellcheck: false, autocapitalize: 'off' });
    input.setAttribute('autocorrect', 'off'); input.setAttribute('maxlength', '64'); input.setAttribute('aria-describedby', 'bb-claim-addr-err');
    const err = el('p', 'bb-claim__err'); err.id = 'bb-claim-addr-err';
    const use = el('button', 'bb-btn--primary bb-claim__use', 'Use this address'); use.type = 'submit';
    form.append(lab, input, err, use);
    const msg1 = el('p', 'bb-claim__msg'); msg1.setAttribute('role', 'alert');
    opts.append(connect, list, pasteOpt, form);
    s1.append(k1, opts, msg1);

    // step 2: claim
    const s2 = el('section', 'bb-claim__step'); s2.dataset.step = '2'; s2.hidden = true; s2.setAttribute('aria-labelledby', 'bb-claim-s2');
    const k2 = el('h3', 'bb-claim__k', 'Claim'); k2.id = 'bb-claim-s2';
    const toLine = el('p', 'bb-claim__to');
    const toAddr = el('b', 'bb-mono');
    const change = el('button', 'bb-claim__link', 'Change'); change.type = 'button';
    toLine.append(`${name} goes to `, toAddr, ' ', change);
    const go = el('button', 'bb-btn--primary bb-claim__go', `Claim ${name}`); go.type = 'button'; go.dataset.bbGo = '';
    const prog = el('div', 'bb-claim__prog'); prog.hidden = true;
    const bar = el('span', 'bb-claim__bar'); bar.setAttribute('aria-hidden', 'true'); bar.append(el('span'));
    const progT = el('p', 'bb-claim__progt'); progT.setAttribute('role', 'status');
    const txA = el('a', 'bb-claim__tx'); txA.target = '_blank'; txA.rel = 'noopener noreferrer'; txA.hidden = true;
    txA.append(el('span', null, 'See it on Basescan'), icon(I.out));
    prog.append(bar, progT, txA);
    const msg2 = el('p', 'bb-claim__msg'); msg2.setAttribute('role', 'alert');
    const other = el('button', 'bb-own__btn bb-claim__other', 'Use another address'); other.type = 'button'; other.hidden = true;
    s2.append(k2, toLine, go, prog, msg2, other);

    inner.append(head, s1, s2);
    dlg.append(inner);
    document.body.append(dlg);
    Object.assign(parts, { s1, s2, connect, list, pasteOpt, form, input, err, msg1, toAddr, go, prog, progT, txA, bar, msg2, other, change });

    /* behaviour */
    dlg.addEventListener('close', () => { document.documentElement.classList.remove('bb-claim-open'); const o = opener; opener = null; if (o?.isConnected) o.focus(); });
    dlg.addEventListener('click', e => { if (e.target === dlg && !busy) dlg.close(); });   // a click on the backdrop
    // Tab wraps inside the sheet (a modal dialog alone lets it leave for the browser's own UI)
    dlg.addEventListener('keydown', e => {
      if (e.key !== 'Tab') return;
      const f = [...dlg.querySelectorAll('button, a[href], input')].filter(x => !x.disabled && x.getClientRects().length && !x.closest('[hidden]'));
      if (!f.length) return;
      const i = f.indexOf(document.activeElement), last = f.length - 1;
      if (e.shiftKey ? i <= 0 : i === last || i < 0) { e.preventDefault(); f[e.shiftKey ? last : 0].focus(); }
    });
    connect.addEventListener('click', () => {
      const ws = walletList();
      if (ws.length === 1) return connectTo(ws[0], connect);
      list.replaceChildren(...ws.map(w => {
        const b = el('button', 'bb-claim__wallet'); b.type = 'button';
        const src = safeIcon(w.icon);
        if (src) { const img = el('img'); img.src = src; img.alt = ''; img.width = 24; img.height = 24; b.append(img); }
        else b.append(icon(I.wallet));
        b.append(el('span', null, w.name));
        b.addEventListener('click', () => connectTo(w, b));
        return b;
      }));
      list.hidden = false; connect.setAttribute('aria-expanded', 'true');
      list.querySelector('button')?.focus();
    });
    pasteOpt.addEventListener('click', () => { form.hidden = false; pasteOpt.setAttribute('aria-expanded', 'true'); input.focus(); });
    input.addEventListener('input', () => { err.textContent = ''; input.removeAttribute('aria-invalid'); });
    form.addEventListener('submit', e => {
      e.preventDefault();
      const r = parseAddress(input.value);
      if (!r.ok) {
        err.textContent = r.why === 'zero' ? 'That’s the zero address. Nothing can live there.'
          : r.why === 'checksum' ? 'One of the capital letters is off. Copy it again from your wallet.'
          : 'An address is 0x and 40 letters or digits (0–9, a–f).';
        input.setAttribute('aria-invalid', 'true'); input.focus();
        return;
      }
      step2(r.address);
    });
    change.addEventListener('click', () => step1());
    other.addEventListener('click', () => step1());
    go.addEventListener('click', run);
  }

  function option(ic, title, subText) {
    const b = el('button', 'bb-claim__opt'); b.type = 'button';
    const t = el('span', 'bb-claim__optt'); t.append(el('b', null, title), el('span', null, subText));
    b.append(ic.length ? icon(ic, 'bb-claim__opti') : '', t, icon(I.chev, 'bb-claim__optc'));
    return b;
  }

  function refreshWallets() {
    const n = walletList().length, c = parts.connect;
    c.disabled = n === 0;
    c.querySelector('.bb-claim__optt span').textContent = n === 0 ? 'No browser wallet found here. Paste an address instead.' : 'Any browser wallet. No signature, no fee.';
  }

  async function connectTo(w, btn) {
    const { msg1 } = parts, label = btn.querySelector('b, span');
    const was = label.textContent;
    btn.disabled = true; label.textContent = 'Waiting for your wallet…'; msg1.textContent = '';
    try {
      const accts = await w.provider.request({ method: 'eth_requestAccounts' });
      const r = parseAddress(Array.isArray(accts) ? accts[0] : '');
      if (!r.ok) { msg1.textContent = 'That wallet didn’t give us an address we can use. Paste one instead.'; return; }
      step2(r.address);
    } catch (e) {
      msg1.textContent = e?.code === 4001 ? 'Connection cancelled.' : e?.code === -32002 ? 'Your wallet is already asking. Check it.' : 'Couldn’t connect that wallet. Paste an address instead.';
    } finally { btn.disabled = false; label.textContent = was; }
  }

  function step1() {
    const p = parts;
    p.s2.hidden = true; p.s1.hidden = false; p.msg1.textContent = ''; p.msg2.textContent = ''; p.other.hidden = true;
    p.list.hidden = true; p.connect.removeAttribute('aria-expanded'); p.pasteOpt.removeAttribute('aria-expanded');
    refreshWallets();
    (p.connect.disabled ? p.pasteOpt : p.connect).focus();
  }
  function step2(addr) {
    const p = parts;
    to = addr;
    p.toAddr.textContent = shortAddress(addr); p.toAddr.title = addr;
    p.s1.hidden = true; p.s2.hidden = false; p.msg2.textContent = ''; p.other.hidden = true;
    p.go.hidden = false; p.go.disabled = false; p.go.textContent = `Claim ${name}`; p.prog.hidden = true; p.change.hidden = false;
    p.go.focus();
  }

  async function run() {
    const p = parts;
    if (busy || !to) return;
    busy = true;
    p.go.hidden = true; p.change.hidden = true; p.msg2.textContent = ''; p.other.hidden = true;
    p.prog.hidden = false; p.prog.dataset.state = 'run'; p.txA.hidden = true;
    p.progT.textContent = 'Minting on Base Sepolia…';
    p.prog.tabIndex = -1; p.prog.focus({ preventScroll: true });
    const r = await claim(name, to);
    if (!r.ok && r.code !== 'Pending' && r.code !== 'Unsure') {
      // nothing was sent: say what happened. Only BUSY offers Try again.
      busy = false;
      p.prog.hidden = true;
      p.msg2.textContent = SAY[r.code] || SAY.Failed;
      if (r.code === 'NameTaken') return onTaken();
      if (r.code === 'AddressCapReached' || r.code === 'WalletCap' || r.code === 'BadAddress') { p.other.hidden = false; p.other.focus(); return; }
      if (r.code === 'Busy') { p.go.hidden = false; p.change.hidden = false; p.go.textContent = 'Try again'; p.go.focus(); }
      return;
    }
    // from here it was sent, or may have been: lock the name, and only ever read again
    const tx = r.tx || null;
    onSent({ tx, to });
    if (tx) { p.txA.href = txUrl(tx); p.txA.hidden = false; }
    if (r.code === 'Unsure') { p.prog.dataset.state = 'slow'; p.progT.textContent = SAY.Unsure; }
    else if (r.code === 'Pending') { p.prog.dataset.state = 'slow'; p.progT.textContent = 'Still minting. This can take a minute.'; }
    // confirmed: re-check at once (fresh=<tx> skips the cache); pending or unsure: every 5 s for up to 2 min
    const quick = r.ok ? 6 : 0, until = Date.now() + 120000;
    let st = null;
    for (let i = 0; ; i++) {
      st = await nameStatus(name, { fresh: tx || undefined });
      if (st.state === 'owned' || Date.now() > until) break;
      if (i === quick && r.ok) { p.prog.dataset.state = 'slow'; p.progT.textContent = 'Still minting. This can take a minute.'; }
      await new Promise(res => setTimeout(res, i < quick ? 1500 : 5000));
    }
    busy = false;
    if (st?.state !== 'owned') {
      p.prog.dataset.state = 'later';
      p.progT.textContent = tx ? 'Check later. It may still land; the link shows where it is.' : 'Check later. This page will show it once the chain has it.';
      onWatch(tx);
      return;
    }
    if (st.owner !== to) { p.prog.hidden = true; p.msg2.textContent = SAY.NameTaken; return onTaken(); }
    p.prog.dataset.state = 'done'; p.progT.textContent = 'Done.';
    setTimeout(() => {
      if (dlg.open) { opener = null; dlg.close(); }
      onDone({ tx, tokenId: st.tokenId, to: st.owner });
    }, 450);
  }

  return {
    open(from) {
      if (!dlg) build();
      opener = from; askWallets();
      if (!busy) { to = null; parts.input.value = ''; parts.err.textContent = ''; parts.form.hidden = true; }
      document.documentElement.classList.add('bb-claim-open');
      dlg.showModal();
      if (!busy) step1();
    },
  };
}
