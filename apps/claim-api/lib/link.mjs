// Link your agent: the canonical link message v1, the bbl1 link code, strict Ed25519 and the calldata trailer.
// Pure: no env, no network. Shared by POST /api/link (relay) and GET /api/link (re-check from the chain).
//
// The message (UTF-8, LF, no trailing newline; byte for byte the brief's "CANONICAL link message v1"):
//   blockbuddies link v1
//   chain: 84532
//   contract: 0xE784FB38Efc74d633C8f3Fa30cDdD9F45DB7276A
//   token: <decimal>
//   owner: <EIP-55>
//   key: <64 lowercase hex>
//   nonce: <decimal, statusKeyNonces(token) at signing>
//   expires: <UTC ISO to the second, e.g. 2026-10-28T15:04:05Z>
//
// The link code: "bbl1." + base64url (no padding) of pub (32 bytes) ‖ sig (64 bytes): exactly 128 characters.
//
// The trailer, appended to setStatusKeyFor calldata after the canonical ABI encoding (Solidity ignores it):
//   "bbl1" (4 bytes, 0x62626c31) ‖ nonce (uint256, 32 bytes BE) ‖ expires (uint64 unix seconds, 8 bytes BE) ‖ sig (64)
//   = exactly 108 bytes.
import { ed25519 } from '@noble/curves/ed25519';
import { getAddress, isAddress, encodeFunctionData, decodeFunctionData, toFunctionSelector, bytesToHex, hexToBytes } from 'viem';
import { CHAIN_ID, CONTROLLER, controllerAbi } from './chain.mjs';

export const LINK_DOMAIN = 'blockbuddies link v1';
export const CODE_PREFIX = 'bbl1.';
export const TRAILER_MAGIC = '62626c31';                 // "bbl1"
export const TRAILER_BYTES = 4 + 32 + 8 + 64;            // 108
export const SET_STATUS_KEY_SELECTOR = toFunctionSelector('setStatusKeyFor(uint256,bytes32,uint256,bytes)');
const UINT64_MAX = (1n << 64n) - 1n;
const UINT256_MAX = (1n << 256n) - 1n;

// ---- time: UTC ISO to the second, nothing else (no fraction, no offset)
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/;
/** unix seconds → "2026-10-28T15:04:05Z" */
export function isoOf(seconds) {
  return new Date(Number(seconds) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}
/** "2026-10-28T15:04:05Z" → unix seconds (bigint), or null unless it is exactly that form and a real time. */
export function parseIso(s) {
  if (typeof s !== 'string' || !ISO_RE.test(s)) return null;
  const ms = Date.parse(s);
  if (!Number.isFinite(ms) || ms < 0 || isoOf(ms / 1000) !== s) return null;   // 2026-02-30 etc. don't round-trip
  return BigInt(ms / 1000);
}

// ---- the message
const DEC_RE = /^(0|[1-9]\d{0,77})$/;
const HEX32_RE = /^[0-9a-f]{64}$/;
/** Build the canonical message. key is a 0x-hex or bare hex 32-byte key (written lowercase); owner any address form. */
export function linkMessage({ tokenId, owner, key, nonce, expires }) {
  const k = String(key).replace(/^0x/, '').toLowerCase();
  if (!HEX32_RE.test(k)) throw new Error('bad key');
  return [
    LINK_DOMAIN,
    `chain: ${CHAIN_ID}`,
    `contract: ${CONTROLLER}`,
    `token: ${BigInt(tokenId)}`,
    `owner: ${getAddress(owner)}`,
    `key: ${k}`,
    `nonce: ${BigInt(nonce)}`,
    `expires: ${typeof expires === 'string' ? expires : isoOf(expires)}`,
  ].join('\n');
}

const MSG_RE = new RegExp(
  '^blockbuddies link v1\\n' +
  'chain: (0|[1-9]\\d{0,19})\\n' +
  'contract: (0x[0-9a-fA-F]{40})\\n' +
  'token: (0|[1-9]\\d{0,77})\\n' +
  'owner: (0x[0-9a-fA-F]{40})\\n' +
  'key: ([0-9a-f]{64})\\n' +
  'nonce: (0|[1-9]\\d{0,77})\\n' +
  'expires: (\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z)$');
/**
 * Fullmatch the canonical format, for a guide or a checker holding message text. Null unless every line is
 * exact: the domain line, chain 84532, our controller (EIP-55), an EIP-55 owner, a lowercase key, a valid time.
 * A prove message ("blockbuddies prove v1 · …") or any other text never parses.
 */
export function parseLinkMessage(text) {
  if (typeof text !== 'string' || text.length > 600) return null;
  const m = MSG_RE.exec(text);
  if (!m) return null;
  const [, chain, contract, token, owner, key, nonce, expiresIso] = m;
  if (chain !== String(CHAIN_ID) || contract !== CONTROLLER) return null;
  if (!isAddress(owner, { strict: true }) || getAddress(owner) !== owner) return null;
  const expires = parseIso(expiresIso);
  if (expires === null) return null;
  const out = { tokenId: BigInt(token), owner, key: `0x${key}`, nonce: BigInt(nonce), expires };
  if (out.tokenId > UINT256_MAX || out.nonce > UINT256_MAX) return null;
  return linkMessage(out) === text ? out : null;   // belt and braces: rebuilding gives the same bytes
}

// ---- the link code
const CODE_RE = /^bbl1\.[A-Za-z0-9_-]{128}$/;
const b64u = bytes => Buffer.from(bytes).toString('base64url');
/** "bbl1.<base64url(pub‖sig)>" → { pub, sig } (Uint8Array 32 / 64), or null. Exactly 96 bytes, canonical base64url. */
export function parseLinkCode(code) {
  if (typeof code !== 'string' || !CODE_RE.test(code)) return null;
  const body = code.slice(CODE_PREFIX.length);
  const raw = new Uint8Array(Buffer.from(body, 'base64url'));
  if (raw.length !== 96 || b64u(raw) !== body) return null;
  return { pub: raw.slice(0, 32), sig: raw.slice(32) };
}
export function makeLinkCode(pub, sig) { return CODE_PREFIX + b64u(new Uint8Array([...pub, ...sig])); }

// ---- strict Ed25519
function point(bytes) {
  try { return ed25519.ExtendedPoint.fromHex(bytes, false); } catch { return null; }   // zip215=false: y < p, no -0
}
/** A public key we accept: 32 bytes, canonical encoding, on the curve, not of small order. */
export function strictPub(pub) {
  if (!(pub instanceof Uint8Array) || pub.length !== 32) return false;
  const A = point(pub);
  return !!A && !A.isSmallOrder() && bytesToHex(A.toRawBytes()) === bytesToHex(pub);
}
/**
 * RFC 8032 strict verify (@noble/curves 1.9.1, zip215:false: canonical A and R, s < L, small-order A refused),
 * plus our own refusals: a non-canonical or small-order key, a non-canonical or small-order R.
 */
export function strictVerify(sig, msg, pub) {
  try {
    if (!(sig instanceof Uint8Array) || sig.length !== 64 || !strictPub(pub)) return false;
    const R = point(sig.slice(0, 32));
    if (!R || R.isSmallOrder() || bytesToHex(R.toRawBytes()) !== bytesToHex(sig.slice(0, 32))) return false;
    const m = typeof msg === 'string' ? new TextEncoder().encode(msg) : msg;
    return ed25519.verify(sig, m, pub, { zip215: false });
  } catch { return false; }
}

// ---- the trailer
/** The 108-byte trailer as 0x-hex. */
export function encodeTrailer({ nonce, expires, sig }) {
  const n = BigInt(nonce), e = BigInt(expires);
  if (n < 0n || n > UINT256_MAX || e < 0n || e > UINT64_MAX || !(sig instanceof Uint8Array) || sig.length !== 64) throw new Error('bad trailer');
  return `0x${TRAILER_MAGIC}${n.toString(16).padStart(64, '0')}${e.toString(16).padStart(16, '0')}${bytesToHex(sig).slice(2)}`;
}
/** Exactly 108 bytes with the magic → { nonce, expires, sig }, or null. */
export function parseTrailer(hex) {
  if (typeof hex !== 'string' || !/^0x[0-9a-fA-F]*$/.test(hex) || hex.length !== 2 + TRAILER_BYTES * 2) return null;
  const h = hex.slice(2).toLowerCase();
  if (h.slice(0, 8) !== TRAILER_MAGIC) return null;
  return { nonce: BigInt('0x' + h.slice(8, 72)), expires: BigInt('0x' + h.slice(72, 88)), sig: hexToBytes('0x' + h.slice(88)) };
}

/**
 * The strict reader for one transaction, against the StatusKeySet event that pointed at it:
 *   tx.to == controller, selector == setStatusKeyFor, the input is the canonical ABI encoding followed by
 *   nothing (→ { trailer: null }) or by exactly one well-formed trailer, and the decoded tokenId and statusKey
 *   equal the event's. Anything else (another selector, a contract or multicall in between, a malformed or
 *   padded encoding, a bad trailer) → null.
 */
export function readConsentTx(tx, event) {
  try {
    if (!tx || typeof tx.input !== 'string' || !tx.to || getAddress(tx.to) !== CONTROLLER) return null;
    const input = tx.input.toLowerCase();
    if (!input.startsWith(SET_STATUS_KEY_SELECTOR.toLowerCase())) return null;
    const { functionName, args } = decodeFunctionData({ abi: controllerAbi, data: input });
    if (functionName !== 'setStatusKeyFor') return null;
    const [tokenId, statusKey, deadline, ownerSig] = args;
    const canon = encodeFunctionData({ abi: controllerAbi, functionName, args }).toLowerCase();
    if (!input.startsWith(canon)) return null;
    if (tokenId !== BigInt(event.tokenId) || statusKey.toLowerCase() !== String(event.statusKey).toLowerCase()) return null;
    const rest = input.slice(canon.length);
    if (rest.length === 0) return { tokenId, statusKey, deadline, ownerSig, trailer: null };
    const trailer = parseTrailer('0x' + rest);
    return trailer ? { tokenId, statusKey, deadline, ownerSig, trailer } : null;
  } catch { return null; }
}
