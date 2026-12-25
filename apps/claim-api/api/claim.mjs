// POST /api/claim  { "name": "<typed name>", "to": "0x…" }  Block Buddies TESTNET (Base Sepolia 84532).
//   200 { tx, tokenId, name, display, fresh }   no-store
//   400 BAD_REQUEST | BAD_NAME | BAD_ADDRESS · 409 NAME_TAKEN · 429 WALLET_CAP | ADDRESS_DAILY_CAP | DAILY_CAP
//   503 PAUSED | BUSY | RPC_UNAVAILABLE | CONFIG | RELAYER_LOW | FAILED | PENDING        all as { error, code }
// No signature from the claimer: the attester signs a Genesis (kind 0) MintRequest and the relayer pays gas.
// Env: BB_CHAIN_ID, BB_RPC_URL, BB_ATTESTER_KEY, BB_RELAYER_KEY. See ../README.md.
import { makeHandlers } from '../lib/service.mjs';

let h;
const handlers = () => (h ??= makeHandlers(process.env));
export function POST(request) { return handlers().claim(request); }
export function GET(request) { return handlers().claim(request); }   // 405
