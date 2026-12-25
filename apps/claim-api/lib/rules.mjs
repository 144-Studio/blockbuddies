// Name rules for a claim. Pure: no env, no network.
//
//   rules(raw) → { name, display, chainOk, reason }
//     name     names v1 normalize(raw): the form the chain stores and seed32 is hashed from
//     display  names v1 display(name)
//     chainOk  the controller's own rule (seedOf): 1–32 bytes of a–z words, single spaces.
//              Only a chainOk name can be owned, so only those are looked up on-chain.
//     reason   null when the name may be claimed (if it's free); else a short plain reason
//
// Two checks, both must pass:
//   1. fn-card's check() (strict filter, slurs and impersonation,
//      domain and crypto-scam words, leetspeak; imported, never copied)
//   2. the chain's rule (no digits, nothing outside a–z after normalize)
import { check, RAW_MAX } from '../../fn-card/lib/name.mjs';
import { normalize, display, nameHash, MAX_MINT_LENGTH, isGenerated } from '../../names/names.js';

export { RAW_MAX, normalize, display, nameHash };
export const MAX_NAME_BYTES = 32;
const CHAIN_RE = /^[a-z]+( [a-z]+)*$/;

export const REASONS = Object.freeze({
  empty: 'type a name',
  long: `${MAX_NAME_BYTES} letters max`,
  letters: 'letters and spaces only',
  web: 'no web addresses',
  blocked: "that name isn't available",
  taken: 'already claimed',
  reserved: 'saved for agents: it’s a generated name',
});

/** The controller's seedOf() rule. ASCII-only, so characters = bytes. */
export function chainOk(n) {
  return typeof n === 'string' && n.length >= 1 && n.length <= MAX_NAME_BYTES && CHAIN_RE.test(n);
}

export function rules(raw) {
  raw = typeof raw === 'string' ? raw : '';
  // refuse huge input before normalize runs on it
  if (raw.length > RAW_MAX) return { name: '', display: '', chainOk: false, reason: REASONS.long };
  const name = normalize(raw);
  const out = { name, display: name ? display(name) : '', chainOk: chainOk(name), reason: null };
  if (!name) return { ...out, reason: REASONS.empty };
  if (!out.chainOk) {
    const f = check(raw);
    return { ...out, filtered: !f.ok || !!f.blocked, reason: name.length > MAX_MINT_LENGTH ? REASONS.long : REASONS.letters };
  }
  const c = check(raw);
  if (!c.ok) return { ...out, filtered: true, reason: name.split(' ').some(w => w === 'http' || w === 'https' || w === 'www') ? REASONS.web : REASONS.letters };
  if (c.blocked) return { ...out, filtered: true, reason: REASONS.blocked };
  // 2026-10-22: generated names (the frozen list) are agents' default nicknames (kind 1). A custom claim
  // can't take one, or squatters could block future agents' named mints. Owned ones still report as owned.
  if (isGenerated(name)) return { ...out, reason: REASONS.reserved };
  return out;
}
