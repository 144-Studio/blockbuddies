// v1.7: the claim API client, and the only module that talks to it. Same origin (/api, connect-src 'self').
// Contract: claim-api/README.md (testnet, Base Sepolia 84532).
//   GET  /api/name?n=<name>[&fresh=<claim tx>]
//        200 { name, display, claimable, owned, tokenId, owner, reason }   (edge-cached 15 s; fresh=<tx> skips it)
//        503 { error, code: 'UNAVAILABLE' }
//   POST /api/claim { name, to }
//        200 { tx, tokenId, name, display, fresh }
//        4xx/503 { error, code }   BAD_REQUEST BAD_NAME BAD_ADDRESS NAME_TAKEN WALLET_CAP ADDRESS_DAILY_CAP DAILY_CAP
//                                  PAUSED BUSY UNAVAILABLE FAILED PENDING (PENDING carries tx and fresh: it may still land)
// Every answer is checked for shape before the page believes it: a token number, a 0x address, a 0x tx hash. Anything
// else is an error, never "available". The page owns the words; this module only names what happened.
import { check } from '../vendor/name.mjs';
import { parseAddress } from './address.js';

export const API = '/api';

/** What a claim can come back as. 'Pending' and 'Unsure' mean it may have been sent: poll, never send again. */
export const CODES = ['NameTaken', 'WalletCap', 'AddressCapReached', 'DailyCapReached', 'ClaimsPaused', 'Busy', 'Unavailable', 'Failed',
  'RateLimited', 'BadName', 'BadAddress', 'Pending', 'Unsure'];
const FROM_SERVER = { BAD_REQUEST: 'Failed', BAD_NAME: 'BadName', BAD_ADDRESS: 'BadAddress', NAME_TAKEN: 'NameTaken', WALLET_CAP: 'WalletCap',
  ADDRESS_DAILY_CAP: 'AddressCapReached', DAILY_CAP: 'DailyCapReached', PAUSED: 'ClaimsPaused', BUSY: 'Busy', UNAVAILABLE: 'Unavailable',
  RPC_UNAVAILABLE: 'Unavailable', CONFIG: 'Unavailable', RELAYER_LOW: 'Unavailable', FAILED: 'Failed', PENDING: 'Pending' };

/**
 * Could this name be claimed at all, before asking anyone? Letters and spaces only (hyphens count as spaces), up to 32
 * letters, 3 words, and the card's own check() passes it unblocked. → { name } (what we send) | null. The server has the
 * last word (it also keeps generated names for agents); this only decides what to say if the server can't be reached.
 */
export function claimableName(raw) {
  const s = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!/^[A-Za-z]+(?:[ -][A-Za-z]+)*$/.test(s)) return null;
  const r = check(s);
  if (!r.ok || r.blocked || r.name.split(' ').length > 3 || r.slug.replace(/-/g, '').length > 32) return null;
  return { name: r.name };
}

const TOKEN = v => Number.isInteger(v) && v >= 0 && v < 2 ** 53;
const TX = v => typeof v === 'string' && /^0x[0-9a-fA-F]{64}$/.test(v);

async function call(path, init = {}, ms = 12000) {
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), ms);
  try {
    const res = await fetch(API + path, { ...init, signal: ac.signal, credentials: 'same-origin', cache: 'no-store', redirect: 'error' });
    let body = null;
    try { body = await res.json(); } catch {}
    return { status: res.status, body: body && typeof body === 'object' ? body : null };
  } catch {
    return { status: 0, body: null };
  } finally { clearTimeout(timer); }
}

/**
 * Who owns this name?
 *   → { state: 'available' } | { state: 'owned', tokenId, owner } | { state: 'reserved' } (a generated name: saved for agents)
 *   | { state: 'refused' } (display "": refused or blocked; say nothing of the name) | { state: 'unclaimable' } | { state: 'error' }   (offline, a 5xx, or an answer that doesn't hold together)
 * `fresh` is the tx hash from a claim: it skips the 15 s edge cache.
 */
export async function nameStatus(name, { fresh } = {}) {
  const q = new URLSearchParams({ n: name });
  if (fresh && TX(fresh)) q.set('fresh', fresh);
  const { status, body: b } = await call(`/name?${q}`);
  if (status !== 200 || !b) return { state: 'error' };
  const refused = b.display === '';   // the server refused or blocked the name: never show what was typed
  if (b.owned === true) {
    const owner = parseAddress(b.owner);
    if (!TOKEN(b.tokenId) || !owner.ok) return { state: 'error' };
    return { state: 'owned', tokenId: b.tokenId, owner: owner.address, refused };
  }
  if (b.owned !== false) return { state: 'error' };
  if (refused) return { state: 'refused' };
  if (b.claimable === true) return { state: 'available' };
  if (b.claimable === false) return { state: typeof b.reason === 'string' && /saved for agents|generated/i.test(b.reason) ? 'reserved' : 'unclaimable' };
  return { state: 'error' };
}

/**
 * Claim it for `to`: one call, the server signs and pays.
 *   → { ok: true, tx, tokenId } | { ok: false, code, tx? }   (Pending carries tx; Unsure means we can't tell if it was sent)
 */
export async function claim(name, to) {
  const addr = parseAddress(to);
  if (!addr.ok) return { ok: false, code: 'BadAddress' };
  const { status, body: b } = await call('/claim', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, to: addr.address }),
  }, 60000);
  if (status === 200 && b && TX(b.tx) && TOKEN(b.tokenId)) return { ok: true, tx: b.tx, tokenId: b.tokenId };
  const code = b && FROM_SERVER[b.code];
  if (code === 'Pending') return TX(b.fresh || b.tx) ? { ok: false, code, tx: b.fresh || b.tx } : { ok: false, code: 'Unsure' };
  if (code) return { ok: false, code };
  if (status === 429) return { ok: false, code: 'RateLimited' };   // the edge's per-IP limit: nothing was sent
  return { ok: false, code: 'Unsure' };                            // no answer, or one we can't read: it may have been sent
}

export const txUrl = tx => `https://sepolia.basescan.org/tx/${tx}`;
