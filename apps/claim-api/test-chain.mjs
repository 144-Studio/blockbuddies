// A stand-in for Base Sepolia, for tests: a JSON-RPC server on this machine that holds just enough of the controller and
// the token for the real handlers in lib/service.mjs to run against. It keeps state in memory and checks no signatures:
// refusing a bad one is the service's job, which is what the tests are for. Like the real controller, it refuses everything
// while paused and never mints a name twice. Unlike it, `nonces` is always 0, so it doesn't notice a request used twice.
// The contracts have their own tests.
import { createServer } from 'node:http';
import { decodeFunctionData, encodeAbiParameters, encodeErrorResult, encodeEventTopics, encodeFunctionResult, keccak256, parseTransaction, recoverTransactionAddress, toHex } from 'viem';
import { CHAIN_ID, CONTROLLER, TOKEN, ZERO32, controllerAbi, tokenAbi } from './lib/chain.mjs';

const START = 50_000_000;   // after the controller's real deploy block
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

export async function startChain({ attester }) {
  const tokens = [], txs = [];   // a token: { id, name, owner, key }. A transaction: { hash, from, block, input, logs, failed?, minted?, keyFor? }
  const chain = { paused: false, tokens, txs };
  const head = () => START + txs.length;
  const at = tag => (/^0x/.test(tag ?? '') ? Number(tag) : head());
  const until = tag => txs.filter(t => t.block <= at(tag));
  const token = id => tokens.find(t => t.id === id), named = name => tokens.find(t => t.name === name);
  /** The error the controller would stop this call with, if any. */
  const refusal = (functionName, args) => (!['mintFor', 'setStatusKeyFor'].includes(functionName) ? null : chain.paused ? 'Paused' : functionName === 'mintFor' && named(args[2]) ? 'NameTaken' : null);
  function simulate(data) {
    const { functionName, args } = decodeFunctionData({ abi: controllerAbi, data }), errorName = refusal(functionName, args);
    if (errorName) throw Object.assign(new Error('execution reverted'), { code: 3, data: encodeErrorResult({ abi: controllerAbi, errorName }) });
  }

  function event(name, args, data) {
    const abi = controllerAbi.find(x => x.type === 'event' && x.name === name);
    return { address: CONTROLLER, topics: encodeEventTopics({ abi: controllerAbi, eventName: name, args }), data: encodeAbiParameters(abi.inputs.filter(i => !i.indexed), data) };
  }
  /** Mint without the service, as if someone else did, or as if a claim landed late. */
  chain.mint = (name, to, by = {}) => {
    if (named(name)) throw new Error(`${name} is taken`);
    const t = { id: BigInt(tokens.length), name, owner: to, key: ZERO32 };
    tokens.push(t);
    return mine({ ...by, minted: to, logs: [event('Minted', { tokenId: t.id, seed32: ZERO32, to }, [0, ZERO32, name, true])] });
  };
  function mine(t) {
    const block = head() + 1, hash = t.hash ?? keccak256(toHex(`tx ${block}`));
    txs.push({ from: CONTROLLER, input: '0x', ...t, hash, block });
    return hash;
  }

  const reads = {
    attester: () => attester, token: () => TOKEN, paused: () => chain.paused, dailyRelayCap: () => 100n, relayedToday: () => 0n, nonces: () => 0n,
    tokenOfName: ([name]) => { const t = named(name); return [t?.id ?? 0n, !!t]; },
    genesisMinted: ([to], tag) => BigInt(until(tag).filter(t => t.minted && same(t.minted, to)).length),
    statusKeyNonces: ([id], tag) => BigInt(until(tag).filter(t => t.keyFor === id).length),
    ownerOf: ([id]) => token(id)?.owner,
    tokenParam: ([id]) => [token(id).key, false, token(id).key !== ZERO32],
    mintFor: () => BigInt(tokens.length), setStatusKeyFor: () => undefined,
  };
  async function send(raw) {
    const { data, to } = parseTransaction(raw), from = await recoverTransactionAddress({ serializedTransaction: raw });
    if (!same(to, CONTROLLER)) throw new Error('not the controller');
    const { functionName, args } = decodeFunctionData({ abi: controllerAbi, data }), by = { hash: keccak256(raw), from, input: data };
    if (!['mintFor', 'setStatusKeyFor'].includes(functionName)) throw new Error('not a call the service makes');
    if (refusal(functionName, args)) return mine({ ...by, failed: true, logs: [] });   // sent, and paid for, but nothing happens
    if (functionName === 'mintFor') return chain.mint(args[2], args[0], by);
    token(args[0]).key = args[1];
    return mine({ ...by, keyFor: args[0], logs: [event('StatusKeySet', { tokenId: args[0] }, [args[1]])] });
  }

  const hex = n => toHex(BigInt(n)), hashOf = block => keccak256(toHex(`block ${block}`));
  const place = t => ({ blockNumber: hex(t.block), blockHash: hashOf(t.block), transactionHash: t.hash, transactionIndex: '0x0' });
  const logsOf = t => t.logs.map((l, i) => ({ ...l, ...place(t), logIndex: hex(i), removed: false }));
  const rpc = {
    eth_chainId: () => hex(CHAIN_ID),
    eth_blockNumber: () => hex(head()),
    eth_getBalance: () => hex(10n ** 18n),
    eth_gasPrice: () => hex(1e6), eth_maxPriorityFeePerGas: () => hex(1e6), eth_estimateGas: ([{ data }]) => { simulate(data); return hex(500_000); },
    eth_getTransactionCount: ([who, tag]) => hex(until(tag).filter(t => same(t.from, who)).length),
    eth_getBlockByNumber: ([tag]) => ({ number: hex(at(tag)), hash: hashOf(at(tag)), timestamp: hex(Math.floor(Date.now() / 1000)), baseFeePerGas: hex(1e6), gasLimit: hex(3e7), gasUsed: '0x0', transactions: [] }),
    eth_call: ([{ to, data }, tag]) => {
      const abi = same(to, TOKEN) ? tokenAbi : controllerAbi, { functionName, args } = decodeFunctionData({ abi, data });
      if (abi === controllerAbi) simulate(data);
      return encodeFunctionResult({ abi, functionName, result: reads[functionName](args ?? [], tag) });
    },
    eth_sendRawTransaction: ([raw]) => send(raw),
    eth_getTransactionByHash: ([hash]) => { const t = txs.find(x => x.hash === hash); return t ? { ...place(t), hash, from: t.from, to: CONTROLLER, input: t.input, nonce: '0x0', value: '0x0', gas: '0x0', type: '0x2', chainId: hex(CHAIN_ID) } : null; },
    eth_getTransactionReceipt: ([hash]) => { const t = txs.find(x => x.hash === hash); return t ? { ...place(t), from: t.from, to: CONTROLLER, status: t.failed ? '0x0' : '0x1', type: '0x2', gasUsed: '0x1', cumulativeGasUsed: '0x1', effectiveGasPrice: '0x1', contractAddress: null, logsBloom: '0x', logs: logsOf(t) } : null; },
    eth_getLogs: ([{ fromBlock, toBlock, topics }]) => txs.filter(t => t.block >= at(fromBlock) && t.block <= at(toBlock)).flatMap(logsOf)
      .filter(l => topics.every((want, i) => want == null || [want].flat().includes(l.topics[i]))),
  };
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const part of req) text += part;
    const { id, method, params } = JSON.parse(text);
    let answer;
    try {
      if (!rpc[method]) throw Object.assign(new Error('the method does not exist'), { code: -32601 });
      answer = { result: await rpc[method](params ?? []) };
    } catch (e) { answer = { error: { code: e.code ?? -32000, message: e.message, data: e.data } }; }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ jsonrpc: '2.0', id, ...answer }));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  chain.url = `http://127.0.0.1:${server.address().port}`;
  chain.close = () => { server.closeAllConnections(); server.close(); };
  return chain;
}
