// Chain constants, ABI, config and the EIP-712 MintRequest. TESTNET ONLY: Base Sepolia, 84532.
//
// Config comes from an env object (process.env in production, a plain object in tests):
//   BB_CHAIN_ID      required, must be exactly "84532"; anything else is refused
//   BB_RPC_URL       optional, default https://sepolia.base.org
//   BB_ATTESTER_KEY  claim only: 0x + 64 hex; must derive to the controller's attester()
//   BB_RELAYER_KEY   claim only: 0x + 64 hex; pays gas for mintFor; must differ from the attester
//   BB_LINK_RELAYER_KEY  POST /api/link only: 0x + 64 hex; pays gas for setStatusKeyFor; must differ from the claim
//                        relayer and the attester (links never share a nonce stream or a key with claims)
// No key, signature or RPC URL is ever put in an error message or a log line: ConfigError messages are constants.
import { createPublicClient, createWalletClient, http, parseAbi, getAddress, isAddress, stringToHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';

export const CHAIN_ID = 84532;
export const CONTROLLER = getAddress('0xE784FB38Efc74d633C8f3Fa30cDdD9F45DB7276A');
// First block with CONTROLLER code on this chain (archive getCode: none at 48,264,639, code at 48,264,640; Blockscout
// puts the creation tx there). Before it every controller counter is 0 by definition. 00-preflight re-checks it.
export const CONTROLLER_DEPLOY_BLOCK = 48_264_640n;
export const TOKEN = getAddress('0xc696221A7Dba1F02c92A84b74668609BbDc8770e');
export const DEFAULT_RPC = 'https://sepolia.base.org';
export const KIND_GENESIS = 0;
export const ZERO32 = `0x${'0'.repeat(64)}`;
export const NAME_KEY = stringToHex('name', { size: 32 }); // bytes32("name")
export const STATUS_KEY = stringToHex('statusKey', { size: 32 }); // bytes32("statusKey")

export const controllerAbi = parseAbi([
  'function tokenOfName(string name) view returns (uint256 tokenId, bool taken)',
  'function seedOf(string name) pure returns (bytes32)',
  'function mintRequestDigest(uint8 kind, address to, bytes32 seed32, bytes32 agentHash, bytes32 statusKey, uint256 nonce, uint256 deadline) view returns (bytes32)',
  'function nonces(address) view returns (uint256)',
  'function genesisMinted(address) view returns (uint256)',
  'function relayedToday() view returns (uint256)',
  'function dailyRelayCap() view returns (uint256)',
  'function paused() view returns (bool)',
  'function attester() view returns (address)',
  'function token() view returns (address)',
  'function owner() view returns (address)',
  'function setAttester(address)',
  'function setPaused(bool)',
  'function setDailyRelayCap(uint256)',
  'function mint(uint8 kind, string name, bytes32 agentHash, bytes32 statusKey, uint256 deadline, bytes attesterSig) returns (uint256 tokenId)',
  'function mintFor(address to, uint8 kind, string name, bytes32 agentHash, bytes32 statusKey, uint256 deadline, bytes attesterSig) returns (uint256 tokenId)',
  'function setStatusKeyFor(uint256 tokenId, bytes32 statusKey, uint256 deadline, bytes ownerSig)',
  'function setStatusKeyDigest(uint256 tokenId, bytes32 statusKey, uint256 nonce, uint256 deadline) view returns (bytes32)',
  'function statusKeyNonces(uint256 tokenId) view returns (uint256)',
  'event StatusKeySet(uint256 indexed tokenId, bytes32 statusKey)',
  'event StatusKeyCleared(uint256 indexed tokenId, address indexed from, address indexed to)',
  'event Minted(uint256 indexed tokenId, bytes32 indexed seed32, address indexed to, uint8 kind, bytes32 agentHash, string name, bool relayed)',
  'error Paused()', 'error Expired()', 'error BadSignature()', 'error BadKind()', 'error BadName()', 'error ZeroAddress()',
  'error GenesisCapReached()', 'error NameTaken()', 'error DailyCapReached()', 'error OnlyToken()', 'error ParamWriteForbidden()', 'error Reentrancy()',
]);
export const tokenAbi = parseAbi([
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function tokenParamData(uint256 tokenId, bytes32 key) view returns (bytes)',
  'function tokenParam(uint256 tokenId, bytes32 key) view returns (bytes32 value, bool valueIsHash, bool isSet)',
  'function configureTokenParam(uint256 tokenId, bytes32 key, bytes32 value)',
  'function transferFrom(address from, address to, uint256 tokenId)',
  'error TokenDoesNotExist()',
]);

export const domain = { name: 'Block Buddies', version: '2', chainId: CHAIN_ID, verifyingContract: CONTROLLER };
export const mintRequestTypes = {
  MintRequest: [
    { name: 'kind', type: 'uint8' }, { name: 'to', type: 'address' }, { name: 'seed32', type: 'bytes32' },
    { name: 'agentHash', type: 'bytes32' }, { name: 'statusKey', type: 'bytes32' }, { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
};

// signer: the token's CURRENT owner. nonce = statusKeyNonces(tokenId).
export const setStatusKeyTypes = {
  SetStatusKey: [
    { name: 'tokenId', type: 'uint256' }, { name: 'statusKey', type: 'bytes32' }, { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
};

export class ConfigError extends Error {}

/** RPC + chain id. Enough for GET /api/name. */
export function readConfig(env = {}) {
  if (String(env.BB_CHAIN_ID ?? '').trim() !== String(CHAIN_ID)) throw new ConfigError('BB_CHAIN_ID must be 84532 (Base Sepolia); refusing to run');
  const rpcUrl = String(env.BB_RPC_URL || DEFAULT_RPC);
  if (!/^https?:\/\/\S+$/.test(rpcUrl)) throw new ConfigError('BB_RPC_URL is not an http(s) URL');
  return { chainId: CHAIN_ID, rpcUrl };
}

const KEY_RE = /^0x[0-9a-fA-F]{64}$/;
function account(env, name) {
  const k = String(env[name] ?? '').trim();
  if (!KEY_RE.test(k)) throw new ConfigError(`${name} is missing or not a 32-byte hex key`);
  try { return privateKeyToAccount(k); } catch { throw new ConfigError(`${name} is not a valid key`); }
}

/** Adds the two signing accounts. Keys stay inside the viem account objects. */
export function readClaimConfig(env = {}) {
  const cfg = readConfig(env);
  const attester = account(env, 'BB_ATTESTER_KEY');
  const relayer = account(env, 'BB_RELAYER_KEY');
  if (attester.address === relayer.address) throw new ConfigError('BB_RELAYER_KEY must not be the attester key');
  return { ...cfg, attester, relayer };
}

/** The address of an optional key, or null when it is unset or malformed. Used only to compare addresses. */
export function addressOf(env, name) {
  try { return account(env, name).address; } catch { return null; }
}

/**
 * The link relayer. Refused (ConfigError) when it is missing, malformed, or the same key as BB_RELAYER_KEY or
 * BB_ATTESTER_KEY (each compared when set). The caller also refuses it if it is the controller's attester().
 */
export function readLinkConfig(env = {}) {
  const cfg = readConfig(env);
  const linkRelayer = account(env, 'BB_LINK_RELAYER_KEY');
  if (linkRelayer.address === addressOf(env, 'BB_RELAYER_KEY')) throw new ConfigError('BB_LINK_RELAYER_KEY must not be the claim relayer key');
  if (linkRelayer.address === addressOf(env, 'BB_ATTESTER_KEY')) throw new ConfigError('BB_LINK_RELAYER_KEY must not be the attester key');
  return { ...cfg, linkRelayer };
}

// retryCount 0 for the cap scans: they count and back off on every call themselves, so no hidden retries.
export function publicClient(cfg, { retryCount = 1 } = {}) {
  return createPublicClient({ chain: baseSepolia, transport: http(cfg.rpcUrl, { timeout: 10_000, retryCount }) });
}
export function walletClient(cfg, acct) {
  return createWalletClient({ account: acct, chain: baseSepolia, transport: http(cfg.rpcUrl, { timeout: 10_000, retryCount: 0 }) });
}

/** The typed-data message the attester signs (kind 0, agentHash 0, statusKey 0). */
export function mintRequest({ to, seed32, nonce, deadline }) {
  return { kind: KIND_GENESIS, to, seed32, agentHash: ZERO32, statusKey: ZERO32, nonce, deadline };
}

/**
 * A recipient must be a well-formed address: all lowercase, or a correct EIP-55 checksum (a mixed-case
 * string with a wrong checksum is refused, since it is likely a typo). Returns the checksummed form or null.
 */
export function parseRecipient(to) {
  if (typeof to !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(to)) return null;
  const lower = to === to.toLowerCase() || to.slice(2) === to.slice(2).toUpperCase();
  if (!lower && !isAddress(to, { strict: true })) return null;
  return getAddress(to);
}
