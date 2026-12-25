// v1.8: Link your agent (research/link-your-agent-brief.md: security's M1–M4, the canonical message, the final rules).
// Imported by claim.js, which owns the status line; this module owns the link state, the key mark and the link sheet.
// No innerHTML, no inline styles or handlers. Nothing pasted here is ever sent, logged, stored or shown back.
//
//   the state, read for every owned buddy (GET /api/link is a hint; this page decides):
//     linked    the API says linked AND the agent's signature verifies here (WebCrypto Ed25519) over the canonical message
//               rebuilt from the API's {token, owner, statusKey, nonce, expires}, with that owner == the chain's owner
//               (/api/name). → a key mark on the seal's rim, and "Your agent can prove it holds <Name>. ed25519 · 7f3a…c21e"
//     keyset    a statusKey, but anything short of that (no consent, a bad signature, no Ed25519 here, an owner that moved)
//               → "Not linked. A key is set on this buddy, but no agent has signed for it." No mark. Never "linked".
//     none      no key, or the API can't be read → the v1.7 copy, unchanged
//   the sheet (only where claim.js says `mine`; `mine` is UX only, the wallet is checked against ownerOf before signing):
//     1 Ask your agent        the message with the key line for the agent to fill, Copy prompt, then paste the link code:
//                             exact length, a key or seed is refused and cleared at once, a local Ed25519 check if the
//                             browser has it (if not: "We'll check it when you link", never a local pass)
//     2 Sign with your wallet EIP-6963 → account == ownerOf, chain 84532 (switch only after a click) → eth_signTypedData_v4
//                             SetStatusKey with the domain fixed in link-msg.js → one POST /api/link → re-read
//     unlink                  a confirm, then the same signature with statusKey = 0
//   "I own this" (owned, not `mine`): a quiet button after Share. It connects an injected wallet (EIP-6963,
//     eth_requestAccounts only, no signing) and compares the account to the chain's owner from /api/name. A match turns on
//     the owner actions for this token (in memory + sessionStorage, keyed to the token AND that owner, so a transfer ends
//     it). UI only: it is never sent, the sheet still checks account == ownerOf and chain 84532 right before every
//     signature prompt, and the server enforces the owner. No match: "This wallet doesn't own <Name>." and nothing else.
import { render, put } from './buddies.js';
import { scheme } from './site.js';
import { parseAddress, shortAddress } from './address.js';
import { CHAIN, CHAIN_HEX, CONTROLLER, TTL, ZERO_KEY, linkMessage, linkTemplate, linkCode, parseLinkCode, verifyLink, 
  fingerprint, isoSeconds, typedData } from './link-msg.js';
import { linkStatus, postLink } from './link-api.js';
import { txUrl } from './claim-api.js';

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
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
  out: ['M6.5 13.5 14 6', 'M8 6h6v6'],
  chev: ['M8 5.5 12.5 10 8 14.5'],
  copy: ['M7.5 7.5V5A1.5 1.5 0 0 1 9 3.5h6A1.5 1.5 0 0 1 16.5 5v6a1.5 1.5 0 0 1-1.5 1.5h-2.5', 'M3.5 9A1.5 1.5 0 0 1 5 7.5h6A1.5 1.5 0 0 1 12.5 9v6a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 15z'],
};
const same = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const tag = text => el('span', 'bb-tag', text);
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------------------------------------------------------------- the state */
async function judge(tokenId, chainOwner, st) {
  if (st.state !== 'ok') return { kind: 'none', st };
  if (!st.key) return { kind: 'none', st };
  const c = st.consent;
  if (!st.linked || !c || !same(st.owner, chainOwner)) return { kind: 'keyset', key: st.key, st };
  const msg = linkMessage({ token: tokenId, owner: st.owner, key: st.key, nonce: c.nonce, expires: c.expires });
  const v = await verifyLink(msg, st.key, c.sig);   // null (no Ed25519 here) is never a pass
  return v === true ? { kind: 'linked', key: st.key, st } : { kind: 'keyset', key: st.key, st };
}

/* ---------------------------------------------------------------- wallets: EIP-6963, with window.ethereum as a fallback */
const wallets = new Map();
addEventListener('eip6963:announceProvider', e => {
  const d = e.detail;
  if (!d || !d.info || !d.provider || typeof d.provider.request !== 'function' || typeof d.info.uuid !== 'string') return;
  wallets.set(d.info.uuid, { name: String(d.info.name || 'Browser wallet').slice(0, 40), icon: String(d.info.icon || ''), provider: d.provider });
});
const askWallets = () => dispatchEvent(new Event('eip6963:requestProvider'));
function walletList() {
  if (wallets.size) return [...wallets.values()];
  const eth = globalThis.ethereum;
  return eth && typeof eth.request === 'function' ? [{ name: 'Browser wallet', icon: '', provider: eth }] : [];
}
const safeIcon = s => /^data:image\/(png|svg\+xml|webp|jpeg|gif);base64,[A-Za-z0-9+/=]+$/.test(s) ? s : '';

const SAY = {
  secret: 'Never paste a private key here.',
  shape: 'That isn’t a link code. It starts with bbl1. and is 133 characters. Ask your agent for it again.',
  mismatch: 'This code doesn’t match this buddy, or it expired. Ask your agent to sign again.',
  expired: 'This code expired. Copy the prompt again and ask your agent to sign the new one.',
  stale: 'The key on this buddy changed since you asked your agent. Copy the new prompt and ask it to sign again.',
  NotOwner: 'This wallet isn’t the owner of this buddy. Pick the owner’s account in your wallet and try again.',
  chain: 'Your wallet is on another network. Switch it to Base Sepolia to sign.',
  noChain: 'Your wallet doesn’t have Base Sepolia. Add it in your wallet, then try again.',
  cancelled: 'Signature cancelled. Nothing changed.',
  noWallet: 'No browser wallet found here. Open this page in the browser that has the owner’s wallet.',
  wallet: 'Couldn’t reach that wallet. Try again.',
  BadLink: 'This code doesn’t match this buddy. Ask your agent to sign again.',
  Expired: 'This code expired. Ask your agent to sign a fresh one.',
  NotOwnerSig: 'Sign with the wallet that owns this buddy. Smart-contract wallets aren’t supported yet.',
  BadSignature: 'Your wallet’s signature didn’t check out, so nothing changed. Try again.',
  TokenCap: 'This buddy has been linked 3 times today. Try tomorrow.',
  DailyCap: 'Linking is paused for today.',
  DailyCapUnlink: 'Unlinking is paused for today.',
  Paused: 'Linking is paused right now. Try again later.',
  Busy: 'Busy for a moment. Try again.',
  Unavailable: 'Linking is unavailable right now. Try again later.',
  RateLimited: 'Too many tries from here. Wait a minute, then try again.',
  Failed: 'That didn’t go through, and nothing changed. Try again later.',
  Unsure: 'We couldn’t confirm it. It may still land, so this page will keep checking.',
  down: 'Couldn’t reach the link service. Try again later.',
};

/**
 * The link part of the status line. `name` is null for a name we never show back.
 *   load(tokenId, owner) → reads and judges the link state     note(mine) → nodes for the note line, or null (keep v1.7's)
 *   action(a) → the "Link your agent" link, wired to the sheet  mark(owned) → the key mark on the seal
 *   managing() → this wallet showed it owns the token (UI only)  own() → the "I own this" button + its wallet list
 */
export function linkPart({ name, gen, seal, onChange }) {
  let L = { kind: 'none' }, tokenId = null, owner = null, gen0 = 0, wired = null, fullKey = false, manage = null, said = null;
  const what = name || 'this buddy';
  const key = makeKey(seal);
  const sheet = linkSheet({ name, what, gen, get: () => ({ tokenId, owner, L }), onLinked: async (k, tx) => {
    await load(tokenId, owner);
    onChange();
    // the repaint re-seats the action row: focus goes back to the link, and the change is announced
    if (wired?.isConnected && !document.querySelector('dialog[open]')) wired.focus({ preventScroll: true });
    const live = document.querySelector('.bb-own__live');
    if (live) live.textContent = !k ? 'Unlinked.' : L.kind === 'linked' ? `Linked. Your agent can prove it holds ${what}.` : 'Saved. This page shows it as linked once it checks out.';
    if (L.kind === 'linked' && k) { key.classList.add('is-stamp'); setTimeout(() => key.classList.remove('is-stamp'), 900); }
  } });

  async function load(id, who) {
    const my = ++gen0;
    if (id !== tokenId || !same(who, owner)) said = null;
    tokenId = id; owner = who;
    const st = await linkStatus(id);
    const j = await judge(id, who, st);
    if (my === gen0) { L = j; fullKey = false; }
    return L;
  }

  function note(mine) {
    if (said && !mine) return [said];
    if (L.kind === 'linked') {
      const fp = el('button', 'bb-own__fp bb-mono', fingerprint(L.key)); fp.type = 'button';
      fp.setAttribute('aria-expanded', String(fullKey)); fp.setAttribute('aria-label', `Agent key ${fingerprint(L.key)}. Show the full key`);
      const full = el('span', 'bb-own__key bb-mono', L.key); full.hidden = !fullKey;
      fp.addEventListener('click', () => { fullKey = !fullKey; full.hidden = !fullKey; fp.setAttribute('aria-expanded', String(fullKey)); });
      return [`${mine ? 'Your' : 'Its'} agent can prove it holds ${what}. `, fp, full];
    }
    if (L.kind === 'keyset') return ['Not linked. A key is set on this buddy, but no agent has signed for it.'];
    return null;
  }

  function action(a) {
    a.querySelector('span').textContent = L.kind === 'none' ? 'Link your agent' : 'Agent key';
    if (wired !== a) {
      wired = a;
      // still a real link to the agent guide (a new tab, or no script), but a plain click opens the sheet
      a.addEventListener('click', e => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || tokenId == null) return;
        e.preventDefault(); sheet.open(a);
      });
    }
    return a;
  }

  function mark(owned) {
    const on = owned && L.kind === 'linked';
    key.toggleAttribute('hidden', !on);
    const base = seal.getAttribute('aria-label')?.replace(/ · agent key .*$/, '') || 'Owned';
    seal.setAttribute('aria-label', on ? `${base} · agent key ${fingerprint(L.key)}` : base);
    key.querySelector('title').textContent = on ? `Agent key ${fingerprint(L.key)}` : '';
  }

  /* "I own this": UI only. The flag holds the owner it was shown for; any other owner now (a transfer) and it's off. */
  const FLAG = id => 'bb-manage:' + id;
  function managing() {
    if (tokenId == null || !owner) return false;
    if (manage && manage.tokenId === tokenId && same(manage.owner, owner)) return true;
    let v = null; try { v = sessionStorage.getItem(FLAG(tokenId)); } catch {}
    return same(v, owner);
  }
  const ownBtn = el('button', 'bb-own__text bb-own__mine', 'I own this'); ownBtn.type = 'button'; ownBtn.dataset.bbManage = '';
  ownBtn.setAttribute('aria-describedby', 'bb-own-note');
  const pick = el('div', 'bb-claim__wallets bb-own__wallets'); pick.hidden = true;
  pick.setAttribute('role', 'group'); pick.setAttribute('aria-label', 'Choose a wallet');
  pick.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); closePick(); ownBtn.focus(); } });
  const closePick = () => { pick.hidden = true; pick.replaceChildren(); ownBtn.removeAttribute('aria-expanded'); };
  const announce = text => { const live = document.querySelector('.bb-own__live'); if (live) { live.textContent = ''; requestAnimationFrame(() => { live.textContent = text; }); } };
  function tell(text) { said = text; closePick(); onChange(); if (ownBtn.isConnected) ownBtn.focus({ preventScroll: true }); announce(text); }
  ownBtn.addEventListener('click', () => {
    said = null;
    askWallets();
    const ws = walletList();
    if (!ws.length) return tell(SAY.noWallet);
    if (ws.length === 1) return checkOwner(ws[0], ownBtn);
    if (!pick.hidden) return closePick();
    pick.replaceChildren(...ws.map(w => {
      const b = el('button', 'bb-claim__wallet'); b.type = 'button';
      const src = safeIcon(w.icon);
      if (src) { const img = el('img'); img.src = src; img.alt = ''; img.width = 24; img.height = 24; b.append(img); }
      else b.append(icon(I.wallet));
      b.append(el('span', null, w.name));
      b.addEventListener('click', () => checkOwner(w, b));
      return b;
    }));
    pick.hidden = false; ownBtn.setAttribute('aria-expanded', 'true');
    pick.querySelector('button')?.focus();
  });
  async function checkOwner(w, btn) {
    const label = btn.querySelector('span') || btn, was = label.textContent, id = tokenId, who = owner;
    btn.disabled = true; label.textContent = 'Waiting for your wallet…';
    let a = null;
    try {
      const accts = await w.provider.request({ method: 'eth_requestAccounts' });   // reading the account only: no signature here
      a = parseAddress(Array.isArray(accts) ? accts[0] : '');
    } catch (e) {
      btn.disabled = false; label.textContent = was;
      return tell(e?.code === 4001 ? 'Connection cancelled.' : e?.code === -32002 ? 'Your wallet is already asking. Check it.' : SAY.wallet);
    }
    btn.disabled = false; label.textContent = was;
    if (id !== tokenId || who !== owner) return;   // the buddy changed hands while the wallet was open: start again
    if (!a.ok || !same(a.address, owner)) return tell(`This wallet doesn’t own ${what}.`);
    manage = { tokenId, owner };
    try { sessionStorage.setItem(FLAG(tokenId), owner.toLowerCase()); } catch {}
    said = null; closePick(); onChange();
    if (wired?.isConnected) wired.focus({ preventScroll: true });
    announce(`This wallet owns ${what}.`);
  }
  const own = () => [ownBtn, pick];   // the list sits on its own line under the row (hidden until there's a choice)

  return { load, note, action, mark, managing, own, get kind() { return L.kind; } };
}

/* the key mark: a small ink disc on the seal's rim, top-left, with a key in paper. It never changes the seal's colour. */
function makeKey(seal) {
  const g = svgEl('g', { class: 'bb-seal__key', hidden: '' });
  g.append(svgEl('title', {}));
  g.append(svgEl('circle', { cx: 15, cy: 20, r: 13, class: 'bb-seal__keyrim' }));
  g.append(svgEl('circle', { cx: 15, cy: 20, r: 10.5, class: 'bb-seal__keydisc' }));
  g.append(svgEl('circle', { cx: 10.8, cy: 20, r: 3.1, class: 'bb-seal__keyglyph' }));
  g.append(svgEl('path', { d: 'M13.9 20h7.6M19.2 20v3.2M21.5 20v2.4', class: 'bb-seal__keyglyph' }));
  seal.append(g);
  return g;
}

/* ---------------------------------------------------------------- the sheet */
function linkSheet({ name, what, gen, get, onLinked }) {
  let dlg = null, opener = null, busy = false, req = null, code = null, mode = 'link', acct = null, w0 = null;
  const P = {};

  function build() {
    dlg = el('dialog', 'bb-claim bb-link');
    dlg.setAttribute('aria-labelledby', 'bb-link-h');
    const inner = el('div', 'bb-claim__in');
    const head = el('header', 'bb-claim__head');
    const face = el('span', 'bb-claim__face'); face.setAttribute('aria-hidden', 'true');
    put(face, render(gen, { size: 48, scheme: scheme() }));
    const ttl = el('div', 'bb-claim__ttl');
    const h = el('h2', 'bb-claim__h', 'Link your agent'); h.id = 'bb-link-h';
    const sub = el('p', 'bb-claim__sub'); sub.append(tag('testnet'), ' Free. No keys shared.');
    ttl.append(h, sub);
    const x = el('button', 'bb-claim__x'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.append(icon(I.close));
    x.addEventListener('click', () => dlg.close());
    head.append(face, ttl, x);

    // what's on it now, and unlink
    const now = el('div', 'bb-link__now'); now.hidden = true;
    const nowT = el('p', 'bb-link__nowt');
    const unlinkBtn = el('button', 'bb-claim__link bb-link__unlink', 'Unlink'); unlinkBtn.type = 'button';
    now.append(nowT, unlinkBtn);

    // 1 ask your agent
    const s1 = el('section', 'bb-claim__step'); s1.dataset.step = '1'; s1.setAttribute('aria-labelledby', 'bb-link-s1');
    const k1 = el('h3', 'bb-claim__k', '1 · Ask your agent'); k1.id = 'bb-link-s1';
    const how = el('p', 'bb-link__p', 'Copy this to your agent. It signs it with its own key and replies with a link code.');
    const msg = el('pre', 'bb-link__msg bb-mono'); msg.tabIndex = 0; msg.setAttribute('aria-label', 'The message your agent signs');
    const exp = el('p', 'bb-link__exp');
    const copy = el('button', 'bb-own__btn bb-link__copy'); copy.type = 'button'; copy.dataset.bbCopy = '';
    const copyT = el('span', null, 'Copy prompt for your agent'); copy.append(icon(I.copy), copyT);
    const form = el('form', 'bb-claim__paste bb-link__paste'); form.noValidate = true;
    const lab = el('label', 'bb-claim__lab', 'Link code'); lab.htmlFor = 'bb-link-code';
    const input = el('input', 'bb-claim__input bb-link__input bb-mono'); input.id = 'bb-link-code'; input.name = 'code';
    Object.assign(input, { type: 'text', placeholder: 'bbl1.…', autocomplete: 'off', spellcheck: false, autocapitalize: 'off' });
    input.setAttribute('autocorrect', 'off'); input.setAttribute('maxlength', '2000'); input.setAttribute('aria-describedby', 'bb-link-code-err');
    input.setAttribute('enterkeyhint', 'done');
    const err = el('p', 'bb-claim__err'); err.id = 'bb-link-code-err'; err.setAttribute('aria-live', 'assertive');
    const chk = el('button', 'bb-btn--primary bb-claim__use', 'Check code'); chk.type = 'submit'; chk.dataset.bbCheck = '';
    form.append(lab, input, err, chk);
    const msg1 = el('p', 'bb-claim__msg'); msg1.setAttribute('role', 'alert');
    s1.append(k1, how, msg, exp, copy, form, msg1);

    // 2 sign with your wallet (also the unlink confirm)
    const s2 = el('section', 'bb-claim__step'); s2.dataset.step = '2'; s2.hidden = true; s2.setAttribute('aria-labelledby', 'bb-link-s2');
    const k2 = el('h3', 'bb-claim__k', '2 · Sign with your wallet'); k2.id = 'bb-link-s2';
    const okLine = el('p', 'bb-link__ok'); okLine.setAttribute('role', 'status');
    const ask = el('p', 'bb-link__p bb-link__ask', 'Your wallet will ask you to sign. This links the key. It costs nothing and moves nothing.');
    const connect = el('button', 'bb-claim__opt'); connect.type = 'button'; connect.dataset.bbConnect = '';
    const ct = el('span', 'bb-claim__optt'); ct.append(el('b', null, 'Connect the owner’s wallet'), el('span', null, 'Any browser wallet on Base Sepolia.'));
    connect.append(icon(I.wallet, 'bb-claim__opti'), ct, icon(I.chev, 'bb-claim__optc'));
    const list = el('div', 'bb-claim__wallets'); list.hidden = true; list.setAttribute('role', 'group'); list.setAttribute('aria-label', 'Choose a wallet');
    const who = el('p', 'bb-claim__to'); who.hidden = true;
    const sw = el('button', 'bb-own__btn bb-link__switch', 'Switch to Base Sepolia'); sw.type = 'button'; sw.hidden = true;
    const go = el('button', 'bb-btn--primary bb-claim__go', 'Sign and link'); go.type = 'button'; go.dataset.bbGo = ''; go.hidden = true;
    const keep = el('button', 'bb-claim__link bb-link__keep', 'Keep it'); keep.type = 'button'; keep.hidden = true;
    const back = el('button', 'bb-claim__link bb-link__back', 'Use another code'); back.type = 'button';
    const prog = el('div', 'bb-claim__prog'); prog.hidden = true;
    const bar = el('span', 'bb-claim__bar'); bar.setAttribute('aria-hidden', 'true'); bar.append(el('span'));
    const progT = el('p', 'bb-claim__progt'); progT.setAttribute('role', 'status');
    const txA = el('a', 'bb-claim__tx'); txA.target = '_blank'; txA.rel = 'noopener noreferrer'; txA.hidden = true;
    txA.append(el('span', null, 'See it on Basescan'), icon(I.out));
    prog.append(bar, progT, txA);
    const msg2 = el('p', 'bb-claim__msg'); msg2.setAttribute('role', 'alert');
    s2.append(k2, okLine, ask, connect, list, who, sw, go, prog, msg2, keep, back);

    inner.append(head, now, s1, s2);
    dlg.append(inner);
    document.body.append(dlg);
    Object.assign(P, { now, nowT, unlinkBtn, s1, msg, exp, copy, copyT, form, input, err, chk, msg1, s2, k2, okLine, ask, connect, list, who, sw, go, keep, back, prog, progT, txA, msg2 });

    dlg.addEventListener('close', () => {
      document.documentElement.classList.remove('bb-claim-open');
      input.value = ''; err.textContent = ''; if (!busy) code = null;   // the pasted code is never kept past the sheet
      const o = opener; opener = null; if (o?.isConnected) o.focus();
    });
    dlg.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
    dlg.addEventListener('click', e => { if (e.target === dlg && !busy) dlg.close(); });
    dlg.addEventListener('keydown', e => {
      if (e.key !== 'Tab') return;
      const f = [...dlg.querySelectorAll('button, a[href], input, pre[tabindex]')].filter(x => !x.disabled && x.getClientRects().length && !x.closest('[hidden]'));
      if (!f.length) return;
      const i = f.indexOf(document.activeElement), last = f.length - 1;
      if (e.shiftKey ? i <= 0 : i === last || i < 0) { e.preventDefault(); f[e.shiftKey ? last : 0].focus(); }
    });
    copy.addEventListener('click', doCopy);
    // a key or a seed is dropped the moment it lands in the field: never sent, logged or kept
    input.addEventListener('input', () => {
      input.removeAttribute('aria-invalid');
      const r = parseLinkCode(input.value);
      if (r.why === 'secret') { input.value = ''; say(err, SAY.secret); input.setAttribute('aria-invalid', 'true'); }
      else err.textContent = '';
    });
    form.addEventListener('submit', e => { e.preventDefault(); checkCode(); });
    connect.addEventListener('click', pickWallet);
    sw.addEventListener('click', switchChain);
    go.addEventListener('click', sign);
    back.addEventListener('click', () => step1(true));
    unlinkBtn.addEventListener('click', () => step2('unlink'));
    keep.addEventListener('click', () => step1(false));
  }
  // the same words twice in a row still get announced
  const say = (node, text) => { node.textContent = ''; requestAnimationFrame(() => { node.textContent = text; }); };

  /* step 1: a fresh request each time the sheet opens on it: nonce from the API, expires = now + 14 min (TTL) */
  async function fresh() {
    const { tokenId } = get();
    P.msg.textContent = 'Loading…'; P.copy.disabled = true; P.exp.textContent = '';
    const st = await linkStatus(tokenId);
    if (st.state !== 'ok') { req = null; P.msg.textContent = ''; P.msg.hidden = true; say(P.msg1, SAY.down); return; }
    P.msg.hidden = false; P.msg1.textContent = '';
    const at = Date.now() + TTL * 1000;
    req = { token: tokenId, owner: get().owner, nonce: st.nextNonce, expires: isoSeconds(at), at: Math.floor(at / 1000) * 1000 };
    P.msg.textContent = linkTemplate(req);
    P.copy.disabled = false;
    const hm = new Date(req.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    P.exp.textContent = `Ask now: it expires at ${hm}, in ${TTL / 60} minutes.`;
    paintNow(st);
  }
  function paintNow(st) {
    const L = get().L;
    P.now.hidden = !st.key;
    P.nowT.replaceChildren(...(L.kind === 'linked' ? ['Linked now: ', el('span', 'bb-mono', fingerprint(L.key)), '. A new code replaces it.']
      : ['A key is set, but no agent has signed for it. A new code replaces it.']));
  }

  function prompt() {
    const t = linkTemplate(req);
    return [
      `Please link your agent key to my Block Buddy ${name ? `${name} ` : ''}(token ${req.token}) on Base Sepolia.`,
      '',
      'Use your Ed25519 key. Fill in the key line with your public key (64 lowercase hex). Sign the message below exactly as written:',
      'UTF-8, lines joined by LF, no trailing newline. Before you sign, check that the contract is ' + CONTROLLER + ',',
      `the chain is ${CHAIN}, and the token and owner are the ones I gave you. If anything else differs, don't sign.`,
      '',
      'Reply with the link code only: "bbl1." + base64url (no padding) of your 32-byte public key followed by the 64-byte signature.',
      'Never send me your private key or seed. The guide: https://blockbuddies.io/setup/link.md',
      '',
      t,
    ].join('\n');
  }
  async function doCopy() {
    if (!req) return;
    let ok = false;
    try { await navigator.clipboard.writeText(prompt()); ok = true; } catch {}
    if (ok) { P.copyT.textContent = 'Copied'; setTimeout(() => { P.copyT.textContent = 'Copy prompt for your agent'; }, 1600); P.input.focus(); }
    else { const r = document.createRange(); r.selectNodeContents(P.msg); getSelection().removeAllRanges(); getSelection().addRange(r); say(P.msg1, 'Couldn’t copy. The message is selected: copy it from here.'); }
  }

  async function checkCode() {
    const { input, err } = P;
    const r = parseLinkCode(input.value);
    if (!r.ok) {
      if (r.why === 'secret') input.value = '';
      say(err, r.why === 'secret' ? SAY.secret : input.value.trim() ? SAY.shape : 'Paste the link code your agent replied with.');
      input.setAttribute('aria-invalid', 'true'); input.focus();
      return;
    }
    if (!req) return;
    if (Date.now() > req.at) { input.value = ''; say(err, SAY.expired); await fresh(); return; }
    const m = linkMessage({ ...req, key: r.pub });
    const v = await verifyLink(m, r.pub, r.sig);
    if (v === false) { say(err, SAY.mismatch); input.setAttribute('aria-invalid', 'true'); input.focus(); return; }
    code = { pub: r.pub, sig: r.sig, local: v === true };
    input.value = '';   // checked: from here only the key's fingerprint is shown, never the code
    step2('link');
  }

  function step1(again) {
    mode = 'link'; code = null;
    P.s2.hidden = true; P.s1.hidden = false; P.err.textContent = ''; P.msg1.textContent = ''; P.input.removeAttribute('aria-invalid');
    if (again || !req || Date.now() > req.at - 60000) fresh().then(() => P.copy.focus());
    else P.copy.focus();
  }
  function step2(m) {
    mode = m; acct = null; w0 = null;
    const p = P;
    p.s1.hidden = true; p.s2.hidden = false; p.msg2.textContent = ''; p.prog.hidden = true; p.who.hidden = true; p.sw.hidden = true; p.go.hidden = true;
    p.list.hidden = true; p.connect.hidden = false; p.connect.removeAttribute('aria-expanded');
    p.connect.disabled = walletList().length === 0;
    if (p.connect.disabled) say(p.msg2, SAY.noWallet);
    p.keep.hidden = m !== 'unlink'; p.back.hidden = m === 'unlink';
    if (m === 'unlink') {
      p.k2.textContent = 'Unlink';
      p.okLine.textContent = `Unlink this key from ${what}? Your agent can’t prove it holds ${what} until you link again.`;
      p.ask.textContent = 'Your wallet will ask you to sign. This removes the key. It costs nothing and moves nothing.';
      p.go.textContent = 'Sign and unlink';
    } else {
      p.k2.textContent = '2 · Sign with your wallet';
      p.okLine.replaceChildren(...(code.local ? [`The code matches ${what}. Key `, el('span', 'bb-mono', fingerprint(code.pub)), '.']
        : ['Key ', el('span', 'bb-mono', fingerprint(code.pub)), '. We’ll check it when you link.']));
      p.ask.textContent = 'Your wallet will ask you to sign. This links the key. It costs nothing and moves nothing.';
      p.go.textContent = 'Sign and link';
    }
    (p.connect.disabled ? (m === 'unlink' ? p.keep : p.back) : p.connect).focus();
  }

  function pickWallet() {
    const ws = walletList();
    if (ws.length === 1) return connectTo(ws[0], P.connect);
    P.list.replaceChildren(...ws.map(w => {
      const b = el('button', 'bb-claim__wallet'); b.type = 'button';
      const src = safeIcon(w.icon);
      if (src) { const img = el('img'); img.src = src; img.alt = ''; img.width = 24; img.height = 24; b.append(img); }
      else b.append(icon(I.wallet));
      b.append(el('span', null, w.name));
      b.addEventListener('click', () => connectTo(w, b));
      return b;
    }));
    P.list.hidden = false; P.connect.setAttribute('aria-expanded', 'true');
    P.list.querySelector('button')?.focus();
  }

  // the account must be the chain's owner and the wallet on 84532 before the signature prompt (M4)
  async function ready(w, owner = get().owner) {
    const accts = await w.provider.request({ method: acct ? 'eth_accounts' : 'eth_requestAccounts' });
    const a = parseAddress(Array.isArray(accts) ? accts[0] : '');
    if (!a.ok || !same(a.address, owner)) return { why: 'NotOwner' };
    const chain = await w.provider.request({ method: 'eth_chainId' });
    if (typeof chain !== 'string' || parseInt(chain, 16) !== CHAIN) return { why: 'chain', a: a.address };
    return { a: a.address };
  }
  async function connectTo(w, btn) {
    const label = btn.querySelector('b, span'), was = label.textContent;
    btn.disabled = true; label.textContent = 'Waiting for your wallet…'; P.msg2.textContent = '';
    try {
      w0 = w; acct = null;
      const r = await ready(w);
      showReady(r);
    } catch (e) { say(P.msg2, walletErr(e)); }
    finally { btn.disabled = false; label.textContent = was; }
  }
  function showReady(r) {
    const p = P;
    p.sw.hidden = r.why !== 'chain'; p.go.hidden = !!r.why;
    if (r.why) { acct = r.why === 'chain' ? r.a : null; say(p.msg2, SAY[r.why]); (r.why === 'chain' ? p.sw : p.connect).focus(); return; }
    acct = r.a;
    p.connect.hidden = true; p.list.hidden = true;
    p.who.hidden = false; p.who.replaceChildren('Owner ', Object.assign(el('b', 'bb-mono', shortAddress(acct)), { title: acct }), ' on Base Sepolia');
    p.go.disabled = false; p.go.focus();
  }
  async function switchChain() {
    if (!w0) return;
    P.sw.disabled = true; P.msg2.textContent = '';
    try {
      await w0.provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAIN_HEX }] });
      showReady(await ready(w0));
    } catch (e) { say(P.msg2, e?.code === 4902 ? SAY.noChain : walletErr(e)); }
    finally { P.sw.disabled = false; }
  }
  const walletErr = e => e?.code === 4001 ? SAY.cancelled : e?.code === -32002 ? 'Your wallet is already asking. Check it.' : SAY.wallet;

  async function sign() {
    const p = P;
    if (busy || !w0 || !acct) return;
    const { tokenId } = get();
    if (mode === 'link' && (!code || !req)) return step1(true);
    if (mode === 'link' && Date.now() > req.at) return backTo(SAY.expired);
    busy = true; p.go.disabled = true; p.msg2.textContent = '';
    try {
      // the latest owner and nonce, just before the prompt: a key that moved since the agent signed means a new code
      const st = await linkStatus(tokenId);
      if (st.state !== 'ok') { busy = false; p.go.disabled = false; return say(p.msg2, SAY.down); }
      if (mode === 'link' && st.nextNonce !== req.nonce) { busy = false; return backTo(SAY.stale); }
      const r = await ready(w0);
      if (r.why) { busy = false; p.go.disabled = false; return showReady(r); }
      const deadline = Math.floor(Date.now() / 1000) + 10 * 60;   // the server refuses > now + 15 min: room for a fast clock
      const k = mode === 'link' ? code.pub : ZERO_KEY;
      const ownerSig = await w0.provider.request({ method: 'eth_signTypedData_v4', params: [r.a, typedData({ tokenId, key: k, nonce: st.nextNonce, deadline })] });
      if (typeof ownerSig !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(ownerSig)) { busy = false; p.go.disabled = false; return say(p.msg2, SAY.BadSignature); }
      await send(mode === 'link'
        ? { tokenId, code: linkCode(code.pub, code.sig), expires: req.expires, deadline, ownerSig }   // the same canonical code, rebuilt
        : { tokenId, unlink: true, deadline, ownerSig }, k);
    } catch (e) { busy = false; p.go.disabled = false; say(p.msg2, walletErr(e)); }
  }
  function backTo(why) { step1(true); say(P.msg1, why); }

  async function send(body, k) {
    const p = P, { tokenId } = get();
    p.go.hidden = true; p.back.hidden = true; p.keep.hidden = true; p.who.hidden = true;
    p.prog.hidden = false; p.prog.dataset.state = 'run'; p.txA.hidden = true;
    p.progT.textContent = mode === 'link' ? 'Linking on Base Sepolia…' : 'Unlinking on Base Sepolia…';
    p.prog.tabIndex = -1; p.prog.focus({ preventScroll: true });
    const r = await postLink(body);   // one POST, never retried
    code = null;
    if (!r.ok && r.code !== 'Pending' && r.code !== 'Unsure') {
      busy = false; p.prog.hidden = true;
      if (r.code === 'BadLink' || r.code === 'Expired') return backTo(SAY[r.code]);
      // TOKEN_LINK_CAP is for links only (an unlink is never refused by it); LINK_DAILY_CAP covers unlinks too
      const why = mode === 'unlink' ? (r.code === 'DailyCap' ? 'DailyCapUnlink' : r.code === 'TokenCap' ? 'Failed' : r.code) : r.code;
      say(p.msg2, SAY[why] || SAY.Failed);
      p.back.hidden = mode === 'unlink'; p.keep.hidden = mode !== 'unlink';
      (mode === 'unlink' ? p.keep : p.back).focus();
      return;
    }
    if (r.tx) { p.txA.href = txUrl(r.tx); p.txA.hidden = false; }
    if (r.code === 'Unsure') { p.prog.dataset.state = 'slow'; p.progT.textContent = SAY.Unsure; }
    const want = k === ZERO_KEY ? null : k, until = Date.now() + 120000;
    let st = null;
    for (let i = 0; ; i++) {
      st = await linkStatus(tokenId, { fresh: r.fresh || r.tx });
      if ((st.state === 'ok' && st.key === want) || Date.now() > until) break;
      if (i === 4) { p.prog.dataset.state = 'slow'; p.progT.textContent = 'Still on its way. This can take a minute.'; }
      await new Promise(res => setTimeout(res, i < 4 ? 1500 : 5000));
    }
    busy = false;
    if (!(st.state === 'ok' && st.key === want)) {
      p.prog.dataset.state = 'later';
      p.progT.textContent = 'Check later. It may still land; this page shows it once the chain has it.';
      return;
    }
    p.prog.dataset.state = 'done'; p.progT.textContent = want ? 'Linked.' : 'Unlinked.';
    setTimeout(async () => {
      if (dlg.open) dlg.close();
      await onLinked(want, r.tx);
    }, reduced() ? 150 : 450);
  }

  return {
    open(from) {
      if (!dlg) build();
      opener = from; askWallets();
      document.documentElement.classList.add('bb-claim-open');
      dlg.showModal();
      if (!busy) step1(true);
    },
  };
}

