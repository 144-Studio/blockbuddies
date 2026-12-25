// v1.8: the link message, the link code and the owner's typed data. The ONE place their formats live; the page, the mock
// and the guide all follow this file byte for byte (research/link-your-agent-brief.md, "CANONICAL link message v1").
// No DOM here: it runs in node too (the checks import it).
//
//   the link message v1: UTF-8, eight lines joined by "\n" (LF), no trailing newline, no extra spaces
//     blockbuddies link v1
//     chain: 84532
//     contract: 0xE784FB38Efc74d633C8f3Fa30cDdD9F45DB7276A
//     token: <decimal token id>
//     owner: <owner address, EIP-55>
//     key: <ed25519 public key, 64 lowercase hex>
//     nonce: <statusKeyNonces(token) at signing, decimal>
//     expires: <UTC, ISO 8601 to the second, e.g. 2026-10-28T15:04:05Z>
//   the link code: "bbl1." + base64url (no padding) of pub (32 bytes) ‖ sig (64 bytes) = 96 bytes = 128 characters
//   the owner's signature: EIP-712 SetStatusKey{tokenId, statusKey, nonce, deadline}; the domain is fixed here, never fetched
import { parseAddress } from './address.js';

export const CHAIN = 84532;
export const CHAIN_HEX = '0x14a34';
export const CONTROLLER = '0xE784FB38Efc74d633C8f3Fa30cDdD9F45DB7276A';
export const TTL = 14 * 60;   // seconds: the agent's expires = now + 14 min (the server refuses anything > 15 min ahead of its clock)
export const DOMAIN = Object.freeze({ name: 'Block Buddies', version: '2', chainId: CHAIN, verifyingContract: CONTROLLER });
export const TYPES = Object.freeze({
  EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }],
  SetStatusKey: [{ name: 'tokenId', type: 'uint256' }, { name: 'statusKey', type: 'bytes32' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }],
});
export const ZERO_KEY = '0'.repeat(64);

const HEX64 = /^[0-9a-f]{64}$/, DEC = /^(0|[1-9][0-9]{0,18})$/, ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;

/** A Date (or ms) → "2026-10-28T15:04:05Z" (UTC, to the second). */
export const isoSeconds = t => new Date(Math.floor(+t / 1000) * 1000).toISOString().replace('.000Z', 'Z');

/** The canonical message, or null if any field is off. owner is re-checksummed (EIP-55); key is 64 lowercase hex. */
export function linkMessage({ token, owner, key, nonce, expires }) {
  const o = parseAddress(owner);
  if (!o.ok || !HEX64.test(String(key)) || !DEC.test(String(token)) || !DEC.test(String(nonce)) || !ISO.test(String(expires))) return null;
  return ['blockbuddies link v1', `chain: ${CHAIN}`, `contract: ${CONTROLLER}`, `token: ${token}`, `owner: ${o.address}`,
    `key: ${key}`, `nonce: ${nonce}`, `expires: ${expires}`].join('\n');
}

/** The message with the key line left for the agent: what the page shows before there is a key. */
export const KEY_HOLE = '<your ed25519 public key, 64 lowercase hex>';
export const linkTemplate = f => linkMessage({ ...f, key: ZERO_KEY })?.replace(`key: ${ZERO_KEY}`, `key: ${KEY_HOLE}`) ?? null;

/* bytes */
export const toHex = u8 => [...u8].map(b => b.toString(16).padStart(2, '0')).join('');
export const fromHex = h => Uint8Array.from(h.match(/../g) || [], x => parseInt(x, 16));
const B64U = /^[A-Za-z0-9_-]+$/;
function fromB64u(s) {
  if (!B64U.test(s) || s.length % 4 === 1) return null;
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}
export const toB64u = u8 => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * Does this look like a private key or a seed? Checked before anything else, and a yes means the text is dropped at once:
 * 64 or 128 hex (with or without 0x) anywhere in it, a 12–24 word phrase of lowercase words, an "nsec1"/"xprv" string,
 * a PEM private key, or a JWK with "d".
 */
export function looksSecret(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return false;
  if (/(^|[^0-9a-f])(0x)?([0-9a-f]{128}|[0-9a-f]{64})([^0-9a-f]|$)/i.test(s)) return true;
  if (/PRIVATE KEY|nsec1|xprv|tprv|"d"\s*:/i.test(s)) return true;
  const words = s.toLowerCase().split(/[\s,]+/).filter(Boolean);
  return words.length >= 12 && words.length <= 24 && words.every(w => /^[a-z]{3,8}$/.test(w));
}

/**
 * The pasted link code → { ok: true, pub (64 hex), sig (128 hex) } | { ok: false, why: 'secret' | 'shape' }.
 * Exact length only: "bbl1." + 128 base64url characters that decode to exactly 96 bytes. Whitespace around it is dropped.
 */
export function parseLinkCode(raw) {
  if (looksSecret(raw)) return { ok: false, why: 'secret' };
  const s = String(raw ?? '').trim();
  const m = /^bbl1\.([A-Za-z0-9_-]{128})$/.exec(s);
  const bytes = m && fromB64u(m[1]);
  if (!bytes || bytes.length !== 96 || toB64u(bytes) !== m[1]) return { ok: false, why: 'shape' };   // canonical base64url only
  return { ok: true, pub: toHex(bytes.subarray(0, 32)), sig: toHex(bytes.subarray(32)) };
}
export const linkCode = (pubHex, sigHex) => 'bbl1.' + toB64u(Uint8Array.from([...fromHex(pubHex), ...fromHex(sigHex)]));

/** "ed25519 · 7f3a…c21e" */
export const fingerprint = key => `ed25519 · ${key.slice(0, 4)}…${key.slice(-4)}`;

/** Can this browser verify Ed25519? Cached. */
let can = null;
export function canEd25519() {
  if (can) return can;
  const s = globalThis.crypto?.subtle;
  const rfc8032 = fromHex('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');   // RFC 8032 test 1's public key
  can = !s ? Promise.resolve(false) : s.importKey('raw', rfc8032, { name: 'Ed25519' }, false, ['verify']).then(() => true, () => false);
  return can;
}

/** Ed25519 over the message bytes → true | false, or null when this browser can't verify (never a pass). */
export async function verifyLink(msg, pubHex, sigHex) {
  if (!msg || !HEX64.test(pubHex) || !/^[0-9a-f]{128}$/.test(sigHex)) return false;
  if (!(await canEd25519())) return null;
  try {
    const k = await crypto.subtle.importKey('raw', fromHex(pubHex), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'Ed25519' }, k, fromHex(sigHex), new TextEncoder().encode(msg));
  } catch { return false; }
}

/** eth_signTypedData_v4's JSON for SetStatusKey. statusKey is a 64-hex key, or ZERO_KEY to unlink. */
export function typedData({ tokenId, key, nonce, deadline }) {
  return JSON.stringify({
    types: TYPES, primaryType: 'SetStatusKey', domain: DOMAIN,
    message: { tokenId: String(tokenId), statusKey: '0x' + key, nonce: String(nonce), deadline: String(deadline) },
  });
}
