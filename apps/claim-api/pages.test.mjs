// Claiming a name and linking an agent on the real pages, in Chrome, against the real service on a stand-in chain
// (test-chain.mjs). Every key is made up for the run, and nothing leaves this machine.
//   node apps/site/build.mjs --changed && npm ci --ignore-scripts --prefix apps/site/checks     (first)
//   node --test apps/claim-api/pages.test.mjs                                                  (set CHROME for another Chromium)
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { ed25519 } from '@noble/curves/ed25519';
import { serve } from '../site/checks/a11y.mjs';
import { makeLinkCode, parseLinkMessage } from './lib/link.mjs';
import { ZERO32 } from './lib/chain.mjs';
import { makeHandlers } from './lib/service.mjs';
import { startChain } from './test-chain.mjs';

const { chromium } = createRequire(new URL('../site/checks/package.json', import.meta.url))('playwright-core');
const hex = bytes => Buffer.from(bytes).toString('hex');
const LOST = 'lost';
const chains = [];
let browser, site;
before(async () => {
  site = await serve(fileURLToPath(new URL('../site/dist/', import.meta.url)));
  browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }), chromiumSandbox: true });
});
// The chains are closed here: when one check after a test fails, the rest of that test's clean-up is skipped.
after(async () => { await browser?.close(); site?.close(); for (const c of chains) c.close(); });

/** One visitor: their own chain, service and wallet. `tamper(call, answer)` may change or lose an answer on its way back. */
async function visit(t, { account = privateKeyToAccount(generatePrivateKey()), chainId = '0x14a34', tamper = (_, r) => r } = {}) {
  const attesterKey = generatePrivateKey(), chain = await startChain({ attester: privateKeyToAccount(attesterKey).address });
  const h = makeHandlers({ BB_CHAIN_ID: '84532', BB_RPC_URL: chain.url, BB_ATTESTER_KEY: attesterKey, BB_RELAYER_KEY: generatePrivateKey(), BB_LINK_RELAYER_KEY: generatePrivateKey() });
  chains.push(chain);
  const context = await browser.newContext({ reducedMotion: 'reduce' }), page = await context.newPage();
  const v = { chain, page, account, calls: [], requests: [], signed: 0, asked: [], errors: [], tamper };
  t.after(async () => {
    await context.close();
    assert.deepEqual(v.errors, [], 'no script error, nothing the site\'s policy blocks and no outside request');
  });
  context.on('request', r => v.requests.push(r));
  page.on('websocket', w => v.errors.push(`a socket: ${w.url()}`));
  page.on('pageerror', e => v.errors.push(e.message));
  page.on('console', m => { if (/content security policy/i.test(m.text())) v.errors.push(m.text()); });

  await context.route(url => url.origin !== site.origin, route => { v.errors.push(`outside request: ${route.request().url()}`); return route.abort(); });
  await context.route('**/api/**', async route => {
    const r = route.request(), url = new URL(r.url()), kind = url.pathname.slice(5), call = { kind, method: r.method(), body: r.postData() };
    v.calls.push(call);
    const instead = await v.tamper(call, null);   // null: ask the service
    if (instead === LOST) return route.abort();
    const res = instead ?? await h[kind](new Request(url, { method: call.method, headers: { 'content-type': r.headers()['content-type'] ?? '' }, body: call.body ?? undefined }));
    const answer = { status: res.status, body: await res.json() }, out = instead ? answer : await v.tamper(call, answer);
    return route.fulfill({ status: out.status, contentType: 'application/json', body: JSON.stringify(out.body) }).catch(() => {});   // the page may have gone
  });
  await context.exposeFunction('testWallet', async (method, params) => {
    v.asked.push(method);
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [v.account.address];
    if (method === 'eth_chainId') return chainId;
    if (method === 'wallet_switchEthereumChain') { chainId = params[0].chainId; return null; }
    if (method !== 'eth_signTypedData_v4') throw new Error(`the page asked the wallet for ${method}`);
    v.signed++;
    const { domain, types: { EIP712Domain, ...types }, primaryType, message } = JSON.parse(params[1]);
    for (const k of ['tokenId', 'nonce', 'deadline']) message[k] = BigInt(message[k]);
    return v.account.signTypedData({ domain, types, primaryType, message });
  });
  await context.addInitScript(() => { globalThis.ethereum = { request: ({ method, params }) => globalThis.testWallet(method, params) }; });

  v.open = async () => { await page.goto(`${site.origin}/buddy?name=Pebble+Lantern`); await page.locator('[data-bb-own]:not([data-state=loading])').waitFor(); };
  v.state = want => page.locator(`[data-bb-own][data-state=${want}]`).waitFor();
  /** Everything the page has sent so far, to anywhere: each request's address, headers and body. */
  v.sent = async () => JSON.stringify(await Promise.all(v.requests.map(async r => [decodeURIComponent(r.url()), await r.allHeaders(), r.postData()])));
  v.posts = kind => v.calls.filter(c => c.kind === kind && c.method === 'POST');
  v.claimTo = async address => {
    await page.locator('[data-bb-claim-open]').click();
    await page.locator('[data-bb-paste]').click();
    await page.locator('#bb-claim-addr').fill(address);
    await page.getByRole('button', { name: 'Use this address' }).click();
    await page.locator('.bb-claim [data-bb-go]').click();
  };
  v.linkSheet = async () => { await page.getByRole('link', { name: /Link your agent|Agent key/ }).and(page.locator('.bb-own__btn')).click(); await page.locator('.bb-link__copy:enabled').waitFor(); };
  v.owned = async () => { chain.mint('pebble lantern', account.address); await v.open(); await page.locator('[data-bb-manage]').click(); };
  return v;
}

/** An agent: it reads the message on the page, fills in its key, signs, and gives back a link code. */
function agent() {
  const priv = ed25519.utils.randomPrivateKey(), pub = ed25519.getPublicKey(priv);
  return { secret: hex(priv), key: `0x${hex(pub)}`, answer(shown) {
    const msg = shown.replace(/^key: .*$/m, `key: ${hex(pub)}`);
    assert.ok(parseLinkMessage(msg), 'the service can read the message the page shows');
    return makeLinkCode(pub, ed25519.sign(new TextEncoder().encode(msg), priv));
  } };
}
const shown = v => v.page.locator('.bb-link__msg').textContent();

test('claim a name, link an agent, then unlink it', async t => {
  const v = await visit(t), { page, chain } = v, a = agent();
  await v.open();
  await v.state('available');
  await v.claimTo(v.account.address);
  await v.state('owned');
  assert.deepEqual(v.posts('claim').map(c => JSON.parse(c.body)), [{ name: 'Pebble Lantern', to: v.account.address }]);
  assert.deepEqual(chain.tokens.map(x => [x.name, x.owner]), [['pebble lantern', v.account.address]]);
  assert.deepEqual(v.asked, [], 'pasting an address never touches the wallet');

  await page.locator('.bb-claim').first().waitFor({ state: 'hidden' });
  await v.linkSheet();
  await page.locator('#bb-link-code').fill(a.secret);
  await page.getByText('Never paste a private key here.').waitFor();
  assert.equal(await page.locator('#bb-link-code').inputValue(), '');
  const code = a.answer(await shown(v));
  await page.locator('#bb-link-code').fill(code);
  await page.locator('[data-bb-check]').click();
  await page.locator('.bb-link [data-bb-connect]').click();
  await page.locator('.bb-link [data-bb-go]').click();
  await page.locator('.bb-own__note').getByText('Your agent can prove it holds Pebble Lantern.').waitFor();
  await page.locator('.bb-seal__key:not([hidden])').waitFor();
  assert.equal(chain.tokens[0].key, a.key);
  assert.equal(v.posts('link').length, 1);

  await v.linkSheet();
  await page.locator('.bb-link__unlink').click();
  await page.locator('.bb-link [data-bb-connect]').click();
  await page.locator('.bb-link [data-bb-go]').click();
  await page.locator('.bb-seal__key').waitFor({ state: 'hidden' });
  assert.equal(chain.tokens[0].key, ZERO32);
  assert.deepEqual([v.posts('link').length, v.signed], [2, 2]);

  const sent = (await v.sent()).toLowerCase();
  for (const part of ['/api/name?', '/assets/link.js', '"user-agent"', code.toLowerCase()]) assert.ok(sent.includes(part), `the list of what was sent has ${part}`);
  assert.ok(!sent.includes(a.secret), 'a pasted private key is never sent: not in an address, a header or a body');
});

test('a claim whose answer is lost is never sent again, even after a reload', async t => {
  const v = await visit(t, { tamper: (c, r) => (c.kind === 'claim' ? LOST : r) }), { page } = v;
  await v.open();
  await v.claimTo(v.account.address);
  await page.getByText('We couldn’t confirm the claim.').waitFor();
  await v.open();
  await v.state('sent');
  assert.equal(await page.locator('[data-bb-claim-open]').count(), 0);
  assert.equal(v.posts('claim').length, 1);
  v.chain.mint('pebble lantern', v.account.address);   // it lands after all
  await v.open();
  await v.state('owned');
  await page.getByText('It\'s yours.').waitFor();
  assert.equal(v.posts('claim').length, 1);
});

test('a claim still on its way is watched, not sent again', async t => {
  const v = await visit(t, { tamper: (c, r) => (r && c.kind === 'claim' ? { status: 503, body: { error: 'x', code: 'PENDING', tx: r.body.tx, fresh: r.body.tx } } : r) });
  await v.open();
  await v.claimTo(v.account.address);
  await v.state('owned');
  assert.equal(v.posts('claim').length, 1);
});

test('busy is the one refusal that offers another try', async t => {
  let busy = true;
  const v = await visit(t, { tamper: (c, r) => (c.kind === 'claim' && busy && !r ? new Response('{"error":"x","code":"BUSY"}', { status: 503 }) : r) }), { page } = v;
  await v.open();
  await v.claimTo(v.account.address);
  busy = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await v.state('owned');
  assert.equal(v.posts('claim').length, 2);

  const p = await visit(t);
  p.chain.paused = true;
  await p.open();
  await p.claimTo(p.account.address);
  await p.page.getByText('Claims are paused for today.').waitFor();
  assert.equal(await p.page.locator('.bb-claim [data-bb-go]').isVisible(), false);
  assert.deepEqual([p.posts('claim').length, p.chain.tokens.length], [1, 0]);
});

test('no answer about a name is never shown as free', async t => {
  const v = await visit(t, { tamper: c => (c.kind === 'name' ? LOST : null) });
  await v.open();
  await v.state('error');
  assert.equal(await v.page.locator('[data-bb-claim-open]').count(), 0);
});

test('a wallet that isn\'t the owner\'s can\'t link, and is never asked to sign', async t => {
  const v = await visit(t), { page } = v, a = agent();
  await v.owned();
  await v.linkSheet();
  await page.locator('#bb-link-code').fill(a.answer(await shown(v)));
  await page.locator('[data-bb-check]').click();
  v.account = privateKeyToAccount(generatePrivateKey());
  await page.locator('.bb-link [data-bb-connect]').click();
  await page.getByText('This wallet isn’t the owner of this buddy.').waitFor();
  assert.equal(await page.locator('.bb-link [data-bb-go]').isVisible(), false);
  assert.deepEqual([v.signed, v.posts('link').length], [0, 0]);
});

test('a wallet on another network signs only after the owner switches it', async t => {
  const v = await visit(t, { chainId: '0x1' }), { page } = v, a = agent();
  await v.owned();
  await v.linkSheet();
  await page.locator('#bb-link-code').fill(a.answer(await shown(v)));
  await page.locator('[data-bb-check]').click();
  await page.locator('.bb-link [data-bb-connect]').click();
  await page.locator('.bb-link__switch').waitFor();
  assert.deepEqual([v.signed, v.asked.includes('wallet_switchEthereumChain')], [0, false]);
  await page.locator('.bb-link__switch').click();
  await page.locator('.bb-link [data-bb-go]').click();
  await page.locator('.bb-seal__key:not([hidden])').waitFor();
  assert.equal(v.chain.tokens[0].key, a.key);
});

test('a code signed for something else is refused on the page', async t => {
  const v = await visit(t), { page } = v, a = agent();
  await v.owned();
  await v.linkSheet();
  await page.locator('#bb-link-code').fill(a.answer((await shown(v)).replace(/^token: .*$/m, 'token: 999')));
  await page.locator('[data-bb-check]').click();
  await page.getByText('This code doesn’t match this buddy').waitFor();
  assert.deepEqual([v.signed, v.posts('link').length], [0, 0]);
});

test('the page shows an agent as linked only if the signature checks out there', async t => {
  let lie = null;
  const v = await visit(t, { tamper: (c, r) => (r && lie && c.kind === 'link' && c.method === 'GET' ? { ...r, body: { ...r.body, ...lie } } : r) }), { page } = v, a = agent();
  await v.owned();
  await v.linkSheet();
  await page.locator('#bb-link-code').fill(a.answer(await shown(v)));
  await page.locator('[data-bb-check]').click();
  await page.locator('.bb-link [data-bb-connect]').click();
  await page.locator('.bb-link [data-bb-go]').click();
  await page.locator('.bb-seal__key:not([hidden])').waitFor();
  for (lie of [{ sig: `0x${'11'.repeat(64)}` }, { statusKey: agent().key }, { nonce: 7 }, { owner: privateKeyToAccount(generatePrivateKey()).address }]) {
    await v.open();
    await page.getByText('Not linked. A key is set on this buddy').waitFor();
    assert.equal(await page.locator('.bb-seal__key').isVisible(), false, JSON.stringify(lie));
  }
});
