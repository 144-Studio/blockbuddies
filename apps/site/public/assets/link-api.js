// v1.8: the link API client, and the only module that talks to /api/link. Same origin (connect-src 'self', CSP unchanged).
// Contract: claim-api/README.md ("/api/link").
//   GET  /api/link?token=<id>[&fresh=<tx>]
//        200 { tokenId, statusKey, owner, linked, reason, sig, nonce, expires, tx, nextNonce }
//            statusKey  "0x" + 64 hex (bytes32; all zeros = no key)     owner  who signed the linking SetStatusKey | null
//            linked     the server's view (a hint only)                reason null · "no key" · "key set by owner" · "Not linked"
//            sig        0x + 128 hex: the agent consent on chain        nonce  the nonce that consent signed
//            expires    the consent's ISO expiry                       tx     the relay tx that carried it | null
//            nextNonce  statusKeyNonces(token) now: what a new link message must carry
//        503 { code: 'UNAVAILABLE' }
//   POST /api/link { tokenId, code, expires, deadline, ownerSig }       link (or change the key); code = the whole bbl1.… string
//   POST /api/link { tokenId, unlink: true, deadline, ownerSig }        unlink (statusKey = 0; the owner alone)
//        200 { tx, tokenId, statusKey, fresh }   4xx/503 { error, code }
// The API is a hint. The page decides "Linked agent" itself (link.js): it rebuilds the message from these fields and
// verifies the signature. Anything that doesn't hold together here is { state: 'error' }, never linked.
import { parseAddress } from './address.js';
import { ZERO_KEY } from './link-msg.js';

const API = '/api';
const TX = v => typeof v === 'string' && /^0x[0-9a-fA-F]{64}$/.test(v);
const DEC = v => (Number.isSafeInteger(v) && v >= 0) || (typeof v === 'string' && /^(0|[1-9][0-9]{0,15})$/.test(v));
const KEY = v => typeof v === 'string' && /^0x[0-9a-fA-F]{64}$/.test(v);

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
 * → { state: 'ok', key (64 lowercase hex | null), owner, linked, consent: { sig, nonce, expires, tx } | null, nextNonce }
 *   | { state: 'error' }
 */
export async function linkStatus(tokenId, { ms = 6000, fresh } = {}) {
  if (!Number.isSafeInteger(tokenId) || tokenId < 0) return { state: 'error' };
  const { status, body: b } = await call(`/link?token=${tokenId}${fresh && TX(fresh) ? '&fresh=' + fresh : ''}`, {}, ms);
  if (status !== 200 || !b) return { state: 'error' };
  const owner = b.owner == null ? { ok: true, address: null } : parseAddress(b.owner);   // null: no consent on chain
  if (!owner.ok || !KEY(b.statusKey) || !DEC(b.nextNonce) || typeof b.linked !== 'boolean') return { state: 'error' };
  const key = b.statusKey.slice(2).toLowerCase();
  const sig = typeof b.sig === 'string' && /^(0x)?[0-9a-fA-F]{128}$/.test(b.sig) ? b.sig.replace(/^0x/, '').toLowerCase() : null;
  const consent = sig && DEC(b.nonce) && typeof b.expires === 'string' ? { sig, nonce: String(b.nonce), expires: b.expires, tx: TX(b.tx) ? b.tx : null } : null;
  return { state: 'ok', key: key === ZERO_KEY ? null : key, owner: owner.address, linked: b.linked, consent, nextNonce: String(b.nextNonce) };
}

/** What a POST can come back as. 'Pending' and 'Unsure' mean it may have been sent: re-read, never send again. */
const FROM_SERVER = { BAD_REQUEST: 'Failed', BAD_LINK: 'BadLink', EXPIRED: 'Expired', NOT_OWNER: 'NotOwnerSig', TOKEN_LINK_CAP: 'TokenCap',
  LINK_DAILY_CAP: 'DailyCap', PAUSED: 'Paused', BUSY: 'Busy', UNAVAILABLE: 'Unavailable',
  RPC_UNAVAILABLE: 'Unavailable', CONFIG: 'Unavailable', RELAYER_LOW: 'Unavailable', LINK_CAP_UNCOUNTABLE: 'Unavailable',
  FAILED: 'Failed', PENDING: 'Pending' };

/** One POST, no retry. → { ok: true, tx, fresh } | { ok: false, code, tx? } */
export async function postLink(body) {
  const { status, body: b } = await call('/link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, 60000);
  if (status === 200 && b && TX(b.tx)) return { ok: true, tx: b.tx, fresh: TX(b.fresh) ? b.fresh : b.tx };
  const code = b && FROM_SERVER[b.code];
  if (code === 'Pending') return TX(b.fresh || b.tx) ? { ok: false, code, tx: b.fresh || b.tx } : { ok: false, code: 'Unsure' };
  if (code) return { ok: false, code };
  if (status === 429) return { ok: false, code: 'RateLimited' };
  return { ok: false, code: 'Unsure' };
}
