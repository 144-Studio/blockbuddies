// The website's claim and link code against the service's: the same formats, the same names, and every answer understood.
// No browser and no network.   node --test apps/claim-api/client.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hashTypedData } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { ed25519 } from '@noble/curves/ed25519';
import * as page from '../site/public/assets/link-msg.js';
import { claim, claimableName, nameStatus } from '../site/public/assets/claim-api.js';
import { linkStatus, postLink } from '../site/public/assets/link-api.js';
import { checksum, parseAddress } from '../site/public/assets/address.js';
import { nicknameForId } from '../names/names.js';
import { CHAIN_ID, CONTROLLER, ZERO32, controllerAbi, domain, parseRecipient, publicClient, setStatusKeyTypes } from './lib/chain.mjs';
import * as server from './lib/link.mjs';
import { REASONS, rules } from './lib/rules.mjs';
import { makeHandlers } from './lib/service.mjs';
import { startChain } from './test-chain.mjs';

const wallet = () => privateKeyToAccount(generatePrivateKey());
const OWNER = wallet().address, TX = `0x${'ab'.repeat(32)}`;
const flipCase = a => `0x${a.slice(2).replace(/[a-f]/i, c => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()))}`;   // breaks the checksum
const hex = bytes => Buffer.from(bytes).toString('hex');

// Every request the pages make goes through fetch, so a test answers it here and keeps a list.
const realFetch = globalThis.fetch;
let asked = [];
function answer(reply) {
  asked = [];
  globalThis.fetch = async (url, init) => {
    if (/^http/.test(url)) return realFetch(url, init);   // the service talking to the stand-in chain
    asked.push({ url, method: init?.method ?? 'GET', body: init?.body });
    return reply(url, init);
  };
}
const say = (status, body) => () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
after(() => { globalThis.fetch = realFetch; });

test('the link message, the link code and the signature request are the same on both sides', async () => {
  assert.equal(page.CHAIN, CHAIN_ID);
  assert.equal(Number(page.CHAIN_HEX), CHAIN_ID);
  assert.equal(page.CONTROLLER, CONTROLLER);
  assert.deepEqual({ ...page.DOMAIN }, domain);
  for (let i = 0; i < 20; i++) {
    const priv = ed25519.utils.randomPrivateKey(), pub = ed25519.getPublicKey(priv), owner = wallet().address;
    const expires = page.isoSeconds(Date.now() + page.TTL * 1000), f = { token: i * 997, owner, key: hex(pub), nonce: i, expires };
    const msg = page.linkMessage(f);
    assert.equal(msg, server.linkMessage({ ...f, tokenId: f.token }));
    assert.ok(server.parseLinkMessage(msg));
    const sig = ed25519.sign(new TextEncoder().encode(msg), priv), code = page.linkCode(hex(pub), hex(sig));
    assert.equal(code, server.makeLinkCode(pub, sig));
    assert.deepEqual(page.parseLinkCode(code), { ok: true, pub: hex(pub), sig: hex(sig) });
    assert.equal(await page.verifyLink(msg, hex(pub), hex(sig)), true);
    assert.equal(await page.verifyLink(page.linkMessage({ ...f, nonce: i + 1 }), hex(pub), hex(sig)), false);
    assert.equal(server.strictVerify(sig, msg, pub), true);

    const { EIP712Domain, ...types } = page.TYPES, deadline = 1_900_000_000 + i;
    const signed = JSON.parse(page.typedData({ tokenId: f.token, key: f.key, nonce: i, deadline }));
    assert.deepEqual(types, setStatusKeyTypes);
    const message = { tokenId: BigInt(f.token), statusKey: `0x${f.key}`, nonce: BigInt(i), deadline: BigInt(deadline) };
    assert.equal(hashTypedData(signed), hashTypedData({ domain, types: setStatusKeyTypes, primaryType: 'SetStatusKey', message }));
  }
});

test('both sides refuse the same broken link codes, and the page knows a private key when it sees one', () => {
  const priv = ed25519.utils.randomPrivateKey(), good = Buffer.concat([ed25519.getPublicKey(priv), Buffer.alloc(64, 7)]), code = `bbl1.${good.toString('base64url')}`;
  assert.ok(page.parseLinkCode(code).ok && server.parseLinkCode(code));
  for (const bad of ['', 'bbl1.', code.slice(5), code.slice(0, -1), `${code}A`, code.replace('bbl1', 'bbl2'), code.toUpperCase(), `bbl1.${good.subarray(1).toString('base64url')}`]) {
    assert.equal(page.parseLinkCode(bad).ok, false, bad);
    assert.equal(server.parseLinkCode(bad), null, bad);
  }
  for (const secret of [hex(priv), `0x${hex(priv)}`, `my key is ${hex(priv)}`, hex(priv) + hex(priv), Array(12).fill('pebble').join(' '), '{"kty":"OKP","d":"x"}', '-----BEGIN PRIVATE KEY-----'])
    assert.deepEqual(page.parseLinkCode(secret), { ok: false, why: 'secret' }, secret.slice(0, 12));
});

test('both sides read an address the same way', () => {
  for (let i = 0; i < 50; i++) {
    const { address } = wallet();
    assert.equal(checksum(address.toLowerCase()), address);
    for (const s of [address, address.toLowerCase(), `0x${address.slice(2).toUpperCase()}`, flipCase(address)]) assert.equal(parseAddress(s).address ?? null, parseRecipient(s), s);
  }
  for (const s of ['', '0x', '0x123', OWNER.slice(2), `${OWNER}C`, 'someone.eth']) assert.ok(!parseAddress(s).ok && parseRecipient(s) === null, s);
  assert.equal(parseAddress(`0x${'0'.repeat(40)}`).why, 'zero');
});

test('a name the page would offer is one the service takes, spelled the same', () => {
  const typed = ['Pebble Lantern', '  pebble   lantern ', 'Pebble-Lantern', 'PEBBLE LANTERN', 'zoe', 'a b c', 'a b c d', 'x'.repeat(32), 'x'.repeat(33), 'r2 d2', 'Café Bot', "O'Brass", 'brass otto!',
    '', '!!!', 'Claude Bot', 'Clau De', 'Admin', 'free airdrop', 'http bot', 'www pebble', 'Robot 🤖', ...Array.from({ length: 500 }, (_, i) => nicknameForId(`sample-${i}`))];
  let offered = 0;
  for (const raw of typed) {
    const mine = claimableName(raw), theirs = rules(raw);
    if (!mine) continue;
    offered++;
    assert.ok(theirs.reason === null || theirs.reason === REASONS.reserved, `${raw}: the page offers it, the service says "${theirs.reason}"`);
    assert.equal(rules(mine.name).name, theirs.name, raw);
  }
  assert.ok(offered > 400, `only ${offered} names were offered, so this proves little`);
  for (const raw of ['Claude Bot', 'Clau De', 'Admin', 'free airdrop', 'http bot', 'r2 d2', 'x'.repeat(33)]) assert.equal(claimableName(raw), null, raw);
});

test('the pages understand every error the service can send', async () => {
  const source = readFileSync(new URL('./lib/service.mjs', import.meta.url), 'utf8'), split = source.indexOf('linkJson: ()');
  const codes = text => [...new Set([...text.matchAll(/new ClaimError\(\d+, '([A-Z_]+)'/g)].map(m => m[1]))];
  const claims = codes(source.slice(0, split)), links = [...codes(source.slice(split)), 'BUSY'];
  assert.ok(split > 0 && claims.length >= 12 && links.length >= 12 && links.includes('PENDING'));
  for (const code of new Set([...claims, 'PENDING'])) {
    answer(say(503, { error: 'x', code, fresh: TX }));
    assert.notEqual((await claim('Pebble Lantern', OWNER)).code, 'Unsure', `claim: ${code}`);
  }
  for (const code of new Set(links)) {
    answer(say(503, { error: 'x', code, fresh: TX }));
    assert.notEqual((await postLink({})).code, 'Unsure', `link: ${code}`);
  }
});

test('an answer that makes no sense is never good news, and nothing is sent twice', async () => {
  const lost = () => { throw new TypeError('network'); };
  const nonsense = [lost, say(200, ''), say(200, '<html>'), say(200, {}), say(200, []), say(200, 'null'), say(500, {}), say(502, '<html>')];
  for (const reply of [...nonsense, say(200, { claimable: true }), say(500, { owned: false, claimable: true }), say(200, { owned: true, tokenId: 1 }), say(200, { owned: true, tokenId: '1', owner: OWNER }), say(200, { owned: true, tokenId: 1, owner: flipCase(OWNER) })]) {
    answer(reply);
    assert.deepEqual(await nameStatus('Pebble Lantern'), { state: 'error' });
  }
  for (const reply of [...nonsense, say(200, { tx: TX }), say(200, { tx: '0x12', tokenId: 1 }), say(503, { code: 'NEW_CODE' }), say(503, { code: 'PENDING' })]) {
    answer(reply);
    assert.deepEqual(await claim('Pebble Lantern', OWNER), { ok: false, code: 'Unsure' });
    assert.equal(asked.length, 1);
  }
  for (const reply of [...nonsense, say(200, { tx: '0x12' }), say(503, { code: 'NEW_CODE' }), say(503, { code: 'PENDING' })]) {
    answer(reply);
    assert.deepEqual(await postLink({}), { ok: false, code: 'Unsure' });
    assert.equal(asked.length, 1);
  }
  const ok = { tokenId: 1, statusKey: `0x${'0'.repeat(64)}`, owner: null, linked: false, nextNonce: 0 };
  answer(say(200, ok));
  assert.equal((await linkStatus(1)).state, 'ok');
  for (const change of [{ statusKey: '0x12' }, { statusKey: null }, { linked: 'yes' }, { nextNonce: -1 }, { nextNonce: null }, { owner: 'x' }]) {
    answer(say(200, { ...ok, ...change }));
    assert.deepEqual(await linkStatus(1), { state: 'error' }, JSON.stringify(change));
  }
  answer(say(200, {}));
  assert.deepEqual(await claim('Pebble Lantern', 'not an address'), { ok: false, code: 'BadAddress' });
  assert.equal(asked.length, 0);
});

test('two claims for one name at the same moment give one buddy', async (t) => {
  const attesterKey = generatePrivateKey(), chain = await startChain({ attester: privateKeyToAccount(attesterKey).address });
  t.after(() => chain.close());
  // Two copies of the service, as the host runs them: neither sees what the other is doing.
  const copy = () => makeHandlers({ BB_CHAIN_ID: '84532', BB_RPC_URL: chain.url, BB_ATTESTER_KEY: attesterKey, BB_RELAYER_KEY: generatePrivateKey() });
  const ask = (h, to) => h.claim(new Request('https://x.test/api/claim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Pebble Lantern', to }) }));
  const answers = await Promise.all([ask(copy(), wallet().address), ask(copy(), wallet().address)]);
  assert.deepEqual(answers.map(r => r.status === 200).sort(), [false, true]);
  const lost = await answers.find(r => r.status !== 200).json();
  assert.ok(['NAME_TAKEN', 'FAILED'].includes(lost.code), lost.code);
  assert.equal(chain.tokens.length, 1);

  // Refused by the chain itself, not only by the service's own look beforehand.
  const again = { functionName: 'mintFor', args: [OWNER, 0, 'pebble lantern', ZERO32, ZERO32, 0n, '0x'] };
  const call = () => publicClient({ rpcUrl: chain.url }).simulateContract({ address: CONTROLLER, abi: controllerAbi, ...again });
  await assert.rejects(call, /NameTaken/);
  chain.paused = true;
  await assert.rejects(call, /Paused/);
});

test('the page reads the real service', async (t) => {
  const attesterKey = generatePrivateKey(), chain = await startChain({ attester: privateKeyToAccount(attesterKey).address });
  t.after(() => chain.close());
  const h = makeHandlers({ BB_CHAIN_ID: '84532', BB_RPC_URL: chain.url, BB_ATTESTER_KEY: attesterKey, BB_RELAYER_KEY: generatePrivateKey(), BB_LINK_RELAYER_KEY: generatePrivateKey() });
  const service = (url, init) => { const r = new Request(`https://x.test${url}`, { method: init.method, headers: init.headers, body: init.body }); return url.startsWith('/api/name') ? h.name(r) : url.startsWith('/api/claim') ? h.claim(r) : h.link(r); };
  answer(service);
  const me = wallet().address;
  assert.deepEqual(await nameStatus('Pebble Lantern'), { state: 'available' });
  assert.deepEqual(await nameStatus('Claude Bot'), { state: 'refused' });
  assert.deepEqual(await nameStatus('r2 d2'), { state: 'refused' });
  assert.deepEqual(await nameStatus(nicknameForId('sample-1')), { state: 'reserved' });
  const won = await claim('Pebble Lantern', me.toLowerCase());
  assert.equal(won.ok, true);
  assert.deepEqual(await nameStatus('pebble lantern', { fresh: won.tx }), { state: 'owned', tokenId: won.tokenId, owner: me, refused: false });
  assert.deepEqual(await claim('Pebble Lantern', wallet().address), { ok: false, code: 'NameTaken' });
  chain.paused = true;
  assert.deepEqual(await claim('Lantern Maker', me), { ok: false, code: 'ClaimsPaused' });
  const st = await linkStatus(won.tokenId);
  assert.deepEqual({ state: st.state, key: st.key, linked: st.linked, nextNonce: st.nextNonce }, { state: 'ok', key: null, linked: false, nextNonce: '0' });
});
