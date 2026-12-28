// node test.mjs         claim server tests against an anvil FORK of Base Sepolia (anvil's own test keys only)
// node test.mjs --pure  only the tests that need no chain. CI runs these
// node test.mjs --live  two lookups against the real Base Sepolia. Reads only: it never loads a key or sends a claim
// node test.mjs --live --mint-a-real-token   also makes ONE REAL CLAIM with the real BB_* keys: it mints a token and uses up a
//                       name (BB_LIVE_NAME). Maintainers only, as part of a claim release
//
// The fork: impersonate the controller owner, setAttester → an anvil test key, fund an anvil-key relayer from anvil
// account 0, then drive the real handlers (lib/service.mjs) with Request objects. Nothing here reads the keychain.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createPublicClient, createWalletClient, createTestClient, http, hashTypedData, recoverTypedDataAddress, parseEther, hexToString, toHex, hexToBytes, bytesToHex, encodeFunctionData, decodeFunctionData } from 'viem';
import { mnemonicToAccount, privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { makeHandlers, sendFailure, rateLimited, DEADLINE_SECONDS, MAX_PER_ADDRESS_PER_DAY, LINK_WINDOW_SECONDS, MAX_LINKS_PER_TOKEN_PER_DAY, MAX_LINKS_PER_DAY, SCAN_MAX_CALLS, SCAN_BUDGET_MS, SCAN_BACKOFF_MS, WINDOW_BLOCKS } from './lib/service.mjs';
import { HttpRequestError, toFunctionSelector } from 'viem';
import { NonceTooLowError, NonceTooHighError, InsufficientFundsError, TransactionExecutionError, RpcRequestError } from 'viem';
import { rules, REASONS, nameHash } from './lib/rules.mjs';
import { nickname } from '../names/names.js';
import { CONTROLLER, TOKEN, NAME_KEY, ZERO32, STATUS_KEY, controllerAbi, tokenAbi, domain, mintRequestTypes, setStatusKeyTypes, mintRequest, parseRecipient } from './lib/chain.mjs';
import { ed25519 } from '@noble/curves/ed25519';
import { LINK_DOMAIN, linkMessage, parseLinkMessage, parseLinkCode, makeLinkCode, isoOf, parseIso, strictPub, strictVerify, encodeTrailer, parseTrailer, readConsentTx } from './lib/link.mjs';

const here = new URL('./', import.meta.url).pathname;
const LIVE = process.argv.includes('--live'), MINT = process.argv.includes('--mint-a-real-token');
if (MINT && !LIVE) { console.error('--mint-a-real-token only works with --live'); process.exit(1); }
let n = 0, fails = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.log('FAIL', m); } };
const section = s => console.log(`-- ${s}`);

// ---- capture every log line and response body, to check no secret ever leaks
const logs = [], bodies = [];
const realErr = console.error;
console.error = (...a) => { logs.push(a.map(String).join(' ')); };
const req = (path, init) => new Request('https://blockbuddies.test' + path, init);
async function call(h, kind, arg) {
  const r = kind === 'name'
    ? await h.name(req('/api/name?' + new URLSearchParams(typeof arg === 'string' ? { n: arg } : arg)))
    : await h.claim(req('/api/claim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof arg === 'string' ? arg : JSON.stringify(arg) }));
  const text = await r.text(); bodies.push(text);
  let body = null; try { body = JSON.parse(text); } catch {}
  return { status: r.status, cache: r.headers.get('cache-control'), body };
}
const getName = (h, q) => call(h, 'name', q);
const postClaim = (h, b) => call(h, 'claim', b);

// ================================================================ pure checks (no chain)
section('pure');
ok(readFileSync(join(here, '../names/names.js'), 'utf8') === readFileSync(join(here, '../fn-card/card/vendor/names.js'), 'utf8'),
  'names/names.js and fn-card vendor copy differ: normalize() would not match check()');
{
  const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(d, e.name)) : /\.m?js$/.test(e.name) ? [join(d, e.name)] : []);
  for (const f of walk(join(here, 'lib'))) {
    const s = readFileSync(f, 'utf8').split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');   // code, not comments
    ok(!/process\.env/.test(s), `${f}: reads process.env (only api/ may)`);
    ok(!/console\.(log|info|warn|debug)/.test(s), `${f}: console output other than the one fixed log()`);
    ok(!/0x[0-9a-fA-F]{64}(?![0-9a-fA-F])/.test(s.replace(/0x0{64}/g, '')), `${f}: a 32-byte hex literal (a key?) in code`);
  }
  const lines = readFileSync(join(here, 'lib/service.mjs'), 'utf8').split('\n').filter(l => /console\.error/.test(l));
  ok(lines.length === 1, 'one console.error call site');
}
ok(DEADLINE_SECONDS <= 300, 'deadline is 5 minutes or less');
// a send that loses a nonce race is a clean BUSY, never retried
{
  const rpc = msg => new RpcRequestError({ body: {}, url: 'http://x', error: { code: -32000, message: msg } });
  const wrap = cause => new TransactionExecutionError(cause, { account: { address: '0x0000000000000000000000000000000000000001' } });
  ok(sendFailure(new NonceTooLowError({ nonce: 3 })) === 'BUSY', 'NonceTooLow → BUSY');
  ok(sendFailure(wrap(new NonceTooHighError({ nonce: 9 }))) === 'BUSY', 'NonceTooHigh (wrapped) → BUSY');
  for (const m of ['replacement transaction underpriced', 'already known', 'nonce too low: next nonce 5, tx nonce 4'])
    ok(sendFailure(wrap(rpc(m))) === 'BUSY', `"${m}" → BUSY`);
  ok(sendFailure(wrap(new InsufficientFundsError())) === 'RELAYER_LOW', 'insufficient funds → RELAYER_LOW');
  ok(sendFailure(wrap(rpc('execution reverted'))) === 'FAILED', 'other → FAILED');
  // what the cap scans back off on: a 429 or a provider's rate-limit text; a range limit or a revert is not one
  ok(rateLimited(new HttpRequestError({ url: 'http://x', status: 429 })), 'HTTP 429 → rate limited');
  ok(rateLimited(rpc('Too Many Requests')) && rateLimited(rpc('rate limit exceeded')), 'rate-limit text → rate limited');
  ok(!rateLimited(rpc('eth_getLogs is limited to a 200 range')) && !rateLimited(rpc('execution reverted')) && !rateLimited(new HttpRequestError({ url: 'http://x', status: 500 })), 'range limit / revert / 500 are not');
}
const R = (raw, name, reason, chainOk = true) => { const r = rules(raw); ok(r.name === name && r.reason === reason && r.chainOk === chainOk, `rules(${JSON.stringify(raw)}) → ${JSON.stringify(r)}`); };
R('Pebble Lantern', 'pebble lantern', null);
R('  PEBBLE---lantern ', 'pebble lantern', null);
R("O'Brass Otto", 'obrass otto', null);
R('Café Bot', 'cafe bot', null);
R('Zoë', 'zoe', null);
R('Ångström Ünit', 'angstrom unit', null);
R('Straße', 'strasse', null);
R('', '', REASONS.empty, false);
R('!!!', '', REASONS.empty, false);
R('r2 d2', 'r2 d2', REASONS.letters, false);
R('zoe 9000', 'zoe 9000', REASONS.letters, false);
R('Брасс Отто', 'брасс отто', REASONS.letters, false);
R('Robot 🤖', 'robot 🤖', REASONS.letters, false);
R('x'.repeat(33), 'x'.repeat(33), REASONS.long, false);
R('a'.repeat(65), '', REASONS.long, false);
R('brass otto!', 'brass otto', REASONS.letters);        // the chain could take it, but the strict filter refuses punctuation
R('http bot', 'http bot', REASONS.web);
R('Claude Bot', 'claude bot', REASONS.blocked);
R('Cl4ude', 'cl4ude', REASONS.letters, false);
R('Clau De', 'clau de', REASONS.blocked);
R('free airdrop', 'free airdrop', REASONS.blocked);
R('claim api test', 'claim api test', REASONS.blocked);   // "claim" is a scam word
R('Admin', 'admin', REASONS.blocked);
R('Swank Eris', 'swank eris', REASONS.blocked);
ok(parseRecipient('0x8537e408ebb12325d3a2d9ef4369bfded93d70dc') === '0x8537E408EBb12325D3A2d9Ef4369BfdEd93d70DC', 'lowercase address accepted');
ok(parseRecipient('0x8537E408EBb12325D3A2d9Ef4369BfdEd93d70DC') === '0x8537E408EBb12325D3A2d9Ef4369BfdEd93d70DC', 'checksummed address accepted');
ok(parseRecipient('0x8537E408EBb12325D3A2d9Ef4369BfdEd93d70Dc') === null, 'bad checksum refused');
for (const bad of ['', '0x', '0x123', 'abc', '8537E408EBb12325D3A2d9Ef4369BfdEd93d70DC', '0x8537E408EBb12325D3A2d9Ef4369BfdEd93d70DCC', 12, null, 'vitalik.eth'])
  ok(parseRecipient(bad) === null, `recipient ${JSON.stringify(bad)} refused`);

// ---- link: the canonical message, the link code, strict Ed25519, the trailer (no chain)
section('link: pure');
{
  const priv = ed25519.utils.randomPrivateKey(), pubK = ed25519.getPublicKey(priv);
  const keyHex = Buffer.from(pubK).toString('hex');
  const owner = '0x8537E408EBb12325D3A2d9Ef4369BfdEd93d70DC';
  const exp = 1_793_199_845n;   // 2026-10-28T15:04:05Z
  ok(isoOf(exp) === '2026-10-28T15:04:05Z', `isoOf: ${isoOf(exp)}`);
  const msg = linkMessage({ tokenId: 12n, owner: owner.toLowerCase(), key: '0x' + keyHex.toUpperCase(), nonce: 3n, expires: exp });
  ok(msg === `blockbuddies link v1\nchain: 84532\ncontract: 0xE784FB38Efc74d633C8f3Fa30cDdD9F45DB7276A\ntoken: 12\nowner: ${owner}\nkey: ${keyHex}\nnonce: 3\nexpires: 2026-10-28T15:04:05Z`, `canonical bytes: ${JSON.stringify(msg)}`);
  ok(!msg.endsWith('\n') && !msg.includes('\r') && msg.startsWith(LINK_DOMAIN + '\n'), 'LF, no trailing newline, domain first');
  const p = parseLinkMessage(msg);
  ok(p && p.tokenId === 12n && p.owner === owner && p.key === '0x' + keyHex && p.nonce === 3n && p.expires === exp, 'parse round-trips');
  for (const [what, bad] of [
    ['prove domain', msg.replace(LINK_DOMAIN, 'blockbuddies prove v1 · https://example.test · abc123 · 2026-10-28T15:04:05Z')],
    ['a prove message', 'blockbuddies prove v1 · https://example.test · abc123 · 2026-10-28T15:04:05Z'],
    ['trailing newline', msg + '\n'], ['CRLF', msg.replace(/\n/g, '\r\n')], ['other chain', msg.replace('chain: 84532', 'chain: 8453')],
    ['other contract', msg.replace(CONTROLLER, '0x4b4b412235196621EF1D9b46Bb5350347bd01041')], ['lowercase contract', msg.replace(CONTROLLER, CONTROLLER.toLowerCase())],
    ['lowercase owner', msg.replace(owner, owner.toLowerCase())], ['uppercase key', msg.replace(keyHex, keyHex.toUpperCase())],
    ['fractional seconds', msg.replace('15:04:05Z', '15:04:05.000Z')], ['offset', msg.replace('15:04:05Z', '15:04:05+00:00')],
    ['impossible date', msg.replace('2026-10-28', '2026-02-30')], ['leading zero token', msg.replace('token: 12', 'token: 012')],
    ['a name line', msg.replace('token: 12', 'token: 12 (Trench Trawler)')], ['extra space', msg.replace('nonce: 3', 'nonce:  3')],
  ]) ok(parseLinkMessage(bad) === null, `parseLinkMessage refuses ${what}`);
  ok(parseIso('2026-10-28T15:04:05Z') === exp && parseIso('2026-10-28T15:04:05.5Z') === null && parseIso('2026-10-28 15:04:05Z') === null && parseIso('2026-10-28T15:04:05+01:00') === null, 'parseIso is exact');

  const sig = ed25519.sign(new TextEncoder().encode(msg), priv);
  ok(strictVerify(sig, msg, pubK), 'a good signature verifies');
  ok(!strictVerify(sig, msg + ' ', pubK) && !strictVerify(sig, msg.replace('nonce: 3', 'nonce: 4'), pubK), 'any other text fails');
  // the code: exactly 96 bytes, canonical base64url, no padding
  const code = makeLinkCode(pubK, sig);
  ok(code.length === 133 && code.startsWith('bbl1.'), `code length ${code.length}`);
  const pc = parseLinkCode(code);
  ok(pc && Buffer.from(pc.pub).equals(Buffer.from(pubK)) && Buffer.from(pc.sig).equals(Buffer.from(sig)), 'code round-trips');
  const b = Buffer.from(code.slice(5), 'base64url');
  for (const [what, c] of [
    ['95 bytes', 'bbl1.' + b.subarray(0, 95).toString('base64url')], ['97 bytes', 'bbl1.' + Buffer.concat([b, Buffer.from([0])]).toString('base64url')],
    ['padding', 'bbl1.' + b.toString('base64')], ['standard base64', 'bbl1.' + b.toString('base64').replace(/=+$/, '')],
    ['no prefix', code.slice(5)], ['other prefix', 'bbl2.' + code.slice(5)], ['upper prefix', 'BBL1.' + code.slice(5)],
    ['64-hex private key', Buffer.from(priv).toString('hex')], ['empty', ''], ['number', 7],
  ]) ok(parseLinkCode(c) === null, `parseLinkCode refuses ${what}`);
  // strict: small-order keys, non-canonical keys and signatures
  const L = 2n ** 252n + 27742317777372353535851937790883648493n;
  const le = (n, len = 32) => { const o = new Uint8Array(len); for (let i = 0; i < len; i++) { o[i] = Number(n & 255n); n >>= 8n; } return o; };
  const sNum = [...sig.slice(32)].reverse().reduce((a, x) => (a << 8n) | BigInt(x), 0n);
  const sigNC = new Uint8Array([...sig.slice(0, 32), ...le(sNum + L)]);
  ok(!strictVerify(sigNC, msg, pubK), 'non-canonical s (s + L) refused');
  const P = 2n ** 255n - 19n;
  const identity = le(1n), smallOrder = [identity, le(P - 1n), le(0n), hexToBytes('0xc7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a')];
  for (const k of smallOrder) ok(!strictPub(k), `small-order key ${Buffer.from(k).toString('hex').slice(0, 8)}… refused`);
  ok(!strictPub(le(P + 1n)), 'non-canonical key (y = p + 1) refused');
  ok(!strictVerify(sig, msg, identity), 'small-order key never verifies');
  const RNC = new Uint8Array([...le(P + 1n), ...sig.slice(32)]);
  ok(!strictVerify(RNC, msg, pubK), 'non-canonical R refused');
  ok(!strictVerify(new Uint8Array([...identity, ...sig.slice(32)]), msg, pubK), 'small-order R refused');
  ok(strictPub(pubK), 'a real key passes');
  // the trailer
  const tr = encodeTrailer({ nonce: 3n, expires: exp, sig });
  ok(tr.length === 2 + 216 && tr.startsWith('0x62626c31'), `trailer is 108 bytes with the magic: ${tr.length}`);
  const pt = parseTrailer(tr);
  ok(pt && pt.nonce === 3n && pt.expires === exp && Buffer.from(pt.sig).equals(Buffer.from(sig)), 'trailer round-trips');
  ok(parseTrailer(tr.slice(0, -2)) === null && parseTrailer(tr + '00') === null && parseTrailer('0x62626c32' + tr.slice(10)) === null, 'trailer: exact length and magic');
  // the strict reader on synthetic txs
  const args = [12n, '0x' + keyHex, 1_900_000_000n, '0x' + '11'.repeat(65)];
  const data = encodeFunctionData({ abi: controllerAbi, functionName: 'setStatusKeyFor', args });
  const ev = { tokenId: 12n, statusKey: '0x' + keyHex };
  const rd = (input, to = CONTROLLER, e = ev) => readConsentTx({ to, input }, e);
  ok(rd(data + tr.slice(2))?.trailer?.nonce === 3n, 'reader: trailer read');
  ok(rd(data)?.trailer === null, 'reader: no trailer → trailer null');
  ok(rd(data + tr.slice(2), TOKEN) === null, 'reader: tx.to not the controller');
  ok(rd(data + tr.slice(2), CONTROLLER, { ...ev, tokenId: 13n }) === null, 'reader: event token differs');
  ok(rd(data + tr.slice(2) + '00') === null && rd(data + '00') === null, 'reader: junk after the trailer / not a trailer');
  ok(rd(encodeFunctionData({ abi: controllerAbi, functionName: 'setPaused', args: [true] }) + tr.slice(2)) === null, 'reader: another selector');
  {
    const w = data.slice(10), word = i => w.slice(i * 64, i * 64 + 64);
    ok(word(3) === '0'.repeat(62) + '80', 'ownerSig offset word');
    const nonCanon = data.slice(0, 10) + word(0) + word(1) + word(2) + '0'.repeat(62) + 'a0' + '0'.repeat(64) + w.slice(256);
    ok(decodeFunctionData({ abi: controllerAbi, data: nonCanon }).args[3] === args[3], 'non-canonical encoding decodes the same');
    ok(rd(nonCanon + tr.slice(2)) === null, 'reader: a non-canonical encoding');
  }
}

// ---- --live alone reads and never claims, and never sees a key. These handlers are stand-ins.
section('live: reads only without the second flag');
for (const mint of [false, true]) {
  const seen = { env: null, name: 0, claim: 0 };
  const make = env => { seen.env = env; return {
    name: async () => { seen.name++; return Response.json({ owned: true, tokenId: 12 }); },
    claim: async () => { seen.claim++; return Response.json({ code: 'PAUSED' }, { status: 503 }); },
  }; };
  await live({ mint, make, env: { BB_CHAIN_ID: '84532', BB_RPC_URL: 'http://127.0.0.1:1', BB_ATTESTER_KEY: 'stand-in 1', BB_RELAYER_KEY: 'stand-in 2', BB_LINK_RELAYER_KEY: 'stand-in 3' }, print: () => {} });
  ok(seen.name === 2 && seen.claim === (mint ? 1 : 0), `live, mint ${mint}: ${JSON.stringify(seen)}`);
  ok(Object.keys(seen.env).some(k => /KEY/.test(k)) === mint, `live, mint ${mint}: keys passed on`);
}

// ================================================================ processes
const procs = [];
function anvil(args, port) {
  const p = spawn('anvil', ['--port', String(port), '--silent', ...args], { stdio: 'ignore' });
  procs.push(p);
  return `http://127.0.0.1:${port}`;
}
process.on('exit', () => procs.forEach(p => p.kill('SIGKILL')));
async function waitRpc(url, ms = 60_000) {
  const c = createPublicClient({ transport: http(url) });
  const t = Date.now();
  for (;;) { try { return await c.getChainId(); } catch { if (Date.now() - t > ms) throw new Error('anvil did not start'); await new Promise(r => setTimeout(r, 250)); } }
}

if (process.argv.includes("--pure")) {} else if (LIVE) await live({ mint: MINT }); else await fork();

async function fork() {
  // Fork from the deployment's RPC (BB_RPC_URL = publicnode): it serves a full-window getLogs. Through a
  // sepolia.base.org fork even a 1000-block getLogs fails (413), so the bounded cap scans rightly refuse.
  const FORK = process.env.BB_FORK_URL || 'https://base-sepolia-rpc.publicnode.com';
  const port = 18545 + Math.floor(Math.random() * 1000);
  const url = anvil(['--fork-url', FORK], port);
  ok(await waitRpc(url) === 84532, 'fork keeps chain id 84532');
  const plainUrl = anvil(['--chain-id', '31337'], port + 1);
  await waitRpc(plainUrl);

  // An RPC proxy in front of the fork that can act like a limited public RPC: a getLogs range
  // limit, 429s, slow answers, errors, and short or empty getLogs pages. `fault` is reset per test; `seen` counts calls.
  let fault = {}, seen = {};
  const proxy = createServer(async (rq, rs) => {
    let raw = ''; for await (const ch of rq) raw += ch;
    const msg = JSON.parse(raw), m = msg.method;
    seen[m] = (seen[m] ?? 0) + 1;
    (seen.log ??= []).push({ m, params: msg.params });
    const reply = body => { rs.writeHead(200, { 'content-type': 'application/json' }); rs.end(JSON.stringify(body)); };
    const rpcErr = (code, message) => reply({ jsonrpc: '2.0', id: msg.id, error: { code, message } });
    if (fault.delayMs && (fault.delayOn ?? 'eth_getLogs') === m) await new Promise(r => setTimeout(r, fault.delayMs));
    if (m === 'eth_getLogs') {
      if (fault.logs429 > 0) { fault.logs429--; rs.writeHead(429, { 'content-type': 'text/plain' }); return rs.end('Too Many Requests'); }
      if (fault.logsError) return rpcErr(-32603, 'internal error');
      const { fromBlock, toBlock } = msg.params[0];
      if (fault.range && BigInt(toBlock) - BigInt(fromBlock) + 1n > BigInt(fault.range)) return rpcErr(-32614, `eth_getLogs is limited to a ${fault.range} range`);
    }
    if (m === 'eth_getTransactionByHash' && fault.txError) return rpcErr(-32603, 'internal error');
    // a node without the old state answers 0 for every historical nonce; 'latest' / 'pending' stay true
    if (m === 'eth_getTransactionCount' && fault.nonceZero && /^0x[0-9a-f]+$/i.test(String(msg.params[1]))) return reply({ jsonrpc: '2.0', id: msg.id, result: '0x0' });
    if (m === 'eth_getTransactionCount' && fault.nonceDown && /^0x[0-9a-f]+$/i.test(String(msg.params[1]))) {
      const up = await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw })).json();
      const n = BigInt(up.result), head = BigInt(await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }) })).json().then(x => x.result));
      return reply({ ...up, result: '0x' + (BigInt(msg.params[1]) >= head - 100n ? 0n : n + 1n).toString(16) });   // head 0, floor n + 1
    }
    // a provider that answers 0x (zero data) for a historical eth_call
    if (m === 'eth_call' && fault.zero && /^0x[0-9a-f]+$/i.test(String(msg.params[1])) && fault.zero(msg.params[0].data?.slice(0, 10), BigInt(msg.params[1]))) return reply({ jsonrpc: '2.0', id: msg.id, result: '0x' });
    const up = await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw })).json();
    if (m === 'eth_getLogs' && Array.isArray(up.result)) {
      if (fault.emptyLogs) up.result = [];
      else if (fault.dropLog) { const i = up.result.findIndex(fault.dropLog); if (i >= 0) { up.result.splice(i, 1); fault.dropped = (fault.dropped ?? 0) + 1; } }
    }
    reply(up);
  });
  await new Promise(r => proxy.listen(0, '127.0.0.1', r));
  procs.push({ kill: () => proxy.close() });
  const proxyUrl = `http://127.0.0.1:${proxy.address().port}`;
  const setFault = f => { fault = { ...f }; seen = {}; };

  // anvil's own test keys (the public "test test … junk" mnemonic)
  const MN = 'test test test test test test test test test test test junk';
  const acct = i => mnemonicToAccount(MN, { addressIndex: i });
  const key = i => toHex(acct(i).getHdKey().privateKey);
  const funder = acct(0), attester = acct(1), wrongAttester = acct(3), relayer = acct(9), linkRelayer = acct(8);
  const ATT = key(1), REL = key(9), WRONG = key(3), LREL = key(8);
  const secrets = [ATT, REL, WRONG, LREL, ...[ATT, REL, WRONG, LREL].map(k => k.slice(2))];

  const pub = createPublicClient({ chain: baseSepolia, transport: http(url) });
  const test = createTestClient({ mode: 'anvil', chain: baseSepolia, transport: http(url, { timeout: 60_000 }) });   // anvil_mine 61 takes ~6 s on a fork
  const OWNER = await pub.readContract({ address: CONTROLLER, abi: controllerAbi, functionName: 'owner' });
  ok(OWNER === '0x8537E408EBb12325D3A2d9Ef4369BfdEd93d70DC', 'controller owner as documented');
  await test.impersonateAccount({ address: OWNER });
  await test.setBalance({ address: OWNER, value: parseEther('10') });
  const owner = createWalletClient({ account: OWNER, chain: baseSepolia, transport: http(url) });
  const admin = async (functionName, args) => pub.waitForTransactionReceipt({ hash: await owner.writeContract({ address: CONTROLLER, abi: controllerAbi, functionName, args }) });
  await admin('setAttester', [attester.address]);
  await admin('setDailyRelayCap', [1000n]);
  ok(await pub.readContract({ address: CONTROLLER, abi: controllerAbi, functionName: 'attester' }) === attester.address, 'fork attester → anvil key 1');
  // the relayer starts empty and is funded from anvil account 0
  await test.setBalance({ address: relayer.address, value: 0n });
  const fw = createWalletClient({ account: funder, chain: baseSepolia, transport: http(url) });
  await pub.waitForTransactionReceipt({ hash: await fw.sendTransaction({ to: relayer.address, value: parseEther('1') }) });
  ok(await pub.getBalance({ address: relayer.address }) === parseEther('1'), 'relayer funded from anvil');
  // the link relayer: a separate anvil key, also funded from account 0
  await test.setBalance({ address: linkRelayer.address, value: 0n });
  await pub.waitForTransactionReceipt({ hash: await fw.sendTransaction({ to: linkRelayer.address, value: parseEther('1') }) });
  ok(await pub.getBalance({ address: linkRelayer.address }) === parseEther('1'), 'link relayer funded from anvil');
  const linkNonce0 = await pub.getTransactionCount({ address: linkRelayer.address });   // anvil key 8 has real testnet history

  const env = { BB_CHAIN_ID: '84532', BB_RPC_URL: url, BB_ATTESTER_KEY: ATT, BB_RELAYER_KEY: REL, BB_LINK_RELAYER_KEY: LREL };
  const h = makeHandlers(env);
  const read = (functionName, args) => pub.readContract({ address: CONTROLLER, abi: controllerAbi, functionName, args });
  const to = i => acct(100 + i).address;    // recipients: more anvil-mnemonic addresses, never real ones

  // ---- digest: local EIP-712 == the controller's mintRequestDigest; seed32 == seedOf; the signature recovers
  section('digest');
  {
    const msg = mintRequest({ to: to(0), seed32: nameHash('pebble lantern'), nonce: 7n, deadline: 1_900_000_000n });
    const local = hashTypedData({ domain, types: mintRequestTypes, primaryType: 'MintRequest', message: msg });
    const chain = await read('mintRequestDigest', [0, msg.to, msg.seed32, ZERO32, ZERO32, 7n, 1_900_000_000n]);
    ok(local === chain, `digest local ${local} != chain ${chain}`);
    ok(await read('seedOf', ['pebble lantern']) === nameHash('pebble lantern'), 'seedOf == names.js nameHash');
    const sig = await attester.signTypedData({ domain, types: mintRequestTypes, primaryType: 'MintRequest', message: msg });
    ok(await recoverTypedDataAddress({ domain, types: mintRequestTypes, primaryType: 'MintRequest', message: msg, signature: sig }) === attester.address, 'signature recovers to attester');
  }

  // ---- GET /api/name
  section('name');
  {
    const free = await getName(h, 'Pebble Lantern');
    ok(free.status === 200 && free.body.claimable === true && free.body.owned === false && free.body.name === 'pebble lantern' && free.body.display === 'Pebble Lantern'
      && free.body.tokenId === null && free.body.owner === null && free.body.reason === null, `free: ${JSON.stringify(free)}`);
    ok(free.cache === 'public, s-maxage=15, stale-while-revalidate=60', `name cache header: ${free.cache}`);
    ok(JSON.stringify(Object.keys(free.body)) === JSON.stringify(['name', 'display', 'claimable', 'owned', 'tokenId', 'owner', 'reason']), 'name shape');
    const owned = await getName(h, 'Trench Trawler');
    ok(owned.body.owned === true && owned.body.claimable === false && owned.body.tokenId === 12 && owned.body.owner === OWNER && owned.body.reason === REASONS.taken, `owned: ${JSON.stringify(owned.body)}`);
    const owned2 = await getName(h, 'Trench-Trawler!');
    ok(owned2.body.owned === true && owned2.body.tokenId === 12, `owned (spelled oddly, filter refuses it): ${JSON.stringify(owned2.body)}`);
    const blocked = await getName(h, 'Claude Bot');
    ok(blocked.status === 200 && blocked.body.claimable === false && blocked.body.owned === false && blocked.body.reason === REASONS.blocked, `blocked: ${JSON.stringify(blocked.body)}`);
    for (const [raw, reason] of [['r2 d2', REASONS.letters], ['', REASONS.empty], ['x'.repeat(40), REASONS.long], ['https bot', REASONS.web], ['Брасс', REASONS.letters]]) {
      const r = await getName(h, raw);
      ok(r.status === 200 && r.body.claimable === false && r.body.owned === false && r.body.reason === reason, `bad format ${JSON.stringify(raw)}: ${JSON.stringify(r.body)}`);
    }
    const acc = await getName(h, 'Café Bot');
    ok(acc.body.name === 'cafe bot' && acc.body.display === 'Cafe Bot' && acc.body.claimable === true, `accented: ${JSON.stringify(acc.body)}`);
    const m = await getName(h, {});   // no n at all
    ok(m.status === 200 && m.body.reason === REASONS.empty, 'missing n');
    const post = await h.name(req('/api/name?n=x', { method: 'POST' }));
    ok(post.status === 405, 'POST /api/name is 405');
  }

  section('filtered names are not echoed');
  {
    const r = await getName(h, 'n1gger');
    ok(r.body.claimable === false && r.body.name === '' && r.body.display === '', `no echo: ${JSON.stringify(r.body)}`);
    for (const bad of ['Claude', 'Seed Phrase', '"><script>', 'r2 d2', 'x'.repeat(80)]) {
      const b = await getName(h, bad);
      ok(b.body.claimable === false && b.body.name === '' && b.body.display === '', `no echo ${JSON.stringify(bad)}: ${JSON.stringify(b.body)}`);
    }
    const d = await getName(h, 'Dorian');
    ok(d.body.claimable === false && d.body.display === '', `founder name blocked, not echoed: ${JSON.stringify(d.body)}`);
  }

  // generated names are saved for agents (kind 1): a custom claim can't squat one
  section('reserved');
  {
    const g = nickname('0x' + '11'.repeat(32));
    const r = await getName(h, g);
    ok(r.body.claimable === false && r.body.reason === REASONS.reserved && r.body.owned === false, `reserved: ${JSON.stringify(r.body)}`);
    const c = await postClaim(h, { name: g, to: to(52) });
    ok(c.status === 400 && c.body.code === 'BAD_NAME', `claim of reserved: ${JSON.stringify(c)}`);
  }

  // a name minted outside the filter (straight through the controller) is still reported as owned
  section('owned but now blocked');
  {
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 120);
    const t = to(50), nonce = await read('nonces', [t]);
    const sig = await attester.signTypedData({ domain, types: mintRequestTypes, primaryType: 'MintRequest', message: mintRequest({ to: t, seed32: nameHash('claude bot'), nonce, deadline }) });
    const rw = createWalletClient({ account: relayer, chain: baseSepolia, transport: http(url) });
    await pub.waitForTransactionReceipt({ hash: await rw.writeContract({ address: CONTROLLER, abi: controllerAbi, functionName: 'mintFor', args: [t, 0, 'claude bot', ZERO32, ZERO32, deadline, sig] }) });
    const r = await getName(h, 'Claude Bot');
    ok(r.body.owned === true && r.body.owner === t && r.body.claimable === false && r.body.reason === REASONS.taken, `owned+blocked: ${JSON.stringify(r.body)}`);
    const c = await postClaim(h, { name: 'Claude Bot', to: to(51) });
    ok(c.status === 409 && c.body.code === 'NAME_TAKEN', `claim of owned+blocked: ${JSON.stringify(c)}`);
  }

  // ---- POST /api/claim: a real mint
  section('claim');
  let first;
  {
    const A = to(1);
    const c = await postClaim(h, { name: 'Pebble Lantern', to: A.toLowerCase() });
    first = c;
    ok(c.status === 200 && /^0x[0-9a-f]{64}$/.test(c.body.tx) && Number.isInteger(c.body.tokenId) && c.body.name === 'pebble lantern' && c.body.fresh === c.body.tx, `claim: ${JSON.stringify(c)}`);
    ok(c.cache === 'no-store', 'claim is no-store');
    const after = await getName(h, 'pebble lantern');
    ok(after.body.owned === true && after.body.owner === A && after.body.tokenId === c.body.tokenId && after.body.claimable === false, `name after claim: ${JSON.stringify(after.body)}`);
    ok(await pub.readContract({ address: TOKEN, abi: tokenAbi, functionName: 'ownerOf', args: [BigInt(c.body.tokenId)] }) === A, 'ownerOf');
    const param = await pub.readContract({ address: TOKEN, abi: tokenAbi, functionName: 'tokenParamData', args: [BigInt(c.body.tokenId), NAME_KEY] });
    ok(hexToString(param) === 'pebble lantern', `token name param reads back: ${hexToString(param)}`);
    ok(await read('genesisMinted', [A]) === 1n, 'kind 0: genesisMinted counted');
    const fresh = await getName(h, { n: 'Pebble Lantern', fresh: c.body.tx });
    ok(fresh.cache === 'no-store' && fresh.body.owned === true && fresh.body.tokenId === c.body.tokenId, `fresh: ${JSON.stringify(fresh)}`);
    const wrongFresh = await getName(h, { n: 'Trench Trawler', fresh: c.body.tx });   // tx minted another name
    ok(wrongFresh.cache.startsWith('public') && wrongFresh.body.owned === true, 'fresh for another name is ignored');
    const junkFresh = await getName(h, { n: 'Pebble Lantern', fresh: '0x' + '1'.repeat(64) });
    ok(junkFresh.status === 200 && junkFresh.cache.startsWith('public'), 'unknown fresh tx is ignored');
    const bogus = await getName(h, { n: 'Pebble Lantern', fresh: 'nope' });
    ok(bogus.cache.startsWith('public'), 'malformed fresh is ignored');
    const again = await postClaim(h, { name: 'pebble-lantern', to: to(2) });
    ok(again.status === 409 && again.body.code === 'NAME_TAKEN' && again.body.error === REASONS.taken, `second claim: ${JSON.stringify(again)}`);
    const acc = await postClaim(h, { name: 'Café Bot', to: to(2) });
    ok(acc.status === 200 && acc.body.name === 'cafe bot', `accented claim: ${JSON.stringify(acc.body)}`);
    // the chain itself: a second mintFor of the same name reverts NameTaken
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 120), t = to(3);
    const sig = await attester.signTypedData({ domain, types: mintRequestTypes, primaryType: 'MintRequest', message: mintRequest({ to: t, seed32: nameHash('pebble lantern'), nonce: await read('nonces', [t]), deadline }) });
    let rev = null;
    try { await pub.simulateContract({ address: CONTROLLER, abi: controllerAbi, functionName: 'mintFor', args: [t, 0, 'pebble lantern', ZERO32, ZERO32, deadline, sig], account: relayer }); }
    catch (e) { rev = e.walk(x => x.data?.errorName)?.data?.errorName; }
    ok(rev === 'NameTaken', `chain NameTaken: ${rev}`);
  }

  section('bad requests');
  {
    const cases = [
      [{ name: 'Tidy Marmalade', to: '0x0000000000000000000000000000000000000000' }, 400, 'BAD_ADDRESS'],
      [{ name: 'Tidy Marmalade', to: CONTROLLER }, 400, 'BAD_ADDRESS'],
      [{ name: 'Tidy Marmalade', to: TOKEN.toLowerCase() }, 400, 'BAD_ADDRESS'],
      [{ name: 'Tidy Marmalade', to: relayer.address }, 400, 'BAD_ADDRESS'],
      [{ name: 'Tidy Marmalade', to: linkRelayer.address }, 400, 'BAD_ADDRESS'],
      [{ name: 'Tidy Marmalade', to: attester.address }, 400, 'BAD_ADDRESS'],
      [{ name: 'Tidy Marmalade', to: '0x8537E408EBb12325D3A2d9Ef4369BfdEd93d70Dc' }, 400, 'BAD_ADDRESS'],
      [{ name: 'Tidy Marmalade', to: 'vitalik.eth' }, 400, 'BAD_ADDRESS'],
      [{ name: 'Tidy Marmalade' }, 400, 'BAD_REQUEST'],
      [{ name: 7, to: to(4) }, 400, 'BAD_REQUEST'],
      ['not json', 400, 'BAD_REQUEST'],
      ['[]', 400, 'BAD_REQUEST'],
      [JSON.stringify({ name: 'a'.repeat(3000), to: to(4) }), 400, 'BAD_REQUEST'],
      [{ name: 'Claude Bot II', to: to(4) }, 400, 'BAD_NAME'],
      [{ name: 'free airdrop', to: to(4) }, 400, 'BAD_NAME'],
      [{ name: 'r2 d2', to: to(4) }, 400, 'BAD_NAME'],
      [{ name: 'brass otto!', to: to(4) }, 400, 'BAD_NAME'],
      [{ name: '', to: to(4) }, 400, 'BAD_NAME'],
      [{ name: 'x'.repeat(33), to: to(4) }, 400, 'BAD_NAME'],
    ];
    for (const [b, status, code] of cases) { const r = await postClaim(h, b); ok(r.status === status && r.body?.code === code && typeof r.body.error === 'string', `${JSON.stringify(b).slice(0, 80)} → ${r.status} ${JSON.stringify(r.body)}`); }
    const noCt = await h.claim(req('/api/claim', { method: 'POST', body: JSON.stringify({ name: 'Tidy Marmalade', to: to(4) }) }));
    ok(noCt.status === 400, 'claim without a JSON content type');
    ok((await h.claim(req('/api/claim'))).status === 405, 'GET /api/claim is 405');
    ok((await getName(h, 'Tidy Marmalade')).body.claimable === true, 'nothing minted by bad requests');
  }

  section('paused');
  {
    await admin('setPaused', [true]);
    const r = await postClaim(h, { name: 'Tidy Marmalade', to: to(5) });
    ok(r.status === 503 && r.body.code === 'PAUSED', `paused: ${JSON.stringify(r)}`);
    await admin('setPaused', [false]);
    ok((await getName(h, 'Tidy Marmalade')).body.claimable === true, 'nothing minted while paused');
  }

  section('daily cap');
  {
    await admin('setDailyRelayCap', [await read('relayedToday')]);
    const r = await postClaim(h, { name: 'Tidy Marmalade', to: to(5) });
    ok(r.status === 429 && r.body.code === 'DAILY_CAP' && r.body.error === 'Claims are paused for today', `daily cap (429, not an outage): ${JSON.stringify(r)}`);
    await admin('setDailyRelayCap', [0n]);
    const r0 = await postClaim(h, { name: 'Tidy Marmalade', to: to(5) });
    ok(r0.status === 429 && r0.body.code === 'DAILY_CAP', 'cap 0 = relaying off');
    await admin('setDailyRelayCap', [1000n]);
  }

  section('expired deadline');
  {
    const late = makeHandlers(env, { now: () => Date.now() - (DEADLINE_SECONDS + 120) * 1000 });
    const before = await pub.getTransactionCount({ address: relayer.address });
    const r = await postClaim(late, { name: 'Tidy Marmalade', to: to(5) });
    ok(r.status === 503 && r.body.code === 'FAILED', `expired: ${JSON.stringify(r)}`);
    ok(logs.some(l => l.includes('claim:simulate:Expired')), 'expired caught at simulate');
    ok(await pub.getTransactionCount({ address: relayer.address }) === before, 'expired: nothing sent');
    ok((await getName(h, 'Tidy Marmalade')).body.claimable === true, 'expired: nothing minted');
  }

  section('config refusals');
  {
    const tries = [
      ['wrong chain id', { ...env, BB_CHAIN_ID: '8453' }],
      ['missing chain id', { ...env, BB_CHAIN_ID: undefined }],
      ['RPC on another chain', { ...env, BB_RPC_URL: plainUrl }],
      ['wrong attester key', { ...env, BB_ATTESTER_KEY: WRONG }],
      ['malformed attester key', { ...env, BB_ATTESTER_KEY: REL.slice(0, 40) }],
      ['missing relayer key', { ...env, BB_RELAYER_KEY: '' }],
      ['relayer == attester', { ...env, BB_RELAYER_KEY: ATT }],
    ];
    for (const [what, e] of tries) {
      const hx = makeHandlers(e);
      const r = await postClaim(hx, { name: 'Tidy Marmalade', to: to(6) });
      ok(r.status === 503 && r.body.code === 'CONFIG' && r.body.error === 'claims are unavailable right now', `${what}: ${JSON.stringify(r)}`);
      const again = await postClaim(hx, { name: 'Tidy Marmalade', to: to(6) });
      ok(again.status === 503, `${what}: stays refused`);
    }
    ok(logs.some(l => l.includes('does not derive to the controller attester()')), 'attester mismatch logged (without the key)');
    for (const e of [{ ...env, BB_CHAIN_ID: '8453' }, { ...env, BB_RPC_URL: plainUrl }]) {
      const r = await getName(makeHandlers(e), 'Pebble Lantern');
      ok(r.status === 503 && r.cache === 'no-store', `name refuses a wrong chain: ${JSON.stringify(r)}`);
    }
    const noChain = await getName(makeHandlers({ BB_CHAIN_ID: '8453' }), 'r2 d2');
    ok(noChain.status === 200 && noChain.body.reason === REASONS.letters, 'format answers need no chain');
    ok((await getName(h, 'Tidy Marmalade')).body.claimable === true, 'config refusals minted nothing');
  }

  section('wallet cap (10, contract)');
  {
    // 10 direct (unrelayed) Genesis mints by an anvil key: they count for the contract's cap, not the 3/day relay cap
    const C = acct(20), cw = createWalletClient({ account: C, chain: baseSepolia, transport: http(url) });
    await test.setBalance({ address: C.address, value: parseEther('1') });
    for (let i = 0; i < 10; i++) {
      const nm = `cap wallet ${'abcdefghij'[i]}`;
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 120);
      const sig = await attester.signTypedData({ domain, types: mintRequestTypes, primaryType: 'MintRequest', message: mintRequest({ to: C.address, seed32: nameHash(nm), nonce: await read('nonces', [C.address]), deadline }) });
      await pub.waitForTransactionReceipt({ hash: await cw.writeContract({ address: CONTROLLER, abi: controllerAbi, functionName: 'mint', args: [0, nm, ZERO32, ZERO32, deadline, sig] }) });
    }
    ok(await read('genesisMinted', [C.address]) === 10n, 'C has 10');
    const t0 = Date.now();
    const r = await postClaim(h, { name: 'Tidy Marmalade', to: C.address });
    ok(r.status === 429 && r.body.code === 'WALLET_CAP', `wallet cap: ${JSON.stringify(r)}`);
    console.log(`   (wallet cap answer in ${Date.now() - t0} ms)`);
  }

  section(`per-address cap (${MAX_PER_ADDRESS_PER_DAY} per ~24h)`);
  const B = to(7);
  {
    const t0 = Date.now();
    for (const nm of ['Amber Kettle', 'Brisk Heron', 'Copper Sprout']) { const r = await postClaim(h, { name: nm, to: B }); ok(r.status === 200, `B claim ${nm}: ${JSON.stringify(r.body)}`); }
    const r = await postClaim(h, { name: 'Dusky Fennel', to: B });
    ok(r.status === 429 && r.body.code === 'ADDRESS_DAILY_CAP', `4th claim: ${JSON.stringify(r)}`);
    console.log(`   (3 claims + refused 4th with a log scan: ${Date.now() - t0} ms)`);
    ok((await getName(h, 'Dusky Fennel')).body.claimable === true, '4th not minted');
    const other = await postClaim(h, { name: 'Dusky Fennel', to: to(8) });
    ok(other.status === 200, 'another address still can');
  }

  section('concurrency');
  {
    // same instance: serialized, both mint
    const [a, b] = await Promise.all([postClaim(h, { name: 'Gentle Quarry', to: to(9) }), postClaim(h, { name: 'Hollow Bramble', to: to(10) })]);
    ok(a.status === 200 && b.status === 200 && a.body.tokenId !== b.body.tokenId, `two concurrent: ${a.status} ${b.status}`);
    // same name twice at once: exactly one wins
    const [c1, c2] = await Promise.all([postClaim(h, { name: 'Ivory Puddle', to: to(11) }), postClaim(h, { name: 'Ivory Puddle', to: to(12) })]);
    ok([c1.status, c2.status].sort().join() === '200,409', `same name at once: ${c1.status} ${c2.status}`);
    // two instances (two serverless copies) sharing the relayer: each is a mint or a clean 503 BUSY, never a half
    const h2 = makeHandlers(env);
    const res = await Promise.all([postClaim(h, { name: 'Jolly Thimble', to: to(13) }), postClaim(h2, { name: 'Kindly Ember', to: to(14) })]);
    for (const [r, nm] of [[res[0], 'jolly thimble'], [res[1], 'kindly ember']]) {
      const s = (await getName(h, nm)).body;
      console.log(`   two instances: ${nm} → ${r.status}${r.body.code ? ' ' + r.body.code : ''}`);
      ok((r.status === 200 && s.owned) || (r.status === 503 && r.body.code === 'BUSY' && !s.owned), `two instances ${nm}: ${r.status} ${JSON.stringify(r.body)} owned=${s.owned}`);
    }
  }

  section('rolling window');
  {
    // the same scan with a 60-block window: B is still capped inside it, and free once 61 empty blocks pass
    const hw = makeHandlers(env, { windowBlocks: 60 });
    const still = await postClaim(hw, { name: 'Dusky Fennel Two', to: B });
    ok(still.status === 429 && still.body.code === 'ADDRESS_DAILY_CAP', `inside the window: ${JSON.stringify(still.body)}`);
    await test.mine({ blocks: 61, interval: 1 });
    const r = await postClaim(hw, { name: 'Dusky Fennel Two', to: B });
    ok(r.status === 200, `B can claim again once the window has passed: ${JSON.stringify(r.body)}`);
  }

  // ================================================================ /api/link
  section('link: setup');
  const linkPostBodies = [], linkCodes = [], agentSigs = [];
  const postLink = async (hh, b) => {
    const r = await hh.link(req('/api/link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof b === 'string' ? b : JSON.stringify(b) }));
    const text = await r.text(); bodies.push(text); linkPostBodies.push(text);
    let body = null; try { body = JSON.parse(text); } catch {}
    return { status: r.status, cache: r.headers.get('cache-control'), body };
  };
  const getLink = async (hh, q) => {
    const r = await hh.link(req('/api/link?' + new URLSearchParams(typeof q === 'object' ? q : { token: String(q) })));
    const text = await r.text(); bodies.push(text);
    let body = null; try { body = JSON.parse(text); } catch {}
    return { status: r.status, cache: r.headers.get('cache-control'), body };
  };
  const nowS = () => Math.floor(Date.now() / 1000);
  const skNonce = t => read('statusKeyNonces', [BigInt(t)]);
  const keyOf = async t => { const [v, , set] = await pub.readContract({ address: TOKEN, abi: tokenAbi, functionName: 'tokenParam', args: [BigInt(t), STATUS_KEY] }); return set ? v : ZERO32; };
  const ownerSign = (signer, { tokenId, statusKey, nonce, deadline }) =>
    signer.signTypedData({ domain, types: setStatusKeyTypes, primaryType: 'SetStatusKey', message: { tokenId: BigInt(tokenId), statusKey, nonce: BigInt(nonce), deadline: BigInt(deadline) } });
  const agent = () => { const priv = ed25519.utils.randomPrivateKey(); return { priv, pub: ed25519.getPublicKey(priv), key: bytesToHex(ed25519.getPublicKey(priv)) }; };
  // a full, valid link request; `edit` can change the agent's message text before it signs
  async function linkReq(tokenId, ownerAcct, ag, { nonce, expires = nowS() + 600, deadline = nowS() + 600, edit = m => m, msgOwner = ownerAcct.address, sigBy = ownerAcct } = {}) {
    nonce ??= await skNonce(tokenId);
    const msg = edit(linkMessage({ tokenId: BigInt(tokenId), owner: msgOwner, key: ag.key, nonce, expires }));
    const sig = ed25519.sign(new TextEncoder().encode(msg), ag.priv);
    const code = makeLinkCode(ag.pub, sig);
    linkCodes.push(code); agentSigs.push(bytesToHex(sig).slice(2));
    const ownerSig = await ownerSign(sigBy, { tokenId, statusKey: ag.key, nonce, deadline });
    return { tokenId, code, expires: isoOf(expires), deadline, ownerSig };
  }
  async function unlinkReq(tokenId, ownerAcct, { deadline = nowS() + 600 } = {}) {
    return { tokenId, unlink: true, deadline, ownerSig: await ownerSign(ownerAcct, { tokenId, statusKey: ZERO32, nonce: await skNonce(tokenId), deadline }) };
  }
  const O = acct(200), O2 = acct(201), O3 = acct(202);
  for (const a of [O, O2, O3]) await test.setBalance({ address: a.address, value: parseEther('1') });
  const minted = {};
  for (const [nm, who] of [['Velvet Thistle', O], ['Mossy Lantern', O2], ['Quiet Saffron', O], ['Plucky Juniper', O], ['Sleepy Walnut', O3]]) {
    const r = await postClaim(h, { name: nm, to: who.address });
    ok(r.status === 200, `claim for link tests ${nm}: ${JSON.stringify(r.body)}`);
    minted[nm] = r.body.tokenId;
  }
  const T1 = minted['Velvet Thistle'], T2 = minted['Mossy Lantern'], T3 = minted['Quiet Saffron'], T6 = minted['Plucky Juniper'], T7 = minted['Sleepy Walnut'];
  const ow = a => createWalletClient({ account: a, chain: baseSepolia, transport: http(url) });
  const sent = () => pub.getTransactionCount({ address: linkRelayer.address });
  const sentClaim = () => pub.getTransactionCount({ address: relayer.address });

  section('link: digest');
  {
    const msg = { tokenId: BigInt(T1), statusKey: '0x' + 'ab'.repeat(32), nonce: 5n, deadline: 1_900_000_000n };
    const local = hashTypedData({ domain, types: setStatusKeyTypes, primaryType: 'SetStatusKey', message: msg });
    ok(local === await read('setStatusKeyDigest', [msg.tokenId, msg.statusKey, 5n, msg.deadline]), 'SetStatusKey digest local == setStatusKeyDigest');
  }

  section('link: happy');
  let A1, linkTx;
  {
    const g0 = await getLink(h, T1);
    ok(g0.status === 200 && g0.body.linked === false && g0.body.reason === 'no key' && g0.body.nextNonce === 0 && g0.body.statusKey === ZERO32, `before: ${JSON.stringify(g0.body)}`);
    ok(g0.cache === 'public, s-maxage=15, stale-while-revalidate=60', `GET link cache: ${g0.cache}`);
    A1 = agent();
    const b = await linkReq(T1, O, A1);
    const r = await postLink(h, b);
    ok(r.status === 200 && /^0x[0-9a-f]{64}$/.test(r.body.tx) && r.body.tokenId === T1 && r.body.statusKey === A1.key && r.body.fresh === r.body.tx, `link: ${JSON.stringify(r)}`);
    ok(JSON.stringify(Object.keys(r.body)) === JSON.stringify(['tx', 'tokenId', 'statusKey', 'fresh']), 'link shape');
    ok(r.cache === 'no-store', 'link POST is no-store');
    linkTx = r.body.tx;
    ok(await keyOf(T1) === A1.key && await skNonce(T1) === 1n, 'statusKey on chain == pub; nonce 1');
    const t = await pub.getTransaction({ hash: linkTx });
    ok(t.from.toLowerCase() === linkRelayer.address.toLowerCase(), `link sent by the LINK relayer: ${t.from}`);
    ok(t.input.length === 2 + (4 + 32 * 4 + 32 + 96 + 108) * 2 && t.input.endsWith(agentSigs.at(-1)), `calldata carries the 108-byte trailer (${(t.input.length - 2) / 2} bytes)`);
    const g = await getLink(h, { token: String(T1), fresh: linkTx });
    ok(g.body.linked === true && g.body.reason === null && g.body.owner === O.address && g.body.statusKey === A1.key && g.body.tx === linkTx
      && g.body.sig === '0x' + agentSigs.at(-1) && g.body.nonce === 0 && g.body.expires === b.expires && g.body.nextNonce === 1, `GET linked: ${JSON.stringify(g.body)}`);
    ok(g.cache === 'no-store', 'GET with fresh is no-store');
    ok(JSON.stringify(Object.keys(g.body)) === JSON.stringify(['tokenId', 'statusKey', 'owner', 'linked', 'reason', 'sig', 'nonce', 'expires', 'tx', 'nextNonce']), 'GET link shape');
    // the public recipe, without our server: tx input → trailer → canonical message → verify
    const tr = parseTrailer('0x' + t.input.slice(-216));
    const m = linkMessage({ tokenId: BigInt(T1), owner: O.address, key: A1.key, nonce: tr.nonce, expires: tr.expires });
    ok(parseLinkMessage(m) !== null && strictVerify(tr.sig, m, A1.pub), 'recipe: re-verify from the chain alone');
  }

  section('link: refusals');
  {
    const before = await sent();
    const A2 = agent();
    const expect = async (what, b, status, code, hh = h) => { const r = await postLink(hh, b); ok(r.status === status && r.body?.code === code && typeof r.body.error === 'string', `${what}: ${r.status} ${JSON.stringify(r.body)}`); };
    await expect('replayed code (nonce moved)', { ...(await linkReq(T1, O, A2, { nonce: 0n })), ownerSig: await ownerSign(O, { tokenId: T1, statusKey: A2.key, nonce: 1n, deadline: nowS() + 600 }) }, 400, 'BAD_LINK');
    {
      const b = await linkReq(T1, O, A2, { nonce: 0n }); // a stale owner sig too
      await expect('replayed owner sig (old nonce)', b, 403, 'NOT_OWNER');
    }
    await expect('owner sig from someone else', await linkReq(T1, O, A2, { sigBy: O2 }), 403, 'NOT_OWNER');
    await expect('agent message names another owner', await linkReq(T1, O, A2, { msgOwner: O2.address }), 400, 'BAD_LINK');
    await expect('wrong chain in message', await linkReq(T1, O, A2, { edit: m => m.replace('chain: 84532', 'chain: 8453') }), 400, 'BAD_LINK');
    await expect('wrong contract in message', await linkReq(T1, O, A2, { edit: m => m.replace(CONTROLLER, '0x4b4b412235196621EF1D9b46Bb5350347bd01041') }), 400, 'BAD_LINK');
    await expect('wrong token in message', await linkReq(T1, O, A2, { edit: m => m.replace(`token: ${T1}`, `token: ${T2}`) }), 400, 'BAD_LINK');
    await expect('prove-domain message used as a link', await linkReq(T1, O, A2, { edit: () => `blockbuddies prove v1 · https://blockbuddies.test · ${'ab'.repeat(16)} · ${isoOf(nowS())}` }), 400, 'BAD_LINK');
    await expect('prove-domain first line on link fields', await linkReq(T1, O, A2, { edit: m => m.replace(LINK_DOMAIN, 'blockbuddies prove v1') }), 400, 'BAD_LINK');
    await expect('expired', await linkReq(T1, O, A2, { expires: nowS() - 5 }), 400, 'EXPIRED');
    await expect('expires > now + 15 min', await linkReq(T1, O, A2, { expires: nowS() + LINK_WINDOW_SECONDS + 60 }), 400, 'EXPIRED');
    await expect('deadline past', await linkReq(T1, O, A2, { deadline: nowS() - 5 }), 400, 'EXPIRED');
    await expect('deadline > now + 15 min', await linkReq(T1, O, A2, { deadline: nowS() + LINK_WINDOW_SECONDS + 60 }), 400, 'EXPIRED');
    {
      const b = await linkReq(T1, O, A2), raw = Buffer.from(b.code.slice(5), 'base64url');
      await expect('code 95 bytes', { ...b, code: 'bbl1.' + raw.subarray(0, 95).toString('base64url') }, 400, 'BAD_LINK');
      await expect('code 97 bytes', { ...b, code: 'bbl1.' + Buffer.concat([raw, Buffer.from([1])]).toString('base64url') }, 400, 'BAD_LINK');
      await expect('code with padding', { ...b, code: 'bbl1.' + raw.toString('base64') }, 400, 'BAD_LINK');
      await expect('a private key pasted', { ...b, code: bytesToHex(A2.priv).slice(2) }, 400, 'BAD_LINK');
      await expect('expires with fraction', { ...b, expires: b.expires.replace('Z', '.000Z') }, 400, 'BAD_LINK');
      await expect('ownerSig 64 bytes', { ...b, ownerSig: b.ownerSig.slice(0, 130) }, 400, 'BAD_REQUEST');
      await expect('no tokenId', { ...b, tokenId: undefined }, 400, 'BAD_REQUEST');
      await expect('both code and unlink', { ...b, unlink: true }, 400, 'BAD_REQUEST');
      await expect('not json', 'nope', 400, 'BAD_REQUEST');
      await expect('no such token', { ...b, tokenId: 999_999 }, 400, 'BAD_REQUEST');
      // small-order key: the owner signs it as statusKey, the "agent" sig is anything
      const id = new Uint8Array(32); id[0] = 1;
      const so = { ...b, code: makeLinkCode(id, hexToBytes(`0x${agentSigs.at(-1)}`)), ownerSig: await ownerSign(O, { tokenId: T1, statusKey: bytesToHex(id), nonce: 1n, deadline: b.deadline }) };
      await expect('small-order key', so, 400, 'BAD_LINK');
      // non-canonical signature: s + L
      const L = 2n ** 252n + 27742317777372353535851937790883648493n;
      const sg = hexToBytes(`0x${agentSigs.at(-1)}`);
      let sN = 0n; for (let i = 63; i >= 32; i--) sN = (sN << 8n) | BigInt(sg[i]);
      sN += L; const s2 = new Uint8Array(sg); for (let i = 32; i < 64; i++) { s2[i] = Number(sN & 255n); sN >>= 8n; }
      await expect('non-canonical signature', { ...b, code: makeLinkCode(A2.pub, s2) }, 400, 'BAD_LINK');
    }
    ok(await sent() === before, 'refusals sent nothing');
    ok(await keyOf(T1) === A1.key, 'refusals changed nothing');
    ok((await postLink(h, await linkReq(T1, O, A2))).status === 200, 'a fresh valid request still works after all that (change key)');
    ok(await keyOf(T1) === A2.key && (await getLink(h, T1)).body.linked === true, 'key changed and linked');
  }

  section('link: unlink');
  {
    const r = await postLink(h, await unlinkReq(T1, O));
    ok(r.status === 200 && r.body.statusKey === ZERO32 && r.body.tokenId === T1, `unlink: ${JSON.stringify(r.body)}`);
    ok(await keyOf(T1) === ZERO32, 'statusKey 0 on chain');
    const t = await pub.getTransaction({ hash: r.body.tx });
    ok(t.input.length === 2 + (4 + 32 * 4 + 32 + 96) * 2, 'unlink carries no trailer');
    const g = await getLink(h, T1);
    ok(g.body.linked === false && g.body.reason === 'no key' && g.body.nextNonce === 3, `after unlink: ${JSON.stringify(g.body)}`);
    const bad = await postLink(h, await unlinkReq(T1, O2));
    ok(bad.status === 403 && bad.body.code === 'NOT_OWNER', 'unlink by a non-owner refused');
  }

  section('link: per-token cap');
  {
    // T1 has had 3 relayed key changes today (link, change, unlink)
    const r = await postLink(h, await linkReq(T1, O, agent()));
    ok(r.status === 429 && r.body.code === 'TOKEN_LINK_CAP', `4th change on T1: ${JSON.stringify(r.body)}`);
    ok(MAX_LINKS_PER_TOKEN_PER_DAY === 3, 'per-token cap is 3');
    // unlink is exempt from the per-token cap: after 3 links on T6, a 4th link is refused but an unlink lands
    for (let i = 0; i < 3; i++) { const l = await postLink(h, await linkReq(T6, O, agent())); ok(l.status === 200, `T6 link ${i + 1}: ${JSON.stringify(l.body)}`); }
    const l4 = await postLink(h, await linkReq(T6, O, agent()));
    ok(l4.status === 429 && l4.body.code === 'TOKEN_LINK_CAP', `T6 4th link: ${JSON.stringify(l4.body)}`);
    const ul = await postLink(h, await unlinkReq(T6, O));
    ok(ul.status === 200 && ul.body.statusKey === ZERO32 && await keyOf(T6) === ZERO32, `unlink after 3 links lands: ${JSON.stringify(ul.body)}`);
    const l5 = await postLink(h, await linkReq(T6, O, agent()));
    ok(l5.status === 429 && l5.body.code === 'TOKEN_LINK_CAP', `a link after that unlink is still capped: ${JSON.stringify(l5.body)}`);
    const hw = makeHandlers(env, { linkWindowBlocks: 5 });
    await test.mine({ blocks: 6, interval: 1 });
    const r2 = await postLink(hw, await linkReq(T1, O, agent()));
    ok(r2.status === 200, `T1 again once the window has passed: ${JSON.stringify(r2.body)}`);
  }

  section('link: chain reads (direct writes, transfer, tampering, contracts, other selectors)');
  {
    // a key written straight onto the token by the holder: no relayed tx
    const Akey = agent().key;
    await pub.waitForTransactionReceipt({ hash: await ow(O2).writeContract({ address: TOKEN, abi: tokenAbi, functionName: 'configureTokenParam', args: [BigInt(T2), STATUS_KEY, Akey] }) });
    ok(await keyOf(T2) === Akey, 'holder wrote T2 key directly');
    let g = await getLink(h, T2);
    ok(g.body.linked === false && g.body.reason === 'key set by owner' && g.body.nextNonce === 0, `direct write: ${JSON.stringify(g.body)}`);
    // a direct write AFTER a relayed link replaces the relayed key
    const AT = agent();
    ok((await postLink(h, await linkReq(T3, O, AT))).status === 200, 'T3 linked');
    ok((await getLink(h, T3)).body.linked === true, 'T3 GET linked');
    await pub.waitForTransactionReceipt({ hash: await ow(O).writeContract({ address: TOKEN, abi: tokenAbi, functionName: 'configureTokenParam', args: [BigInt(T3), STATUS_KEY, Akey] }) });
    g = await getLink(h, T3);
    ok(g.body.linked === false && g.body.reason === 'key set by owner', `direct write after link: ${JSON.stringify(g.body)}`);
    // writing the linked key back makes it linked again (same key, same owner, the agent's consent stands)
    await pub.waitForTransactionReceipt({ hash: await ow(O).writeContract({ address: TOKEN, abi: tokenAbi, functionName: 'configureTokenParam', args: [BigInt(T3), STATUS_KEY, AT.key] }) });
    ok((await getLink(h, T3)).body.linked === true, 'same key written back: linked');
    // transfer: the hook clears the key; the new owner writing the same key back is not the agent's link
    // (gas 500k: with a wallet's estimate the hook's clear runs out of gas, see the next case)
    await pub.waitForTransactionReceipt({ hash: await ow(O).writeContract({ address: TOKEN, abi: tokenAbi, functionName: 'transferFrom', args: [O.address, O3.address, BigInt(T3)], gas: 500_000n }) });
    g = await getLink(h, T3);
    ok(g.body.linked === false && g.body.reason === 'no key' && await keyOf(T3) === ZERO32, `after transfer: ${JSON.stringify(g.body)}`);
    await pub.waitForTransactionReceipt({ hash: await ow(O3).writeContract({ address: TOKEN, abi: tokenAbi, functionName: 'configureTokenParam', args: [BigInt(T3), STATUS_KEY, AT.key] }) });
    g = await getLink(h, T3);
    ok(g.body.linked === false && g.body.reason === 'Not linked' && g.body.owner === O.address, `new owner re-writes the old key: ${JSON.stringify(g.body)}`);
    // a transfer at the wallet-estimated gas limit: eth_estimateGas succeeds with the hook's try/catch failing, so the
    // clear runs out of gas (StatusKeyClearFailed) and the key stays. The owner check still says "Not linked".
    ok((await getLink(h, T1)).body.linked === true, 'T1 linked before its transfer');
    const tr1 = await pub.waitForTransactionReceipt({ hash: await ow(O).writeContract({ address: TOKEN, abi: tokenAbi, functionName: 'transferFrom', args: [O.address, O2.address, BigInt(T1)] }) });
    const clearFailed = tr1.logs.some(l => l.topics[0] === '0xcd8ee92310a99b426ba55d671379d685b27b42f8e8625ebfd108e0c8e0798b98');
    console.log(`   transfer at estimated gas: statusKey ${clearFailed ? 'NOT cleared (StatusKeyClearFailed)' : 'cleared'}`);
    g = await getLink(h, T1);
    ok(g.body.linked === false && g.body.reason === (await keyOf(T1) === ZERO32 ? 'no key' : 'Not linked'), `after transfer (estimated gas): ${JSON.stringify(g.body)}`);
    const old = await linkReq(T3, O, agent());
    const rr = await postLink(h, old);
    ok(rr.status === 403 && rr.body.code === 'NOT_OWNER', 'the old owner can no longer link');

    // sent straight to the controller by someone else (not our relayer): with a tampered or missing trailer
    const sendRaw = async (from, to, data) => pub.waitForTransactionReceipt({ hash: await ow(from).sendTransaction({ to, data }) });
    const raw = async (tokenId, holder, ag, trailerFn) => {
      const nonce = await skNonce(tokenId), expires = BigInt(nowS() + 600), deadline = BigInt(nowS() + 600);
      const sig = ed25519.sign(new TextEncoder().encode(linkMessage({ tokenId: BigInt(tokenId), owner: holder.address, key: ag.key, nonce, expires })), ag.priv);
      const ownerSig = await ownerSign(holder, { tokenId, statusKey: ag.key, nonce, deadline });
      const data = encodeFunctionData({ abi: controllerAbi, functionName: 'setStatusKeyFor', args: [BigInt(tokenId), ag.key, deadline, ownerSig] });
      return data + trailerFn(encodeTrailer({ nonce, expires, sig })).replace(/^0x/, '');
    };
    const T4 = (await postClaim(h, { name: 'Tawny Pickle', to: O2.address })).body.tokenId;
    ok(Number.isInteger(T4), 'T4 claimed');
    const cases = [
      ['valid trailer, sent by a stranger', t => t, true],
      ['tampered sig byte', t => t.slice(0, -2) + (t.endsWith('00') ? '01' : '00'), 'Not linked'],
      ['tampered expires', t => t.slice(0, 2 + 72) + 'f' + t.slice(2 + 73), 'Not linked'],
      ['wrong magic', t => '0x62626c32' + t.slice(10), 'Not linked'],
      ['short trailer', t => t.slice(0, -2), 'Not linked'],
      ['no trailer', () => '0x', 'key set by owner'],
    ];
    for (const [what, fn, want] of cases) {
      const rc = await sendRaw(O3, CONTROLLER, await raw(T4, O2, agent(), fn));
      ok(rc.status === 'success', `${what}: the call itself succeeds`);
      const gg = await getLink(h, T4);
      ok(want === true ? gg.body.linked === true : gg.body.linked === false && gg.body.reason === want, `${what}: ${JSON.stringify(gg.body)}`);
    }
    // the same call made through a contract (tx.to is not the controller) is never counted
    const FWD = '0x00000000000000000000000000000000000b0b01';
    const runtime = '0x365f5f375f5f365f5f73' + CONTROLLER.slice(2).toLowerCase() + '5af1602657' + '5f5ffd' + '5b00';
    await test.setCode({ address: FWD, bytecode: runtime });
    const viaFwd = await sendRaw(O3, FWD, await raw(T4, O2, agent(), t => t));
    ok(viaFwd.status === 'success' && viaFwd.logs.some(l => l.address.toLowerCase() === CONTROLLER.toLowerCase()), 'forwarded call reached the controller');
    g = await getLink(h, T4);
    ok(g.body.linked === false && g.body.reason === 'Not linked', `via a contract: ${JSON.stringify(g.body)}`);
    // another selector: mintFor with a statusKey emits StatusKeySet but is never a consent
    const deadline = BigInt(nowS() + 120), am = agent();
    const sig = await attester.signTypedData({ domain, types: mintRequestTypes, primaryType: 'MintRequest', message: { ...mintRequest({ to: O3.address, seed32: nameHash('ochre bramble'), nonce: await read('nonces', [O3.address]), deadline }), statusKey: am.key } });
    const rcpt = await sendRaw(O3, CONTROLLER, encodeFunctionData({ abi: controllerAbi, functionName: 'mintFor', args: [O3.address, 0, 'ochre bramble', ZERO32, am.key, deadline, sig] })
      + encodeTrailer({ nonce: 0n, expires: BigInt(nowS() + 600), sig: ed25519.sign(new Uint8Array(1), am.priv) }).slice(2));
    const T5 = Number((await getName(h, 'ochre bramble')).body.tokenId);
    ok(rcpt.status === 'success' && await keyOf(T5) === am.key, 'mintFor with a statusKey');
    g = await getLink(h, T5);
    ok(g.body.linked === false && g.body.reason === 'key set by owner' && g.body.nextNonce === 0, `other selector: ${JSON.stringify(g.body)}`);
    const none = await getLink(h, 999_999);
    ok(none.status === 200 && none.body.linked === false && none.body.reason === 'no such buddy', `no such token: ${JSON.stringify(none.body)}`);
    for (const q of [{ token: 'abc' }, { token: '-1' }, {}, { token: '01' }]) ok((await getLink(h, q)).status === 400, `GET bad token ${JSON.stringify(q)}`);
    ok((await h.link(req('/api/link?token=1', { method: 'PUT' }))).status === 405, 'PUT is 405');
  }

  section('link: trailer vs none (same input)');
  {
    const ag = agent(), nonce = await skNonce(T2), expires = BigInt(nowS() + 600), deadline = BigInt(nowS() + 600);
    const ownerSig = await ownerSign(O2, { tokenId: T2, statusKey: ag.key, nonce, deadline });
    const args = [BigInt(T2), ag.key, deadline, ownerSig];
    const sig = ed25519.sign(new TextEncoder().encode(linkMessage({ tokenId: BigInt(T2), owner: O2.address, key: ag.key, nonce, expires })), ag.priv);
    const dataSuffix = encodeTrailer({ nonce, expires, sig });
    const base = { address: CONTROLLER, abi: controllerAbi, functionName: 'setStatusKeyFor', account: linkRelayer };
    const gNo = await pub.estimateContractGas({ ...base, args }), gYes = await pub.estimateContractGas({ ...base, args, dataSuffix });
    console.log(`   setStatusKeyFor gas: ${gNo} without trailer, ${gYes} with (+${gYes - gNo})`);
    ok(gYes > gNo && gYes - gNo < 3_000n && gYes < 150_000n, `gas with trailer is fine: ${gNo} → ${gYes}`);
    const revertOf = async extra => { try { await pub.simulateContract({ ...base, ...extra }); return 'ok'; } catch (e) { return e.walk(x => x.data?.errorName)?.data?.errorName ?? 'error'; } };
    const badArgs = [BigInt(T2), ag.key, deadline, await ownerSign(O3, { tokenId: T2, statusKey: ag.key, nonce, deadline })];
    const r1 = await revertOf({ args: badArgs }), r2 = await revertOf({ args: badArgs, dataSuffix });
    ok(r1 === 'BadSignature' && r2 === 'BadSignature', `bad owner sig reverts the same with and without the trailer: ${r1} / ${r2}`);
    const late = [BigInt(T2), ag.key, BigInt(nowS() - 10), ownerSig];
    ok(await revertOf({ args: late }) === 'Expired' && await revertOf({ args: late, dataSuffix }) === 'Expired', 'expired deadline reverts the same');
    ok(await revertOf({ args, dataSuffix }) === 'ok', 'the good input succeeds with the trailer');
  }

  section('link: global cap');
  {
    // the global cap counts the LINK relayer's nonce over the window: it sends nothing but setStatusKeyFor.
    // (anvil key 8 has real testnet history, so read the delta the way the server does, not since the fork.)
    const gh = await pub.getBlockNumber();
    const ours = Number((await pub.getTransactionCount({ address: linkRelayer.address, blockNumber: gh })) - (await pub.getTransactionCount({ address: linkRelayer.address, blockNumber: gh - BigInt(WINDOW_BLOCKS) })));
    ok(ours >= (await sent()) - linkNonce0, `relayer nonce delta over the window (${ours}) covers this run's sends`);
    // a claim-relayer StatusKeySet (mintFor with a statusKey) in the window must not count toward the link caps
    {
      const am = agent(), deadline = BigInt(nowS() + 120);
      const sig = await attester.signTypedData({ domain, types: mintRequestTypes, primaryType: 'MintRequest', message: { ...mintRequest({ to: O3.address, seed32: nameHash('umber bramble'), nonce: await read('nonces', [O3.address]), deadline }), statusKey: am.key } });
      const rc = await pub.waitForTransactionReceipt({ hash: await createWalletClient({ account: relayer, chain: baseSepolia, transport: http(url) }).writeContract({ address: CONTROLLER, abi: controllerAbi, functionName: 'mintFor', args: [O3.address, 0, 'umber bramble', ZERO32, am.key, deadline, sig] }) });
      ok(rc.status === 'success', 'claim relayer sent a StatusKeySet (mintFor with a key)');
    }
    const rl = makeHandlers(env, { maxLinksPerDay: ours + 1 });
    const capped = makeHandlers(env, { maxLinksPerDay: ours });
    const b = await linkReq(T2, O2, agent());
    const c1 = await postLink(capped, b);
    ok(c1.status === 429 && c1.body.code === 'LINK_DAILY_CAP' && c1.body.error === 'Linking is paused for today', `global cap (429, not an outage): ${JSON.stringify(c1.body)}`);
    const c2 = await postLink(rl, b);
    ok(c2.status === 200, `under the global cap (stranger txs not counted): ${JSON.stringify(c2.body)}`);
    const c3 = await postLink(rl, await linkReq(T2, O2, agent()));
    ok(c3.status === 429 && c3.body.code === 'LINK_DAILY_CAP', 'and capped right after');
    const u3 = await postLink(rl, await unlinkReq(T2, O2));
    ok(u3.status === 429 && u3.body.code === 'LINK_DAILY_CAP', `an unlink obeys the global cap: ${JSON.stringify(u3.body)}`);
    ok(await keyOf(T2) !== ZERO32, 'the capped unlink changed nothing');
    ok((await postClaim(rl, { name: 'Russet Pebble', to: to(30) })).status === 200, 'claims are not affected by the link cap');
  }

  section('link: separate relayer (concurrency, config)');
  {
    // a claim and a link at the same moment on one instance: different relayers and locks, both land
    const lb = await linkReq(T7, O3, agent());
    const [cl, lk] = await Promise.all([postClaim(h, { name: 'Wobbly Quokka', to: to(32) }), postLink(h, lb)]);
    ok(cl.status === 200 && lk.status === 200, `claim + link concurrently: ${cl.status} ${JSON.stringify(cl.body)} / ${lk.status} ${JSON.stringify(lk.body)}`);
    const [tc, tl] = await Promise.all([pub.getTransaction({ hash: cl.body.tx }), pub.getTransaction({ hash: lk.body.tx })]);
    ok(tc.from.toLowerCase() === relayer.address.toLowerCase() && tl.from.toLowerCase() === linkRelayer.address.toLowerCase(), 'claim from the claim relayer, link from the link relayer');
    ok((await getName(h, 'Wobbly Quokka')).body.owned === true && (await getLink(h, T7)).body.linked === true, 'both on chain');

    // misconfig: the link POST refuses (CONFIG, nothing sent); GET /api/link, names and claims keep working
    const tries = [
      ['missing link relayer key', { ...env, BB_LINK_RELAYER_KEY: undefined }],
      ['empty link relayer key', { ...env, BB_LINK_RELAYER_KEY: '' }],
      ['malformed link relayer key', { ...env, BB_LINK_RELAYER_KEY: LREL.slice(0, 40) }],
      ['link relayer == claim relayer', { ...env, BB_LINK_RELAYER_KEY: REL }],
      ['link relayer == attester key', { ...env, BB_LINK_RELAYER_KEY: ATT }],
      ['link relayer == attester() with no attester key set', { ...env, BB_ATTESTER_KEY: undefined, BB_LINK_RELAYER_KEY: ATT }],
    ];
    let i = 40;
    for (const [what, e] of tries) {
      const hx = makeHandlers(e);
      const [beforeL, beforeC] = [await sent(), await sentClaim()];
      const r = await postLink(hx, await linkReq(T7, O3, agent()));
      ok(r.status === 503 && r.body.code === 'CONFIG', `${what}: link ${JSON.stringify(r)}`);
      ok((await postLink(hx, await unlinkReq(T7, O3))).status === 503, `${what}: unlink refused too, and stays refused`);
      ok(await sent() === beforeL && await sentClaim() === beforeC, `${what}: nothing sent`);
      const g = await getLink(hx, T7);
      ok(g.status === 200 && g.body.linked === true, `${what}: GET /api/link still works`);
      ok((await getName(hx, 'Pebble Lantern')).status === 200, `${what}: GET /api/name still works`);
      if (e.BB_ATTESTER_KEY) {
        const c = await postClaim(hx, { name: `Quokka ${['Acorn', 'Bramble', 'Cobble', 'Dapple', 'Ember', 'Fennel'][i - 40]}`, to: to(i) });
        ok(c.status === 200, `${what}: claims still work: ${JSON.stringify(c.body)}`);
      }
      i++;
    }
    ok(logs.some(l => l === '[claim-api] link:config: BB_LINK_RELAYER_KEY must not be the claim relayer key'), 'same-key misconfig logged (without the key)');
    ok(logs.some(l => l === '[claim-api] link:config: BB_LINK_RELAYER_KEY is missing or not a 32-byte hex key'), 'missing link key logged');
    ok(logs.some(l => l === '[claim-api] link:config: BB_LINK_RELAYER_KEY must not be the controller attester()'), 'attester() match logged');
  }

  section('link: refusals when a count cannot be read / config');
  {
    const hx = makeHandlers({ ...env, BB_RPC_URL: plainUrl });
    const r = await postLink(hx, await linkReq(T2, O2, agent()));
    ok(r.status === 503 && r.body.code === 'CONFIG', `wrong chain RPC: ${JSON.stringify(r.body)}`);
    const g = await getLink(hx, T2);
    ok(g.status === 503 && g.cache === 'no-store', 'GET refuses a wrong chain');
    const hp = makeHandlers(env);
    await admin('setPaused', [true]);
    const p = await postLink(hp, await linkReq(T2, O2, agent()));
    ok(p.status === 503 && p.body.code === 'PAUSED', `paused: ${JSON.stringify(p.body)}`);
    await admin('setPaused', [false]);
  }


  // ================================================================ cap scans under a limited RPC
  // Fail closed (a failed, partial or short read refuses), only exact shortcuts, bounded calls and
  // time with 429 backoff, then 503 RPC_UNAVAILABLE. Every refusal here must carry no tx and move no relayer nonce.
  section('cap scans: claims (atAddressCap)');
  const penv = { ...env, BB_RPC_URL: proxyUrl };
  const SK_NONCES = toFunctionSelector('statusKeyNonces(uint256)'), GENESIS = toFunctionSelector('genesisMinted(address)');
  const pastReads = sel => (seen.log ?? []).filter(x => x.m === 'eth_call' && x.params[0].data?.startsWith(sel) && x.params[1] !== 'latest' && x.params[1] !== 'pending').length;
  // n direct (unrelayed) Genesis mints: they count for genesisMinted, so the shortcut can't skip the scan, but not for the cap
  async function directMints(a, n, word) {
    const cw = createWalletClient({ account: a, chain: baseSepolia, transport: http(url) });
    await test.setBalance({ address: a.address, value: parseEther('1') });
    for (let i = 0; i < n; i++) {
      const nm = `${word} ${'abcdefghij'[i]}`, deadline = BigInt(Math.floor(Date.now() / 1000) + 120);
      const sig = await attester.signTypedData({ domain, types: mintRequestTypes, primaryType: 'MintRequest', message: mintRequest({ to: a.address, seed32: nameHash(nm), nonce: await read('nonces', [a.address]), deadline }) });
      await pub.waitForTransactionReceipt({ hash: await cw.writeContract({ address: CONTROLLER, abi: controllerAbi, functionName: 'mint', args: [0, nm, ZERO32, ZERO32, deadline, sig] }) });
    }
  }
  const D = acct(60), E2 = acct(61);
  await directMints(D, 3, 'scan dee');
  await directMints(E2, 3, 'scan eee');
  ok(await read('genesisMinted', [D.address]) === 3n && await read('genesisMinted', [E2.address]) === 3n, 'D and E have 3 direct Genesis mints, 0 relayed');
  const noSend = async (what, fn) => {
    const [c0, l0] = [await sentClaim(), await sent()];
    const r = await fn();
    ok(await sentClaim() === c0 && await sent() === l0, `${what}: no relayer nonce moved`);
    ok(!r.body?.tx, `${what}: no tx in the body`);
    return r;
  };
  const lastLog = () => logs[logs.length - 1];
  {
    // shortcut: genesisMinted(to) < 3 → no getLogs at all, even on an RPC that 429s every getLogs
    setFault({ logs429: Infinity });
    const r = await postClaim(makeHandlers(penv), { name: 'Prim Teapot', to: to(60) });
    ok(r.status === 200 && !seen.eth_getLogs, `shortcut: claim with 0 getLogs calls (${seen.eth_getLogs ?? 0}): ${JSON.stringify(r.body)}`);

    // at cap: B has ≥ 3 relayed in the window. Range-limited RPC (1000 blocks): the scan stops at 3, long before the floor
    setFault({ range: 1000 });
    const c = await noSend('at cap', () => postClaim(makeHandlers(penv), { name: 'Fuzzy Ledger', to: B }));
    ok(c.status === 429 && c.body.code === 'ADDRESS_DAILY_CAP', `at cap through a 1000-block RPC: ${JSON.stringify(c.body)}`);
    ok(seen.eth_getLogs <= 12 && pastReads(GENESIS) === 0, `stopped at 3: ${seen.eth_getLogs} getLogs (6 range errors + one batch; a full window is 44+), no completeness reads`);

    // under cap, counted: D has 3 Genesis mints (none relayed); the full scan accounts for all 3 and lets the claim through
    setFault({});
    const u = await postClaim(makeHandlers(penv), { name: 'Wry Kumquat', to: D.address });
    ok(u.status === 200, `under cap after a full scan: ${JSON.stringify(u.body)}`);
    ok(seen.eth_getLogs >= 5 && pastReads(GENESIS) >= 1, `full window scanned (${seen.eth_getLogs} getLogs) and checked against genesisMinted at the floor`);

    // a 429 mid-scan, then OK: backs off and still counts right (B stays capped)
    setFault({ range: 1000, logs429: 2 });
    const t = await postClaim(makeHandlers(penv), { name: 'Fuzzy Ledger', to: B });
    ok(t.status === 429 && t.body.code === 'ADDRESS_DAILY_CAP', `transient 429s: still the cap: ${JSON.stringify(t.body)}`);

    // short / empty pages: E has 3 Genesis mints in the window; a page that hides them must refuse, not mint
    setFault({ emptyLogs: true });
    const e = await noSend('empty page', () => postClaim(makeHandlers(penv), { name: 'Soggy Trombone', to: E2.address }));
    ok(e.status === 503 && e.body.code === 'RPC_UNAVAILABLE' && lastLog() === '[claim-api] claim:cap:short', `empty getLogs page → 503 RPC_UNAVAILABLE: ${JSON.stringify(e.body)} ${lastLog()}`);
    setFault({ dropLog: () => true });
    const s1 = await noSend('short page', () => postClaim(makeHandlers(penv), { name: 'Soggy Trombone', to: E2.address }));
    ok(s1.status === 503 && s1.body.code === 'RPC_UNAVAILABLE' && fault.dropped >= 1, `short getLogs page (one Minted dropped) → 503: ${JSON.stringify(s1.body)}`);
    // A provider answering 0x for the historical counters. (a) head 0x + floor 0x + empty page would read as
    // 0 == 0 − 0 and mint; (b) floor 0x + empty page already refused (cap:short). Both: 503 RPC_UNAVAILABLE, cap:zero.
    const hNow = await pub.getBlockNumber();
    setFault({ emptyLogs: true, zero: sel => sel === GENESIS });
    const z1 = await noSend('(a) claim: head 0x, floor 0x, empty page', () => postClaim(makeHandlers(penv), { name: 'Soggy Trombone', to: E2.address }));
    ok(z1.status === 503 && z1.body.code === 'RPC_UNAVAILABLE' && lastLog() === '[claim-api] claim:cap:zero', `(a) claim → 503 cap:zero: ${JSON.stringify(z1.body)} ${lastLog()}`);
    setFault({ emptyLogs: true, zero: (sel, blk) => sel === GENESIS && blk < hNow - 100n });
    const z2 = await noSend('(b) claim: head ok, floor 0x, empty page', () => postClaim(makeHandlers(penv), { name: 'Soggy Trombone', to: E2.address }));
    ok(z2.status === 503 && z2.body.code === 'RPC_UNAVAILABLE', `(b) claim → 503: ${JSON.stringify(z2.body)} ${lastLog()}`);
    // before the controller's deploy block the floor counter is 0 with no read (else every early window would refuse)
    setFault({});
    const dep = await postClaim(makeHandlers(penv, { controllerDeployBlock: hNow - 1000n }), { name: 'Tepid Waffle', to: D.address });
    ok(dep.status === 200 && pastReads(GENESIS) === 1, `window starting before the deploy block: no floor read (${pastReads(GENESIS)} past reads), claim lands: ${JSON.stringify(dep.body)}`);
    // an RPC error mid-scan
    setFault({ logsError: true });
    const re = await noSend('getLogs error', () => postClaim(makeHandlers(penv), { name: 'Soggy Trombone', to: E2.address }));
    ok(re.status === 503 && re.body.code === 'RPC_UNAVAILABLE' && lastLog() === '[claim-api] claim:rpc', `getLogs error → 503 RPC_UNAVAILABLE: ${JSON.stringify(re.body)}`);
    // a 429 on every getLogs, default bounds: backs off, gives up inside SCAN_BUDGET_MS, 503, nothing minted
    setFault({ logs429: Infinity });
    const t0 = Date.now();
    const rl = await noSend('429 forever', () => postClaim(makeHandlers(penv), { name: 'Soggy Trombone', to: E2.address }));
    const took = Date.now() - t0;
    console.log(`   (429 on every getLogs: refused in ${took} ms after ${seen.eth_getLogs} getLogs; budget ${SCAN_BUDGET_MS} ms)`);
    ok(rl.status === 503 && rl.body.code === 'RPC_UNAVAILABLE' && lastLog() === '[claim-api] claim:cap:rate', `429 forever → 503 RPC_UNAVAILABLE (claim:cap:rate): ${JSON.stringify(rl.body)} ${lastLog()}`);
    ok(took >= SCAN_BACKOFF_MS && took <= SCAN_BUDGET_MS + 1500, `backed off, then gave up within the bound: ${took} ms`);
    ok(seen.eth_getLogs > 6 && seen.eth_getLogs <= SCAN_MAX_CALLS, `retried, within the call cap: ${seen.eth_getLogs}`);
    ok((await getName(h, 'Soggy Trombone')).body.claimable === true, 'none of those refusals minted');
    // relayer under 0.0002 ETH: its own code
    const bal = await pub.getBalance({ address: relayer.address });
    await test.setBalance({ address: relayer.address, value: 1000n });
    setFault({});
    const low = await postClaim(makeHandlers(penv), { name: 'Soggy Trombone', to: to(61) });
    ok(low.status === 503 && low.body.code === 'RELAYER_LOW' && low.body.error === 'claims are unavailable right now', `relayer low → 503 RELAYER_LOW, no value in the body: ${JSON.stringify(low.body)}`);
    await test.setBalance({ address: relayer.address, value: bal });
  }

  section('cap scans: links (atLinkCaps)');
  {
    // T8: exactly 3 relayed links in the window (nonce 3, at the per-token cap)
    const O4 = acct(203);
    const r8 = await postClaim(h, { name: 'Lumpy Biscuit', to: O4.address });
    ok(r8.status === 200, `claim T8: ${JSON.stringify(r8.body)}`);
    const T8 = r8.body.tokenId;
    for (let i = 0; i < 3; i++) ok((await postLink(h, await linkReq(T8, O4, agent()))).status === 200, `T8 link ${i + 1}`);
    ok(await skNonce(T8) === 3n, 'T8 nonce 3');
    const key8 = await keyOf(T8);
    const refusedLink = async (what, f, opts, code, logWord) => {
      setFault(f);
      const t0 = Date.now();
      const r = await noSend(what, async () => postLink(makeHandlers(penv, opts), await linkReq(T8, O4, agent())));
      const took = Date.now() - t0;
      ok(r.status === (code === 'TOKEN_LINK_CAP' ? 429 : 503) && r.body.code === code, `${what}: ${r.status} ${JSON.stringify(r.body)}`);
      if (logWord) ok(lastLog() === `[claim-api] ${logWord}`, `${what}: logged ${logWord} (got ${lastLog()})`);
      ok(await keyOf(T8) === key8, `${what}: key unchanged`);
      return { r, took };
    };
    // at cap, through a range-limited RPC
    await refusedLink('at cap (1000-block RPC)', { range: 1000 }, {}, 'TOKEN_LINK_CAP');
    // A short or empty getLogs page never lets a 2nd key link. Counting only what it shows (2, or 0) would say "under cap".
    await refusedLink('short page (one T8 StatusKeySet dropped)', { dropLog: l => BigInt(l.topics[1]) === BigInt(T8) }, {}, 'RPC_UNAVAILABLE', 'link:cap:short');
    ok(fault.dropped >= 1, 'the proxy did drop a T8 log');
    await refusedLink('empty getLogs page', { emptyLogs: true }, {}, 'RPC_UNAVAILABLE', 'link:cap:short');
    await refusedLink('getLogs RPC error', { logsError: true }, {}, 'RPC_UNAVAILABLE', 'link:rpc');
    await refusedLink('getTransaction RPC error', { txError: true }, {}, 'RPC_UNAVAILABLE', 'link:rpc');
    // The same on the per-token path: (a) both counters 0x + empty page would pass (direct 0 == 0 − 0); (b) floor 0x
    await refusedLink('(a) link: head 0x, floor 0x, empty page', { emptyLogs: true, zero: sel => sel === SK_NONCES }, {}, 'RPC_UNAVAILABLE', 'link:cap:zero');
    const hL = await pub.getBlockNumber();
    await refusedLink('(b) link: head ok, floor 0x, empty page', { emptyLogs: true, zero: (sel, blk) => sel === SK_NONCES && blk < hL - 100n }, {}, 'RPC_UNAVAILABLE', 'link:cap:zero');
    // the relayer's nonce can't go down; a provider that says it did refuses
    await refusedLink('relayer nonce lower at head than at the floor', { nonceDown: true }, {}, 'RPC_UNAVAILABLE', 'link:cap:short');
    const q = await refusedLink('429 on every getLogs', { logs429: Infinity }, { scanBudgetMs: 2000 }, 'RPC_UNAVAILABLE', 'link:cap:rate');
    ok(q.took <= 2000 + 1500, `429s: gave up within the 2 s budget: ${q.took} ms`);
    const sl = await refusedLink('a getLogs that hangs', { delayMs: 20_000 }, { scanBudgetMs: 1500 }, 'RPC_UNAVAILABLE', 'link:cap:time');
    ok(sl.took <= 1500 + 1500, `hung RPC cut off at the 1.5 s budget: ${sl.took} ms`);
    // on a 50-block RPC the scan still stops at T8's cap, after one batch: a cap needs no full window
    await refusedLink('at cap (50-block RPC)', { range: 50 }, {}, 'TOKEN_LINK_CAP');

    // under cap, counted, after transient 429s: a window that holds none of T8's changes; the completeness check agrees
    await test.mine({ blocks: 10, interval: 1 });
    setFault({ logs429: 2 });
    const u = await postLink(makeHandlers(penv, { linkWindowBlocks: 5 }), await linkReq(T8, O4, agent()));
    ok(u.status === 200 && pastReads(SK_NONCES) >= 1, `under cap after 429s, counted and checked: ${JSON.stringify(u.body)}`);

    // exact shortcut: a token with statusKeyNonces < 3 skips the per-token tally (no completeness reads); the global count still runs
    const r9 = await postClaim(h, { name: 'Dapper Radish', to: O4.address });
    setFault({});
    const s9 = await postLink(makeHandlers(penv), await linkReq(r9.body.tokenId, O4, agent()));
    ok(s9.status === 200 && pastReads(SK_NONCES) === 0 && !seen.eth_getLogs && seen.eth_getTransactionCount >= 2, `nonce 0: no per-token scan; global from the relayer nonce (${seen.eth_getTransactionCount ?? 0} nonce reads, ${seen.eth_getLogs ?? 0} getLogs): ${JSON.stringify(s9.body)}`);
    // global: relayer nonce delta ≥ cap → 429 LINK_DAILY_CAP with no log scan; an unlink obeys it too
    setFault({});
    const gc = await noSend('global cap', async () => postLink(makeHandlers(penv, { maxLinksPerDay: 1 }), await linkReq(r9.body.tokenId, O4, agent())));
    ok(gc.status === 429 && gc.body.code === 'LINK_DAILY_CAP' && !seen.eth_getLogs, `nonce delta ≥ cap → 429 LINK_DAILY_CAP, 0 getLogs: ${JSON.stringify(gc.body)}`);
    ok(MAX_LINKS_PER_DAY === 50, 'global cap is 50');

    // hard call cap: on a 50-block RPC with T8's logs hidden the per-token scan needs 864 getLogs for the window; with
    // time to spare, it stops at SCAN_MAX_CALLS and refuses
    setFault({ range: 50, emptyLogs: true });
    const cc = await noSend('call cap', async () => postLink(makeHandlers(penv, { scanBudgetMs: 120_000 }), await linkReq(T8, O4, agent())));
    ok(cc.status === 503 && cc.body.code === 'RPC_UNAVAILABLE' && lastLog() === '[claim-api] link:cap:calls', `call cap → 503 RPC_UNAVAILABLE (link:cap:calls): ${JSON.stringify(cc.body)} ${lastLog()}`);
    ok(seen.eth_getLogs <= SCAN_MAX_CALLS, `call cap held: ${seen.eth_getLogs} getLogs ≤ ${SCAN_MAX_CALLS}`);

    // both archive nonce reads 0 while the live nonce is not: delta 0 alone would pass the global cap.
    // So the head nonce must be within MAX_QUEUE of the live one. Link and unlink both refuse, nothing sent.
    ok(await pub.getTransactionCount({ address: linkRelayer.address }) > 8, 'the link relayer has a live nonce above MAX_QUEUE');
    for (const [what, mk] of [['link', () => linkReq(r9.body.tokenId, O4, agent())], ['unlink', () => unlinkReq(r9.body.tokenId, O4)]]) {
      setFault({ nonceZero: true });
      const key0 = await keyOf(r9.body.tokenId), n0 = await skNonce(r9.body.tokenId);
      const z = await noSend(`${what}`, async () => postLink(makeHandlers(penv), await mk()));
      ok(z.status === 503 && z.body.code === 'RPC_UNAVAILABLE' && lastLog() === '[claim-api] link:cap:short', `${what}: archive nonces 0, live > 0 → 503 link:cap:short: ${JSON.stringify(z.body)} ${lastLog()}`);
      ok(await keyOf(r9.body.tokenId) === key0 && await skNonce(r9.body.tokenId) === n0, `${what}: key and token nonce unchanged`);
    }

    // link relayer under 0.0002 ETH
    const bal = await pub.getBalance({ address: linkRelayer.address });
    await test.setBalance({ address: linkRelayer.address, value: 1000n });
    setFault({});
    const low = await postLink(makeHandlers(penv), await linkReq(r9.body.tokenId, O4, agent()));
    ok(low.status === 503 && low.body.code === 'RELAYER_LOW' && low.body.error === 'linking is unavailable right now', `link relayer low → 503 RELAYER_LOW: ${JSON.stringify(low.body)}`);
    await test.setBalance({ address: linkRelayer.address, value: bal });

    // lookup overflow (more StatusKeySet txs than we will look up): its own code, distinct from the daily cap
    setFault({});
    const ov = await noSend('lookup overflow', async () => postLink(makeHandlers(penv, { maxCapTxLookups: 2 }), await linkReq(T8, O4, agent())));
    ok(ov.status === 503 && ov.body.code === 'LINK_CAP_UNCOUNTABLE' && lastLog() === '[claim-api] link:cap:lookups', `lookup overflow → 503 LINK_CAP_UNCOUNTABLE: ${JSON.stringify(ov.body)}`);
  }

  section('link: hygiene');
  {
    const all = [...bodies, ...logs].join('\n');
    for (const c of linkCodes) ok(!all.includes(c) && !all.includes(c.slice(5)), 'a link code was echoed');
    const posts = [...linkPostBodies, ...logs].join('\n').toLowerCase();
    ok(agentSigs.every(s => !posts.includes(s)), 'an agent signature was echoed by POST or a log');
    ok(!/0x[0-9a-fA-F]{130}/.test(all), 'an owner signature leaked');
    ok(logs.filter(l => l.includes('[claim-api] link')).every(l => /^\[claim-api\] link(-status)?:(config: [^\n]+|[a-zA-Z:-]+)$/.test(l)), 'link logs are fixed codes');
  }

  // ---- hygiene: no key, no raw signature, no stack, no RPC URL, in any response or log line
  section('hygiene');
  const all = [...bodies, ...logs].join('\n');
  for (const s of secrets) ok(!all.includes(s) && !all.toLowerCase().includes(s.toLowerCase()), 'a test key leaked into a response or log');
  ok(!/0x[0-9a-fA-F]{130}/.test(all), 'a raw signature leaked');
  ok(!/\n\s+at .+:\d+:\d+/.test(all) && !/"stack"/.test(all), 'a stack trace leaked');
  ok(!all.includes(url) && !all.includes('127.0.0.1'), 'the RPC URL leaked');
  ok(first && first.body.tx, 'had a mint');
}

// ================================================================ live (two lookups; with mint, then a REAL claim, which mints if the name is free and the relayer is funded)
async function live({ mint, env = process.env, make = makeHandlers, print = console.log }) {
  const h = make(mint ? env : { BB_CHAIN_ID: env.BB_CHAIN_ID, BB_RPC_URL: env.BB_RPC_URL });
  const r1 = await getName(h, 'Trench Trawler');
  ok(r1.status === 200 && r1.body.owned && r1.body.tokenId === 12, `live owned: ${JSON.stringify(r1.body)}`);
  const NAME = env.BB_LIVE_NAME || 'testnet pebble';
  const r2 = await getName(h, NAME);
  print('live name:', JSON.stringify(r2.body));
  ok(r2.status === 200, 'live lookup');
  if (!mint) return;
  const to = privateKeyToAccount(`0x${[...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('')}`).address;
  const c = await postClaim(h, { name: NAME, to });
  print('live claim:', c.status, JSON.stringify(c.body), 'to', to);
  print('live log codes:', JSON.stringify(logs.filter(l => l.startsWith('[claim-api]'))));
  ok(!logs.some(l => /config/.test(l)), 'live config accepted (chain id, attester key derives to attester())');
  if (c.status === 200) {
    const after = await getName(h, { n: NAME, fresh: c.body.tx });
    print('live after:', after.cache, JSON.stringify(after.body));
    ok(after.body.owned && after.body.owner === to, 'live owner reported');
  }
  const all = [...bodies, ...logs].join('\n');
  for (const k of [env.BB_ATTESTER_KEY, env.BB_RELAYER_KEY, env.BB_LINK_RELAYER_KEY].filter(Boolean)) ok(!all.includes(k) && !all.includes(k.slice(2)), 'live: a key leaked');
}

console.error = realErr;
console.log(`${n - fails}/${n} passed${fails ? `, ${fails} FAILED` : ''}`);
procs.forEach(p => p.kill('SIGKILL'));
process.exit(fails ? 1 : 0);
