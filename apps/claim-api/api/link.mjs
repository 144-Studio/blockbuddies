// /api/link  Block Buddies TESTNET (Base Sepolia 84532). Link your agent's Ed25519 key to a buddy (statusKey).
//   POST { tokenId, code: "bbl1.…", expires: "<UTC ISO>", deadline, ownerSig }   link
//   POST { tokenId, unlink: true, deadline, ownerSig }                             unlink (statusKey = 0)
//     200 { tx, tokenId, statusKey, fresh }   no-store
//     400 BAD_REQUEST | BAD_LINK | EXPIRED · 403 NOT_OWNER · 429 TOKEN_LINK_CAP | LINK_DAILY_CAP
//     503 LINK_CAP_UNCOUNTABLE | PAUSED | BUSY | RPC_UNAVAILABLE | CONFIG | RELAYER_LOW | FAILED | PENDING   all as { error, code }
//   GET ?token=<id>[&fresh=<tx>]   reads only, never signs
//     200 { tokenId, statusKey, owner, linked, reason, sig, nonce, expires, tx, nextNonce }
//     Cache-Control: public, s-maxage=15, stale-while-revalidate=60 (no-store with a `fresh` tx hash)
// Env: BB_CHAIN_ID, BB_RPC_URL (archive reads); POST also BB_LINK_RELAYER_KEY (its own relayer, never the claim one)
// and, when set, BB_RELAYER_KEY / BB_ATTESTER_KEY only to refuse a link relayer equal to either. See ../README.md.
import { makeHandlers } from '../lib/service.mjs';

let h;
const handlers = () => (h ??= makeHandlers(process.env));
export function GET(request) { return handlers().link(request); }
export function HEAD(request) { return handlers().link(request); }
export function POST(request) { return handlers().link(request); }
