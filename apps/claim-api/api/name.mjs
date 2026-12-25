// GET /api/name?n=<typed name>[&fresh=<claim tx>]  Block Buddies TESTNET (Base Sepolia 84532). Reads only; never signs.
//   200 { name, display, claimable, owned, tokenId|null, owner|null, reason|null }
//   Cache-Control: public, s-maxage=15, stale-while-revalidate=60; no-store when `fresh` is a tx whose receipt
//   has a Minted event for exactly this name. 503 { error, code: RPC_UNAVAILABLE | CONFIG } if the chain can't be read.
// Env: BB_CHAIN_ID (must be 84532), BB_RPC_URL (default https://sepolia.base.org). See ../README.md.
import { makeHandlers } from '../lib/service.mjs';

let h;
const handlers = () => (h ??= makeHandlers(process.env));
export function GET(request) { return handlers().name(request); }
export function HEAD(request) { return handlers().name(request); }
