// The claim server: GET /api/name, POST /api/claim and GET|POST /api/link as Web Request → Response handlers.
//
//   makeHandlers(env, opts) → { name(request), claim(request), link(request) }
//
// env is process.env in production and a plain object in tests. opts is for tests only:
//   now()          clock in ms (default Date.now), used for the deadline
//   windowBlocks   the per-address window in blocks (default 43,200: 24 h of 2 s Base blocks)
//   linkWindowBlocks, maxLinksPerDay, maxLinksPerToken   the link caps' window and limits (defaults below)
//
//   scanBudgetMs, maxScanCalls, scanBackoffMs, maxCapTxLookups   the cap scans' bounds (defaults below)
//   controllerDeployBlock   the first block with controller code (default CONTROLLER_DEPLOY_BLOCK)
//
// Fail closed: any error is a clean JSON { error, code } with 400/409/429/503 and no mint. Nothing here
// logs or returns a key, a raw signature, an RPC URL or a stack: logs are one fixed code word per failure.
import { BaseError, ContractFunctionRevertedError, ContractFunctionZeroDataError, decodeEventLog, recoverTypedDataAddress, bytesToHex, hexToBytes, toFunctionSelector } from 'viem';
import { rules, REASONS, nameHash } from './rules.mjs';
import {
  CONTROLLER, TOKEN, CHAIN_ID, CONTROLLER_DEPLOY_BLOCK, KIND_GENESIS, ZERO32, NAME_KEY, controllerAbi, tokenAbi, domain, mintRequestTypes,
  ConfigError, readConfig, readClaimConfig, readLinkConfig, addressOf, publicClient, walletClient, mintRequest, parseRecipient,
  STATUS_KEY, setStatusKeyTypes,
} from './chain.mjs';
import { linkMessage, parseLinkCode, parseIso, isoOf, strictVerify, encodeTrailer, readConsentTx } from './link.mjs';

export const DEADLINE_SECONDS = 300;           // 5 minutes or less
export const MAX_PER_ADDRESS_PER_DAY = 3;      // per `to`, rolling ~24 h, on top of the contract's 10
export const MAX_GENESIS_PER_WALLET = 10n;
export const WINDOW_BLOCKS = 43_200;           // 24 h of 2 s Base blocks
export const MIN_RELAYER_WEI = 200_000_000_000_000n; // 0.0002 ETH: ~30 testnet mints at measured prices
export const RECEIPT_TIMEOUT_MS = 25_000;
export const MAX_QUEUE = 8;                    // requests waiting on one of this instance's locks before we say "busy"
export const LINK_WINDOW_SECONDS = 900;       // expires and deadline ≤ now + 15 min
export const MAX_LINKS_PER_TOKEN_PER_DAY = 3;  // relayed setStatusKeyFor per token, rolling ~24 h (links only refused; unlinks exempt)
export const MAX_LINKS_PER_DAY = 50;           // relayed setStatusKeyFor in total, rolling ~24 h (separate from claims)
export const MAX_CAP_TX_LOOKUPS = 200;         // StatusKeySet txs we will look up per cap check; more → refuse (fail closed)
// Cap-scan bounds, per cap check (one per request). Out of budget → 503 RPC_UNAVAILABLE, never "under cap".
export const SCAN_MAX_CALLS = 240;             // RPC calls (getLogs, getTransaction, reads), retries included: 200 lookups + chunks
export const SCAN_BUDGET_MS = 12_000;          // wall time, backoff included. claim/link run up to 60 s; the receipt wait is 25 s
export const SCAN_CONCURRENCY = 6;             // calls in flight at once
export const SCAN_BACKOFF_MS = 500;            // first wait after a 429 on a call; doubles per retry while it still fits
const NAME_CACHE = 'public, s-maxage=15, stale-while-revalidate=60';
const NO_STORE = 'no-store';
const BASE = { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
const TX_RE = /^0x[0-9a-fA-F]{64}$/;

export class ClaimError extends Error {
  constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra; }
}
const E = {
  badJson: () => new ClaimError(400, 'BAD_REQUEST', 'send JSON: { "name": "...", "to": "0x..." }'),
  badAddress: () => new ClaimError(400, 'BAD_ADDRESS', 'that address is not valid'),
  badName: reason => new ClaimError(400, 'BAD_NAME', reason),
  taken: () => new ClaimError(409, 'NAME_TAKEN', REASONS.taken),
  walletCap: () => new ClaimError(429, 'WALLET_CAP', 'this address already has 10 Genesis buddies'),
  addressDay: () => new ClaimError(429, 'ADDRESS_DAILY_CAP', `this address has had ${MAX_PER_ADDRESS_PER_DAY} claims today; try again tomorrow`),
  paused: () => new ClaimError(503, 'PAUSED', 'Claims are paused'),
  dailyCap: () => new ClaimError(429, 'DAILY_CAP', 'Claims are paused for today'),
  busy: () => new ClaimError(503, 'BUSY', 'busy, try again'),
  // three outages, one message: the code says which, the body never carries a value
  rpc: () => new ClaimError(503, 'RPC_UNAVAILABLE', 'claims are unavailable right now'),
  config: () => new ClaimError(503, 'CONFIG', 'claims are unavailable right now'),
  relayerLow: () => new ClaimError(503, 'RELAYER_LOW', 'claims are unavailable right now'),
  failed: () => new ClaimError(503, 'FAILED', 'the claim did not go through; nothing was minted, try again'),
  // link
  linkJson: () => new ClaimError(400, 'BAD_REQUEST', 'send JSON: { "tokenId", "code", "expires", "deadline", "ownerSig" } or { "tokenId", "unlink": true, "deadline", "ownerSig" }'),
  noToken: () => new ClaimError(400, 'BAD_REQUEST', 'that buddy does not exist'),
  badLink: () => new ClaimError(400, 'BAD_LINK', "This code doesn't match this buddy, or it expired. Ask your agent to sign again."),
  expired: () => new ClaimError(400, 'EXPIRED', 'this request has expired or runs too long; sign again'),
  notOwner: () => new ClaimError(403, 'NOT_OWNER', 'the wallet signature is not from this buddy’s owner'),
  tokenLinkCap: () => new ClaimError(429, 'TOKEN_LINK_CAP', `this buddy has had ${MAX_LINKS_PER_TOKEN_PER_DAY} key changes today; try again tomorrow`),
  linkDailyCap: () => new ClaimError(429, 'LINK_DAILY_CAP', 'Linking is paused for today'),
  linkUncountable: () => new ClaimError(503, 'LINK_CAP_UNCOUNTABLE', 'Linking is paused right now; try again later'),
  linkPaused: () => new ClaimError(503, 'PAUSED', 'Linking is paused'),
  linkRpc: () => new ClaimError(503, 'RPC_UNAVAILABLE', 'linking is unavailable right now'),
  linkConfig: () => new ClaimError(503, 'CONFIG', 'linking is unavailable right now'),
  linkRelayerLow: () => new ClaimError(503, 'RELAYER_LOW', 'linking is unavailable right now'),
  linkFailed: () => new ClaimError(503, 'FAILED', 'the link did not go through; nothing changed, try again'),
};

const json = (status, body, cache) => new Response(JSON.stringify(body), { status, headers: { ...BASE, 'Cache-Control': cache } });
const fail = e => json(e.status, { error: e.message, code: e.code, ...(e.extra || {}) }, NO_STORE);
const log = code => console.error(`[claim-api] ${code}`);   // one fixed word; never an error object
// A thrown non-ClaimError: a config error → CONFIG; anything else (a read, a cap scan that gave up) → RPC_UNAVAILABLE.
function outage(e, op, config, rpc) {
  log(e instanceof ConfigError ? `${op}:config: ${e.message}` : e instanceof ScanLimit ? `${op}:cap:${e.reason}` : `${op}:rpc`);
  return fail(e instanceof ConfigError ? config() : rpc());
}

// The revert name inside a viem error, or null. (Walks the cause chain; reads no messages.)
function revertName(err) {
  if (!(err instanceof BaseError)) return null;
  const r = err.walk(e => e instanceof ContractFunctionRevertedError);
  return r?.data?.errorName ?? null;
}
// Internal text of an error chain, used only for matching. Never logged or returned.
function errText(err) {
  const parts = [];
  for (let e = err, i = 0; e && i < 10; e = e.cause, i++) parts.push(e.details, e.shortMessage, e.message, e.name);
  return parts.filter(Boolean).join(' | ');
}
const NONCE_RE = /nonce too low|nonce too high|nonce has already been used|replacement transaction underpriced|already known|known transaction|nonce.*(conflict|mismatch)|NonceTooLow|NonceTooHigh/i;
const FUNDS_RE = /insufficient funds|InsufficientFunds/i;

/** What a failed send means for the caller: 'BUSY' (nonce race, no retry), 'RELAYER_LOW' (relayer out of gas money) or 'FAILED'. */
export function sendFailure(err) {
  const t = errText(err);
  return NONCE_RE.test(t) ? 'BUSY' : FUNDS_RE.test(t) ? 'RELAYER_LOW' : 'FAILED';
}

// A cap scan that ran out of budget (calls, time, 429s) or read an incomplete page. Thrown, never "under cap":
// the handler answers 503 RPC_UNAVAILABLE and logs <op>:cap:<reason>.
export class ScanLimit extends Error { constructor(reason) { super(reason); this.reason = reason; } }
const RATE_RE = /too many requests|rate.?limit|throttl|exceeded the (rate|quota)|request limit/i;
/** A 429 or a provider's rate-limit error, anywhere in the cause chain. */
export function rateLimited(err) {
  for (let e = err, i = 0; e && i < 10; e = e.cause, i++) if (e.status === 429 || e.code === 429) return true;
  return RATE_RE.test(errText(err));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const SET_STATUS_KEY_FOR = toFunctionSelector('setStatusKeyFor(uint256,bytes32,uint256,bytes)');

const REVERTS = {
  NameTaken: E.taken, GenesisCapReached: E.walletCap, DailyCapReached: E.dailyCap, Paused: E.paused,
};
const LINK_REVERTS = { Expired: E.expired, BadSignature: E.notOwner, Paused: E.linkPaused };
const DEC_RE = /^(0|[1-9]\d{0,77})$/;
const SIG65_RE = /^0x[0-9a-fA-F]{130}$/;
const UINT256_MAX = (1n << 256n) - 1n;
const MAX_ISO_SECONDS = 253_402_300_799n;   // 9999-12-31T23:59:59Z
/** A JSON integer (safe) or a decimal string → bigint in uint256, else null. */
function uint(v) {
  if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 0 ? BigInt(v) : null;
  if (typeof v === 'string' && DEC_RE.test(v)) { const b = BigInt(v); return b <= UINT256_MAX ? b : null; }
  return null;
}
const num = b => (b <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(b) : b.toString());

export function makeHandlers(env, opts = {}) {
  const now = opts.now ?? Date.now;
  const windowBlocks = BigInt(opts.windowBlocks ?? WINDOW_BLOCKS);
  const linkWindowBlocks = BigInt(opts.linkWindowBlocks ?? WINDOW_BLOCKS);
  const maxLinksPerDay = opts.maxLinksPerDay ?? MAX_LINKS_PER_DAY;
  const maxLinksPerToken = opts.maxLinksPerToken ?? MAX_LINKS_PER_TOKEN_PER_DAY;
  const scanBudgetMs = opts.scanBudgetMs ?? SCAN_BUDGET_MS, maxScanCalls = opts.maxScanCalls ?? SCAN_MAX_CALLS;
  const scanBackoffMs = opts.scanBackoffMs ?? SCAN_BACKOFF_MS, maxCapTxLookups = opts.maxCapTxLookups ?? MAX_CAP_TX_LOOKUPS;
  const deployBlock = BigInt(opts.controllerDeployBlock ?? CONTROLLER_DEPLOY_BLOCK);   // per-chain config (chain.mjs)

  // ---- lazy, memoized setup. A config error is permanent for this instance; an RPC error is retried next time.
  let readCfg, readErr, client, scanClient, chainChecked = false;
  function reader() {
    if (readErr) throw readErr;
    if (!readCfg) {
      try { readCfg = readConfig(env); } catch (e) { readErr = e; throw e; }
      client = publicClient(readCfg);
      scanClient = publicClient(readCfg, { retryCount: 0 });
    }
    return client;
  }
  async function readReady() {
    const c = reader();
    if (!chainChecked) {
      const id = await c.getChainId();
      if (id !== CHAIN_ID) { readErr = new ConfigError('RPC chain id is not 84532'); throw readErr; }
      chainChecked = true;
    }
    return c;
  }
  let claimCfg, claimErr, wallet, claimReady = false;
  async function claimSetup() {
    if (claimErr) throw claimErr;
    const c = await readReady();
    if (!claimCfg) {
      try { claimCfg = readClaimConfig(env); } catch (e) { claimErr = e; throw e; }
      wallet = walletClient(claimCfg, claimCfg.relayer);
    }
    if (!claimReady) {
      const [attester, token] = await Promise.all([
        c.readContract({ address: CONTROLLER, abi: controllerAbi, functionName: 'attester' }),
        c.readContract({ address: CONTROLLER, abi: controllerAbi, functionName: 'token' }),
      ]);
      if (attester !== claimCfg.attester.address) { claimErr = new ConfigError('BB_ATTESTER_KEY does not derive to the controller attester()'); throw claimErr; }
      if (token !== TOKEN) { claimErr = new ConfigError('controller token() is not the expected token'); throw claimErr; }
      claimReady = true;
    }
    return { c, cfg: claimCfg, wallet };
  }
  // POST /api/link has its own relayer (BB_LINK_RELAYER_KEY), never the claim relayer: its own key, nonces and lock.
  // It needs no attester key; it refuses a link relayer that is the claim relayer, the attester key or attester().
  let linkCfg, linkErr, linkWallet, linkReady = false;
  async function linkSetup() {
    if (linkErr) throw linkErr;
    const c = await readReady();
    if (!linkCfg) {
      try { linkCfg = readLinkConfig(env); } catch (e) { linkErr = e; throw e; }
      linkWallet = walletClient(linkCfg, linkCfg.linkRelayer);
    }
    if (!linkReady) {
      const [attester, token] = await Promise.all([
        c.readContract({ address: CONTROLLER, abi: controllerAbi, functionName: 'attester' }),
        c.readContract({ address: CONTROLLER, abi: controllerAbi, functionName: 'token' }),
      ]);
      if (attester === linkCfg.linkRelayer.address) { linkErr = new ConfigError('BB_LINK_RELAYER_KEY must not be the controller attester()'); throw linkErr; }
      if (token !== TOKEN) { linkErr = new ConfigError('controller token() is not the expected token'); throw linkErr; }
      linkReady = true;
    }
    return { c, relayer: linkCfg.linkRelayer, wallet: linkWallet };
  }

  // ---- one send at a time per relayer per instance (serialized, no retry loop). Claims and links have
  // separate relayers, so separate locks: a link never waits on a claim, and their nonces never clash.
  function lock() {
    let tail = Promise.resolve(), queued = 0;
    return fn => {
      if (queued >= MAX_QUEUE) return Promise.reject(E.busy());
      queued++;
      const run = tail.then(fn);
      tail = run.catch(() => {}).finally(() => { queued--; });
      return run;
    };
  }
  const serialized = lock(), serializedLink = lock();

  // ---- chain reads
  const ctl = (c, functionName, args) => c.readContract({ address: CONTROLLER, abi: controllerAbi, functionName, args });
  async function ownerOf(c, tokenId) {
    try { return await c.readContract({ address: TOKEN, abi: tokenAbi, functionName: 'ownerOf', args: [tokenId] }); }
    catch (e) { if (revertName(e) || /revert/i.test(errText(e))) return null; throw e; }   // burned: still taken, no owner
  }
  async function lookup(c, name, blockNumber) {
    const [tokenId, taken] = await c.readContract({ address: CONTROLLER, abi: controllerAbi, functionName: 'tokenOfName', args: [name], ...(blockNumber ? { blockNumber } : {}) });
    if (!taken) return { taken: false };
    return { taken: true, tokenId, owner: await ownerOf(c, tokenId) };
  }

  // A receipt's Minted event (from the controller) for exactly this name, or null.
  function mintedInReceipt(receipt, name) {
    if (receipt.status !== 'success') return null;
    for (const l of receipt.logs) {
      if (l.address.toLowerCase() !== CONTROLLER.toLowerCase()) continue;
      try {
        const ev = decodeEventLog({ abi: controllerAbi, data: l.data, topics: l.topics });
        if (ev.eventName === 'Minted' && ev.args.name === name) return { tokenId: ev.args.tokenId, to: ev.args.to };
      } catch { /* another controller event */ }
    }
    return null;
  }
  const mintedIn = async (c, tx, name) => mintedInReceipt(await c.getTransactionReceipt({ hash: tx }), name);

  // ---- cap scans. Each cap check gets one budget: every RPC call goes through call(), at most maxScanCalls of them
  // (retries count), SCAN_CONCURRENCY in flight, all inside scanBudgetMs (a slow call is cut off at the deadline). A 429
  // waits scanBackoffMs, doubling, and retries only while the wait still fits; any other error throws. Out of budget
  // throws ScanLimit. kill() makes every later call throw at once, so nothing keeps reading after the answer.
  function scanBudget() {
    const end = Date.now() + scanBudgetMs, queue = [];
    let calls = 0, active = 0, dead = null;
    const left = () => end - Date.now();
    const kill = reason => { dead ??= new ScanLimit(reason); queue.splice(0).forEach(r => r()); return dead; };
    async function call(fn) {
      for (let wait = scanBackoffMs; ; wait *= 2) {
        while (!dead && active >= SCAN_CONCURRENCY) await new Promise(r => queue.push(r));
        if (dead) throw dead;
        if (calls >= maxScanCalls) throw kill('calls');
        if (left() <= 0) throw kill('time');
        calls++; active++;
        let timer, err;
        try {
          const p = fn(); p.catch(() => {});
          return await Promise.race([p, new Promise((_, rej) => { timer = setTimeout(() => rej(new ScanLimit('time')), left()); })]);
        } catch (e) { err = e; } finally { clearTimeout(timer); active--; queue.shift()?.(); }
        if (err instanceof ScanLimit) throw kill(err.reason);
        if (!rateLimited(err)) throw err;
        if (wait >= left()) throw kill('rate');
        await sleep(wait);
      }
    }
    return { call, kill: () => kill('done'), get calls() { return calls; } };
  }
  // A controller counter at a past block, through the budget. Before the controller was deployed it is 0 by
  // definition, with no read. After that, an empty (0x) answer is an RPC fault, never 0: a provider that answers 0x
  // for both ends of the window plus an empty page would otherwise pass a completeness check.
  async function ctlAt(b, functionName, args, blockNumber) {
    if (blockNumber < deployBlock) return 0n;
    try { return await b.call(() => scanClient.readContract({ address: CONTROLLER, abi: controllerAbi, functionName, args, blockNumber })); }
    catch (e) { if (e instanceof BaseError && e.walk(x => x instanceof ContractFunctionZeroDataError)) throw new ScanLimit('zero'); throw e; }
  }
  // An address's tx count (nonce) at a past block, through the budget.
  const txCountAt = async (b, address, blockNumber) => BigInt(await b.call(() => scanClient.getTransactionCount({ address, blockNumber })));   // viem returns a number

  // The chunk adapts to the getLogs range limit the RPC states (public sepolia.base.org: 200 blocks).
  let logRange = 10_000n;
  // One getLogs call on the controller, or null when the RPC states a smaller range limit (logRange shrinks; redo).
  async function logsChunk(b, params, from, to_) {
    try { return await b.call(() => scanClient.getLogs({ address: CONTROLLER, ...params, fromBlock: from, toBlock: to_ })); }
    catch (e) {
      if (e instanceof ScanLimit) throw e;
      const m = errText(e).match(/limited to a (\d+) range|range (?:limit|is limited)[^\d]*(\d+)|max(?:imum)? (?:block )?range[^\d]*(\d+)/i);
      const lim = m ? BigInt(m[1] || m[2] || m[3]) : null;
      if (lim && lim < to_ - from + 1n) { logRange = lim; return null; }
      if (!lim && to_ - from + 1n > 200n && /range|too many|limit/i.test(errText(e))) { logRange = 200n; return null; }
      throw e;
    }
  }
  // Spans of up to 6 chunks, newest first, from hi down to floor; and the next hi.
  function spansFrom(hi, floor) {
    const spans = [];
    let h = hi;
    for (let i = 0; i < 6 && h >= floor; i++) { const lo = h - logRange + 1n > floor ? h - logRange + 1n : floor; spans.push([lo, h]); h = lo - 1n; }
    return { spans, next: h };
  }

  // Per-address cap, stateless: relayed Genesis Minted events to `to` in the last windowBlocks blocks.
  // Shortcut (exact): genesisMinted(to) counts every Genesis mint ever, so below the cap there is nothing to scan.
  // Otherwise scan backwards from the head and stop at the cap. A scan that reaches the floor must have seen every
  // Genesis mint to `to` in the window (one Minted each): genesisMinted(to) at the head minus at floor − 1. Fewer
  // means a short or empty page: refuse (ScanLimit 'short'), never "under cap".
  async function atAddressCap(to, genesisMinted, head) {
    if (genesisMinted < BigInt(MAX_PER_ADDRESS_PER_DAY)) return false;
    const b = scanBudget();
    try {
      const floor = head > windowBlocks ? head - windowBlocks + 1n : 0n;
      const event = controllerAbi.find(x => x.type === 'event' && x.name === 'Minted');
      let found = 0, genesis = 0n, hi = head;
      while (hi >= floor) {
        const { spans, next } = spansFrom(hi, floor);
        const res = await Promise.all(spans.map(([lo, h2]) => logsChunk(b, { event, args: { to } }, lo, h2)));
        if (res.some(r => r === null)) continue;   // range shrank: redo this stretch with the new chunk
        for (const logs of res) for (const l of logs) if (l.args.kind === KIND_GENESIS) { genesis++; if (l.args.relayed) found++; }
        if (found >= MAX_PER_ADDRESS_PER_DAY) return true;
        hi = next;
      }
      const [atHead, atFloor] = await Promise.all([ctlAt(b, 'genesisMinted', [to], head), floor > 0n ? ctlAt(b, 'genesisMinted', [to], floor - 1n) : 0n]);
      if (genesis !== atHead - atFloor) throw new ScanLimit('short');
      return false;
    } finally { b.kill(); }
  }

  // ---------------------------------------------------------------- GET /api/name?n=<typed name>[&fresh=<tx>]
  async function name(request) {
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { ...BASE, Allow: 'GET, HEAD', 'Cache-Control': NO_STORE } });
      const q = new URL(request.url).searchParams;
      const r = rules(q.get('n') ?? '');
      // never echo a filtered name back (a UI that renders display would show the slur); owned ones are public on chain anyway
      // display only for claimable and saved-for-agents names (and owned, below); every refused name gets ''
      const shown = (r.reason === null || r.reason === REASONS.reserved) ? { name: r.name, display: r.display } : { name: '', display: '' };
      const body = { ...shown, claimable: false, owned: false, tokenId: null, owner: null, reason: r.reason };
      if (!r.chainOk) return json(200, body, NAME_CACHE);    // can never be on-chain: no RPC call
      const c = await readReady();
      let cache = NAME_CACHE, minted = null;
      const fresh = q.get('fresh');
      if (fresh && TX_RE.test(fresh)) {
        try { minted = await mintedIn(c, fresh, r.name); } catch { minted = null; }
        if (minted) cache = NO_STORE;
      }
      let l = await lookup(c, r.name);
      // A lagging RPC node may not have the block yet: trust the receipt's own event.
      if (!l.taken && minted) l = { taken: true, tokenId: minted.tokenId, owner: minted.to };
      if (l.taken) return json(200, { ...body, name: r.name, display: r.display, owned: true, tokenId: Number(l.tokenId), owner: l.owner, reason: REASONS.taken }, cache);
      return json(200, { ...body, claimable: r.reason === null }, cache);
    } catch (e) {
      return outage(e, 'name', E.config, E.rpc);
    }
  }

  // ---------------------------------------------------------------- POST /api/claim { name, to }
  async function claimOnce(raw, toRaw) {
    const to = parseRecipient(toRaw);
    if (!to) throw E.badAddress();
    const r = rules(raw);
    if (!r.chainOk) throw E.badName(r.reason);
    const { c, cfg, wallet: w } = await claimSetup();
    const forbidden = [CONTROLLER, TOKEN, cfg.attester.address, cfg.relayer.address, addressOf(env, 'BB_LINK_RELAYER_KEY')].filter(Boolean);
    if (/^0x0{40}$/i.test(to) || forbidden.includes(to)) throw E.badAddress();

    return serialized(async () => {
      // Every check again, inside the lock, against the chain as it is now.
      const [paused, cap, today, genesis, [, taken], nonce, balance, head] = await Promise.all([
        ctl(c, 'paused'), ctl(c, 'dailyRelayCap'), ctl(c, 'relayedToday'), ctl(c, 'genesisMinted', [to]),
        ctl(c, 'tokenOfName', [r.name]), ctl(c, 'nonces', [to]), c.getBalance({ address: cfg.relayer.address }), c.getBlockNumber(),
      ]);
      if (taken) throw E.taken();
      if (r.reason) throw E.badName(r.reason);
      if (paused) throw E.paused();
      if (today >= cap) throw E.dailyCap();
      if (genesis >= MAX_GENESIS_PER_WALLET) throw E.walletCap();
      if (await atAddressCap(to, genesis, head)) throw E.addressDay();
      if (balance < MIN_RELAYER_WEI) { log('claim:relayer-low'); throw E.relayerLow(); }

      const deadline = BigInt(Math.floor(now() / 1000) + DEADLINE_SECONDS);
      const message = mintRequest({ to, seed32: nameHash(r.name), nonce, deadline });
      const sig = await cfg.attester.signTypedData({ domain, types: mintRequestTypes, primaryType: 'MintRequest', message });
      const args = [to, KIND_GENESIS, r.name, ZERO32, ZERO32, deadline, sig];

      let request;
      try {
        ({ request } = await c.simulateContract({ address: CONTROLLER, abi: controllerAbi, functionName: 'mintFor', args, account: cfg.relayer }));
      } catch (e) {
        const rn = revertName(e);
        log(`claim:simulate:${rn ?? 'error'}`);
        if (REVERTS[rn]) throw REVERTS[rn]();
        if (FUNDS_RE.test(errText(e))) throw E.relayerLow();
        throw E.failed();
      }

      let tx;
      try {
        const pending = await c.getTransactionCount({ address: cfg.relayer.address, blockTag: 'pending' });
        tx = await w.writeContract({ ...request, nonce: pending });
      } catch (e) {
        const f = sendFailure(e);
        log(`claim:send:${f}`);
        throw f === 'BUSY' ? E.busy() : f === 'RELAYER_LOW' ? E.relayerLow() : E.failed();
      }

      let receipt;
      try { receipt = await c.waitForTransactionReceipt({ hash: tx, timeout: RECEIPT_TIMEOUT_MS, pollingInterval: 1_000 }); }
      catch { log('claim:receipt:timeout'); throw new ClaimError(503, 'PENDING', 'the claim was sent but is not confirmed yet; check again shortly', { tx, fresh: tx }); }
      if (receipt.status !== 'success') { log('claim:receipt:reverted'); throw E.failed(); }
      const m = mintedInReceipt(receipt, r.name);
      if (!m) { log('claim:receipt:no-event'); throw E.failed(); }
      return { tx, tokenId: Number(m.tokenId), name: r.name, display: r.display, fresh: tx };
    });
  }

  async function claim(request) {
    try {
      if (request.method !== 'POST') return new Response(null, { status: 405, headers: { ...BASE, Allow: 'POST', 'Cache-Control': NO_STORE } });
      if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) throw E.badJson();
      const text = await request.text();
      if (text.length > 2048) throw E.badJson();
      let body;
      try { body = JSON.parse(text); } catch { throw E.badJson(); }
      if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.name !== 'string' || typeof body.to !== 'string') throw E.badJson();
      return json(200, await claimOnce(body.name, body.to), NO_STORE);
    } catch (e) {
      if (e instanceof ClaimError) return fail(e);
      return outage(e, 'claim', E.config, E.rpc);
    }
  }

  // ================================================================ link your agent

  // Link caps, stateless. Both caps count the LINK relayer's setStatusKeyFor txs in the last linkWindowBlocks blocks,
  // links and unlinks alike. An unlink obeys only the global cap (perToken false): an owner can always take a key off
  // their buddy unless linking is paused for today.
  // Global: the link relayer sends nothing but setStatusKeyFor, one StatusKeySet each, so its
  // nonce at the head minus at floor − 1 is an upper bound on the global tally (two archive reads, no log scan).
  // ≥ maxLinksPerDay → 'global' (fail closed: a reverted tx over-counts). Below it the global cap can't be reached.
  // 0 is the natural wrong answer of a node without that state: the head nonce must be within MAX_QUEUE of
  // the relayer's live nonce, read beside the head (`live`), or the request refuses (fail closed).
  // Per-token: skipped when statusKeyNonces(tokenId) < maxLinksPerToken (exact: every relayed change bumps it).
  // Otherwise StatusKeySet logs for this token only, each tx looked up once and counted if the link relayer sent it.
  // A scan that reaches the floor must have seen every direct setStatusKeyFor for the token in the window (one
  // StatusKeySet each): statusKeyNonces at the head minus at floor − 1. Fewer means a short or empty page: refuse.
  // → 'global' | 'token' | 'uncountable' (more than maxCapTxLookups txs) | null. Read errors and ScanLimit throw.
  async function atLinkCaps(tokenId, head, relayerAddr, perToken, live) {
    const b = scanBudget();
    try {
      const floor = head > linkWindowBlocks ? head - linkWindowBlocks + 1n : 0n;
      const [rHead, rFloor] = await Promise.all([txCountAt(b, relayerAddr, head), floor > 0n ? txCountAt(b, relayerAddr, floor - 1n) : 0n]);
      if (rFloor > rHead) throw new ScanLimit('short');   // a nonce never goes down
      if (rHead + BigInt(MAX_QUEUE) < BigInt(live)) throw new ScanLimit('short');   // an archive nonce far below the live one: no state
      if (rHead - rFloor >= BigInt(maxLinksPerDay)) return 'global';
      if (!perToken) return null;
      const event = controllerAbi.find(x => x.type === 'event' && x.name === 'StatusKeySet');
      const relayer = relayerAddr.toLowerCase(), controller = CONTROLLER.toLowerCase();
      const seen = new Map();          // tx hash → { from, direct: a call straight to setStatusKeyFor }
      let mine = 0, direct = 0n, lookups = 0, hi = head;
      while (hi >= floor) {
        const { spans, next } = spansFrom(hi, floor);
        const res = await Promise.all(spans.map(([lo, h2]) => logsChunk(b, { event, args: { tokenId } }, lo, h2)));
        if (res.some(r => r === null)) continue;
        const logs = res.flat().filter(l => l.args.tokenId === tokenId);
        const fresh = [...new Set(logs.map(l => l.transactionHash))].filter(t => !seen.has(t));
        lookups += fresh.length;
        if (lookups > maxCapTxLookups) { log('link:cap:lookups'); return 'uncountable'; }
        const txs = await Promise.all(fresh.map(t => b.call(() => scanClient.getTransaction({ hash: t }))));
        txs.forEach((t, i) => seen.set(fresh[i], { from: t.from.toLowerCase(), direct: t.to?.toLowerCase() === controller && t.input.slice(0, 10) === SET_STATUS_KEY_FOR }));
        for (const l of logs) {
          const t = seen.get(l.transactionHash);
          if (t.direct) direct++;
          if (t.from === relayer) mine++;
        }
        if (mine >= maxLinksPerToken) return 'token';
        hi = next;
      }
      const [atHead, atFloor] = await Promise.all([ctlAt(b, 'statusKeyNonces', [tokenId], head), floor > 0n ? ctlAt(b, 'statusKeyNonces', [tokenId], floor - 1n) : 0n]);
      if (direct !== atHead - atFloor) throw new ScanLimit('short');
      return null;
    } finally { b.kill(); }
  }

  // ---------------------------------------------------------------- POST /api/link
  // { tokenId, code: "bbl1.…", expires: "<ISO>", deadline, ownerSig }  link (statusKey = the agent's key)
  // { tokenId, unlink: true, deadline, ownerSig }                      unlink (statusKey = 0, owner only)
  function within(seconds) {
    const t = BigInt(Math.floor(now() / 1000));
    return seconds > t && seconds <= t + BigInt(LINK_WINDOW_SECONDS);
  }
  async function linkOnce({ tokenId, link, expires, deadline, ownerSig }) {
    if (!within(deadline) || (link && !within(expires))) throw E.expired();
    const { c, relayer, wallet: w } = await linkSetup();
    const statusKey = link ? bytesToHex(link.pub) : ZERO32;

    return serializedLink(async () => {
      const [paused, holder, nonce, balance, head, live] = await Promise.all([
        ctl(c, 'paused'), ownerOf(c, tokenId), ctl(c, 'statusKeyNonces', [tokenId]),
        c.getBalance({ address: relayer.address }), c.getBlockNumber({ cacheTime: 0 }),
        c.getTransactionCount({ address: relayer.address, blockTag: 'latest' }),
      ]);
      if (!holder) throw E.noToken();
      if (paused) throw E.linkPaused();
      if (!within(deadline) || (link && !within(expires))) throw E.expired();
      // the owner side: SetStatusKey recovers to ownerOf(tokenId) now, for exactly this statusKey and nonce
      let signer = null;
      try {
        signer = await recoverTypedDataAddress({ domain, types: setStatusKeyTypes, primaryType: 'SetStatusKey', message: { tokenId, statusKey, nonce, deadline }, signature: ownerSig });
      } catch { signer = null; }
      if (signer !== holder) throw E.notOwner();
      // the agent side: the canonical message with the CURRENT owner and nonce, strictly verified
      if (link && !strictVerify(link.sig, linkMessage({ tokenId, owner: holder, key: statusKey, nonce, expires }), link.pub)) throw E.badLink();

      // per-token tally only for a link whose nonce could have reached the cap (statusKeyNonces < cap: exact shortcut)
      const cap = await atLinkCaps(tokenId, head, relayer.address, !!link && nonce >= BigInt(maxLinksPerToken), live);
      if (cap === 'global') throw E.linkDailyCap();
      if (cap === 'uncountable') throw E.linkUncountable();
      if (cap === 'token') throw E.tokenLinkCap();
      if (balance < MIN_RELAYER_WEI) { log('link:relayer-low'); throw E.linkRelayerLow(); }

      const dataSuffix = link ? encodeTrailer({ nonce, expires, sig: link.sig }) : undefined;
      const args = [tokenId, statusKey, deadline, ownerSig];
      let request;
      try {
        ({ request } = await c.simulateContract({ address: CONTROLLER, abi: controllerAbi, functionName: 'setStatusKeyFor', args, account: relayer, ...(dataSuffix ? { dataSuffix } : {}) }));
      } catch (e) {
        const rn = revertName(e);
        log(`link:simulate:${rn ?? 'error'}`);
        if (LINK_REVERTS[rn]) throw LINK_REVERTS[rn]();
        if (FUNDS_RE.test(errText(e))) throw E.linkRelayerLow();
        throw E.linkFailed();
      }

      let tx;
      try {
        const pending = await c.getTransactionCount({ address: relayer.address, blockTag: 'pending' });
        tx = await w.writeContract({ ...request, nonce: pending });
      } catch (e) {
        const f = sendFailure(e);
        log(`link:send:${f}`);
        throw f === 'BUSY' ? E.busy() : f === 'RELAYER_LOW' ? E.linkRelayerLow() : E.linkFailed();
      }

      let receipt;
      try { receipt = await c.waitForTransactionReceipt({ hash: tx, timeout: RECEIPT_TIMEOUT_MS, pollingInterval: 1_000 }); }
      catch { log('link:receipt:timeout'); throw new ClaimError(503, 'PENDING', 'the link was sent but is not confirmed yet; check again shortly', { tx, fresh: tx }); }
      if (receipt.status !== 'success') { log('link:receipt:reverted'); throw E.linkFailed(); }
      const set = receipt.logs.some(l => {
        if (l.address.toLowerCase() !== CONTROLLER.toLowerCase()) return false;
        try { const ev = decodeEventLog({ abi: controllerAbi, data: l.data, topics: l.topics }); return ev.eventName === 'StatusKeySet' && ev.args.tokenId === tokenId && ev.args.statusKey === statusKey; }
        catch { return false; }
      });
      if (!set) { log('link:receipt:no-event'); throw E.linkFailed(); }
      return { tx, tokenId: num(tokenId), statusKey, fresh: tx };
    });
  }

  // Never echo the pasted code (or any key or signature from the body): every refusal is a fixed message.
  function parseLinkBody(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw E.linkJson();
    const tokenId = uint(body.tokenId), deadline = uint(body.deadline);
    if (tokenId === null || deadline === null || typeof body.ownerSig !== 'string' || !SIG65_RE.test(body.ownerSig)) throw E.linkJson();
    if (body.unlink === true) {
      if ('code' in body || 'expires' in body) throw E.linkJson();
      return { tokenId, deadline, ownerSig: body.ownerSig, link: null, expires: null };
    }
    if ('unlink' in body && body.unlink !== false) throw E.linkJson();
    if (typeof body.code !== 'string' || typeof body.expires !== 'string') throw E.linkJson();
    const link = parseLinkCode(body.code.trim());
    if (!link) throw E.badLink();
    const expires = parseIso(body.expires);
    if (expires === null) throw E.badLink();
    return { tokenId, deadline, ownerSig: body.ownerSig, link, expires };
  }

  async function linkPost(request) {
    if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) throw E.linkJson();
    const text = await request.text();
    if (text.length > 2048) throw E.linkJson();
    let body;
    try { body = JSON.parse(text); } catch { throw E.linkJson(); }
    return json(200, await linkOnce(parseLinkBody(body)), NO_STORE);
  }

  // ---------------------------------------------------------------- GET /api/link?token=<id>
  // Reads only. Finds the newest relayed setStatusKeyFor for the token by searching statusKeyNonces history
  // (archive reads; a few parallel rounds, no log scan), reads that tx's input with the strict reader, rebuilds the
  // canonical message and verifies it. linked = sig verifies AND that key is the current key AND the owner who
  // signed SetStatusKey is the current owner AND the link landed before `expires`.
  async function nonceAt(c, tokenId, blockNumber) {
    try { return await c.readContract({ address: CONTROLLER, abi: controllerAbi, functionName: 'statusKeyNonces', args: [tokenId], blockNumber }); }
    catch (e) { if (e instanceof BaseError && e.walk(x => x instanceof ContractFunctionZeroDataError)) return 0n; throw e; }   // before the controller existed
  }
  // The block where statusKeyNonces(tokenId) first reached `cur` (cur ≥ 1, reached by `head`).
  async function blockOfNonce(c, tokenId, cur, head) {
    let hi = head, lo = -1n;
    // bracket: probe head − 2^k in rounds of 8
    let found = false;
    for (let k = 0n; !found; k += 8n) {
      const ps = [];
      for (let j = k; j < k + 8n; j++) { const p = head - (1n << j); ps.push(p < 0n ? 0n : p); if (p <= 0n) break; }
      const ns = await Promise.all(ps.map(p => nonceAt(c, tokenId, p)));
      for (let i = 0; i < ps.length && !found; i++) {
        if (ns[i] >= cur) hi = ps[i];
        else { lo = ps[i]; found = true; }
      }
      if (!found && ps[ps.length - 1] === 0n) found = true;   // reached block 0 still at cur: lo stays -1
    }
    // narrow: 7 probes per round
    while (hi - lo > 1n) {
      const step = (hi - lo + 7n) / 8n;
      const ps = [];
      for (let p = lo + step; p < hi && ps.length < 7; p += step) ps.push(p);
      const ns = await Promise.all(ps.map(p => nonceAt(c, tokenId, p)));
      for (let i = 0; i < ps.length; i++) { if (ns[i] >= cur) { hi = ps[i]; break; } lo = ps[i]; }
    }
    return hi;
  }

  async function linkStatus(c, tokenId) {
    const head = await c.getBlockNumber({ cacheTime: 0 });   // never viem's cached head: a stale head reads a stale key
    const holder = await ownerOf(c, tokenId);
    const out = { tokenId: num(tokenId), statusKey: null, owner: null, linked: false, reason: null, sig: null, nonce: null, expires: null, tx: null, nextNonce: null };
    if (!holder) return { ...out, reason: 'no such buddy' };
    const [[value, , isSet], next] = await Promise.all([
      c.readContract({ address: TOKEN, abi: tokenAbi, functionName: 'tokenParam', args: [tokenId, STATUS_KEY], blockNumber: head }),
      c.readContract({ address: CONTROLLER, abi: controllerAbi, functionName: 'statusKeyNonces', args: [tokenId], blockNumber: head }),
    ]);
    const key = isSet ? value : ZERO32;
    out.statusKey = key; out.nextNonce = num(next);
    if (key === ZERO32) return { ...out, reason: 'no key' };
    if (next === 0n) return { ...out, reason: 'key set by owner' };

    const b = await blockOfNonce(c, tokenId, next, head);
    const event = controllerAbi.find(x => x.type === 'event' && x.name === 'StatusKeySet');
    const logs = await c.getLogs({ address: CONTROLLER, event, args: { tokenId }, fromBlock: b, toBlock: b });
    const last = logs[logs.length - 1];
    if (!last) throw new Error('no StatusKeySet in the nonce block');
    if (last.args.statusKey !== key) return { ...out, reason: 'key set by owner' };   // written directly after the relay
    out.tx = last.transactionHash;
    const t = await c.getTransaction({ hash: last.transactionHash });
    const r = readConsentTx(t, { tokenId, statusKey: last.args.statusKey });
    if (!r) return { ...out, reason: 'Not linked' };
    if (!r.trailer) return { ...out, reason: 'key set by owner' };
    const { nonce, expires, sig } = r.trailer;
    if (expires > MAX_ISO_SECONDS) return { ...out, reason: 'Not linked' };   // not a time the message could name
    Object.assign(out, { sig: bytesToHex(sig), nonce: num(nonce), expires: isoOf(expires) });
    if (nonce !== next - 1n) return { ...out, reason: 'Not linked' };
    let linkOwner;
    try {
      linkOwner = await recoverTypedDataAddress({ domain, types: setStatusKeyTypes, primaryType: 'SetStatusKey', message: { tokenId, statusKey: key, nonce, deadline: r.deadline }, signature: r.ownerSig });
    } catch { return { ...out, reason: 'Not linked' }; }
    out.owner = linkOwner;
    const block = await c.getBlock({ blockNumber: b });
    if (block.timestamp > expires) return { ...out, reason: 'Not linked' };
    if (!strictVerify(sig, linkMessage({ tokenId, owner: linkOwner, key, nonce, expires }), hexToBytes(key))) return { ...out, reason: 'Not linked' };
    if (linkOwner !== holder) return { ...out, reason: 'Not linked' };
    return { ...out, linked: true };
  }

  async function link(request) {
    const op = request.method === 'POST' ? 'link' : 'link-status';
    try {
      if (request.method === 'POST') return await linkPost(request);
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { ...BASE, Allow: 'GET, HEAD, POST', 'Cache-Control': NO_STORE } });
      const q = new URL(request.url).searchParams;
      const tokenId = uint(q.get('token') ?? '');
      if (tokenId === null) throw new ClaimError(400, 'BAD_REQUEST', 'use /api/link?token=<id>');
      const c = await readReady();
      const fresh = q.get('fresh');
      return json(200, await linkStatus(c, tokenId), fresh && TX_RE.test(fresh) ? NO_STORE : NAME_CACHE);
    } catch (e) {
      if (e instanceof ClaimError) return fail(e);
      return outage(e, op, E.linkConfig, E.linkRpc);
    }
  }

  return { name, claim, link };
}
