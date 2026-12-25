// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "solady/auth/Ownable.sol";
import {EIP712} from "solady/utils/EIP712.sol";
import {SignatureCheckerLib} from "solady/utils/SignatureCheckerLib.sol";
import {ReentrancyGuard} from "solady/utils/ReentrancyGuard.sol";
import {IAbxConfigureHook, IAbxTransferHook} from
    "abx-contracts/src/extensions/configurable-params/IAbxParamHooks.sol";

/// @notice The slice of the ABX SeriesCode token the controller calls.
interface IBuddyToken {
    function mint(address to) external returns (uint256 tokenId);
    function configureTokenParam(uint256 tokenId, bytes32 key, bytes32 value) external;
    function tokenParam(uint256 tokenId, bytes32 key)
        external
        view
        returns (bytes32 value, bool valueIsHash, bool isSet);
    function ownerOf(uint256 tokenId) external view returns (address);
}

/// @title BuddyController: the Block Buddies minter, binder and param hook
/// @notice One contract, four roles on the ABX token:
///         1. **Minter** (`abx set-minter`): Genesis mints (random seed, max 10 per wallet) and
///            Agent mints (binds `agent` = sha256(agentId) once; one token per agent hash).
///         2. **Sole writer of `agent`** (schema `agent:Uint256Range:Address(this)`).
///         3. **Co-writer of `statusKey`** (schema `statusKey:Uint256Range:TokenOwnerOrAddress(this)`),
///            so a key can be set at mint and changed later by a relayed owner signature.
///         4. **Configure hook** (vetoes any `agent` write that is not this contract's first write)
///            and **transfer hook** (clears `statusKey` when a token changes hands).
/// @dev Relayed paths take an EIP-712 `MintRequest` signed by the DorkOS attester; the attester
///      only signs after checking the wallet's own signature and (for Agent) the binding proof
///      off-chain. Replay: per-`to` nonce + deadline + domain (chainId, this address).
///      Ownership is explicit in the constructor: under `abx deploy-contract --sponsor` the
///      deployer is a CREATE2 proxy.
contract BuddyController is Ownable, EIP712, ReentrancyGuard, IAbxConfigureHook, IAbxTransferHook {
    // ── constants ──────────────────────────────────────────────────────────────
    uint8 public constant KIND_GENESIS = 0;
    uint8 public constant KIND_AGENT = 1;
    uint256 public constant MAX_GENESIS_PER_WALLET = 10;

    bytes32 public constant AGENT_KEY = "agent";
    bytes32 public constant STATUS_KEY = "statusKey";

    bytes32 public constant MINT_REQUEST_TYPEHASH = keccak256(
        "MintRequest(uint8 kind,address to,bytes32 agentHash,bytes32 statusKey,uint256 nonce,uint256 deadline)"
    );
    bytes32 public constant SET_STATUS_KEY_TYPEHASH =
        keccak256("SetStatusKey(uint256 tokenId,bytes32 statusKey,uint256 nonce,uint256 deadline)");

    // ── state ──────────────────────────────────────────────────────────────────
    IBuddyToken public immutable token;
    address public attester;
    bool public paused;
    /// @notice Max relayed (`mintFor`) mints per UTC day; 0 = relayed minting off.
    uint256 public dailyRelayCap;
    mapping(uint256 day => uint256) public relayedMints;

    /// @notice Attester-signed request nonce, per recipient wallet.
    mapping(address to => uint256) public nonces;
    /// @notice Owner-signed SetStatusKey nonce, per token.
    mapping(uint256 tokenId => uint256) public statusKeyNonces;
    mapping(address to => uint256) public genesisMinted;
    /// @dev agentHash => tokenId + 1 (0 = unbound).
    mapping(bytes32 agentHash => uint256) private _tokenOfAgentPlusOne;

    // ── events / errors ────────────────────────────────────────────────────────
    event GenesisMinted(address indexed to, uint256 indexed tokenId, bool relayed);
    event AgentBound(bytes32 indexed agentHash, uint256 indexed tokenId, address indexed to, bool relayed);
    event BindingImported(bytes32 indexed agentHash, uint256 indexed tokenId);
    event StatusKeySet(uint256 indexed tokenId, bytes32 statusKey);
    event StatusKeyCleared(uint256 indexed tokenId, address indexed from, address indexed to);
    event StatusKeyClearFailed(uint256 indexed tokenId);
    event AttesterSet(address indexed attester);
    event DailyRelayCapSet(uint256 cap);
    event PausedSet(bool paused);

    error Paused();
    error Expired();
    error BadSignature();
    error BadKind();
    error ZeroAddress();
    error GenesisCapReached();
    error AgentAlreadyBound();
    error DailyCapReached();
    error OnlyToken();
    error AgentWriteForbidden();
    error AgentNotSet();

    constructor(IBuddyToken token_, address owner_, address attester_, uint256 dailyRelayCap_) {
        if (address(token_) == address(0) || owner_ == address(0) || attester_ == address(0)) {
            revert ZeroAddress();
        }
        token = token_;
        _initializeOwner(owner_);
        attester = attester_;
        dailyRelayCap = dailyRelayCap_;
        emit AttesterSet(attester_);
        emit DailyRelayCapSet(dailyRelayCap_);
    }

    // ── minting ────────────────────────────────────────────────────────────────

    /// @notice Relayed mint: anyone may submit (normally our relayer, which pays gas). The
    ///         attester's EIP-712 `MintRequest` signature covers every argument plus `nonces[to]`.
    ///         Counts against the daily relayed-mint cap.
    function mintFor(
        address to,
        uint8 kind,
        bytes32 agentHash,
        bytes32 statusKey,
        uint256 deadline,
        bytes calldata attesterSig
    ) external nonReentrant returns (uint256 tokenId) {
        _requireLive();
        uint256 day = block.timestamp / 1 days;
        if (relayedMints[day] >= dailyRelayCap) revert DailyCapReached();
        unchecked {
            ++relayedMints[day];
        }
        _consumeAttestation(to, kind, agentHash, statusKey, deadline, attesterSig);
        tokenId = _mint(to, kind, agentHash, statusKey, true);
    }

    /// @notice Direct Genesis mint for a caller who pays their own gas. Max 10 per wallet.
    function mint() external nonReentrant returns (uint256 tokenId) {
        _requireLive();
        tokenId = _mint(msg.sender, KIND_GENESIS, bytes32(0), bytes32(0), false);
    }

    /// @notice Direct Agent mint for a caller who pays their own gas. Still needs the attester's
    ///         `MintRequest` signature with `kind = 1` and `to = msg.sender`.
    function mintAgent(bytes32 agentHash, bytes32 statusKey, uint256 deadline, bytes calldata attesterSig)
        external
        nonReentrant
        returns (uint256 tokenId)
    {
        _requireLive();
        _consumeAttestation(msg.sender, KIND_AGENT, agentHash, statusKey, deadline, attesterSig);
        tokenId = _mint(msg.sender, KIND_AGENT, agentHash, statusKey, false);
    }

    /// @notice Relayed status-key change, signed by the token's current owner (EOA or ERC-1271).
    ///         Delegates (delegate.xyz) can instead call `configureTokenParam` on the token directly.
    function setStatusKeyFor(uint256 tokenId, bytes32 statusKey, uint256 deadline, bytes calldata ownerSig)
        external
        nonReentrant
    {
        _requireLive();
        if (block.timestamp > deadline) revert Expired();
        address holder = token.ownerOf(tokenId);
        uint256 nonce = statusKeyNonces[tokenId]++;
        bytes32 digest = _hashTypedData(
            keccak256(abi.encode(SET_STATUS_KEY_TYPEHASH, tokenId, statusKey, nonce, deadline))
        );
        if (!SignatureCheckerLib.isValidSignatureNowCalldata(holder, digest, ownerSig)) revert BadSignature();
        token.configureTokenParam(tokenId, STATUS_KEY, statusKey);
        emit StatusKeySet(tokenId, statusKey);
    }

    /// @notice Record a binding written before the controller existed (testnet #20-#24, written
    ///         under `Creator` auth). Permissionless: it only mirrors what the token already says.
    function importBinding(uint256 tokenId) external {
        (bytes32 agentHash,, bool isSet) = token.tokenParam(tokenId, AGENT_KEY);
        if (!isSet || agentHash == bytes32(0)) revert AgentNotSet();
        if (_tokenOfAgentPlusOne[agentHash] != 0) revert AgentAlreadyBound();
        _tokenOfAgentPlusOne[agentHash] = tokenId + 1;
        emit BindingImported(agentHash, tokenId);
    }

    // ── reads ──────────────────────────────────────────────────────────────────

    function tokenOfAgent(bytes32 agentHash) external view returns (uint256 tokenId, bool bound) {
        uint256 p = _tokenOfAgentPlusOne[agentHash];
        return p == 0 ? (0, false) : (p - 1, true);
    }

    function mintRequestDigest(
        uint8 kind,
        address to,
        bytes32 agentHash,
        bytes32 statusKey,
        uint256 nonce,
        uint256 deadline
    ) public view returns (bytes32) {
        return _hashTypedData(
            keccak256(abi.encode(MINT_REQUEST_TYPEHASH, kind, to, agentHash, statusKey, nonce, deadline))
        );
    }

    function setStatusKeyDigest(uint256 tokenId, bytes32 statusKey, uint256 nonce, uint256 deadline)
        external
        view
        returns (bytes32)
    {
        return _hashTypedData(
            keccak256(abi.encode(SET_STATUS_KEY_TYPEHASH, tokenId, statusKey, nonce, deadline))
        );
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparator();
    }

    function relayedToday() external view returns (uint256) {
        return relayedMints[block.timestamp / 1 days];
    }

    // ── ABX hooks ──────────────────────────────────────────────────────────────

    /// @notice Configure hook: `agent` is write-once and controller-only, even if the owner
    ///         later re-points the schema. Everything else passes (the schema gates auth).
    function onParamConfigured(uint256 tokenId, bytes32 key, bytes32, address updatedBy, uint256, address)
        external
        view
    {
        if (msg.sender != address(token)) revert OnlyToken();
        if (key == AGENT_KEY) {
            if (updatedBy != address(this)) revert AgentWriteForbidden();
            (,, bool isSet) = token.tokenParam(tokenId, AGENT_KEY);
            if (isSet) revert AgentWriteForbidden();
        }
    }

    /// @notice Transfer hook: a token that changes hands loses its status key, so a previous
    ///         owner's runtime can't keep driving the face. Never vetoes: failures only emit.
    function onTokenTransfer(uint256 tokenId, address from, address to, address, uint256) external {
        if (msg.sender != address(token)) revert OnlyToken();
        if (from == address(0) || to == address(0) || from == to) return;
        try token.tokenParam(tokenId, STATUS_KEY) returns (bytes32 value, bool, bool isSet) {
            if (!isSet || value == bytes32(0)) return;
        } catch {
            return;
        }
        try token.configureTokenParam(tokenId, STATUS_KEY, bytes32(0)) {
            emit StatusKeyCleared(tokenId, from, to);
        } catch {
            emit StatusKeyClearFailed(tokenId);
        }
    }

    // ── owner ──────────────────────────────────────────────────────────────────

    function setAttester(address attester_) external onlyOwner {
        if (attester_ == address(0)) revert ZeroAddress();
        attester = attester_;
        emit AttesterSet(attester_);
    }

    function setDailyRelayCap(uint256 cap) external onlyOwner {
        dailyRelayCap = cap;
        emit DailyRelayCapSet(cap);
    }

    function setPaused(bool paused_) external onlyOwner {
        paused = paused_;
        emit PausedSet(paused_);
    }

    // ── internals ──────────────────────────────────────────────────────────────

    function _requireLive() private view {
        if (paused) revert Paused();
    }

    /// @dev Checks + nonce bump (effects) before any external call.
    function _consumeAttestation(
        address to,
        uint8 kind,
        bytes32 agentHash,
        bytes32 statusKey,
        uint256 deadline,
        bytes calldata sig
    ) private {
        if (block.timestamp > deadline) revert Expired();
        uint256 nonce = nonces[to]++;
        bytes32 digest = mintRequestDigest(kind, to, agentHash, statusKey, nonce, deadline);
        if (!SignatureCheckerLib.isValidSignatureNowCalldata(attester, digest, sig)) revert BadSignature();
    }

    /// @dev Checks-effects-interactions: every counter and binding is written before `token.mint`.
    function _mint(address to, uint8 kind, bytes32 agentHash, bytes32 statusKey, bool relayed)
        private
        returns (uint256 tokenId)
    {
        if (to == address(0)) revert ZeroAddress();
        if (kind == KIND_GENESIS) {
            if (agentHash != bytes32(0)) revert BadKind();
            if (genesisMinted[to] >= MAX_GENESIS_PER_WALLET) revert GenesisCapReached();
            unchecked {
                ++genesisMinted[to];
            }
            tokenId = token.mint(to);
            emit GenesisMinted(to, tokenId, relayed);
        } else if (kind == KIND_AGENT) {
            if (agentHash == bytes32(0)) revert BadKind();
            if (_tokenOfAgentPlusOne[agentHash] != 0) revert AgentAlreadyBound();
            _tokenOfAgentPlusOne[agentHash] = type(uint256).max; // reserve before the external call
            tokenId = token.mint(to);
            _tokenOfAgentPlusOne[agentHash] = tokenId + 1;
            token.configureTokenParam(tokenId, AGENT_KEY, agentHash);
            emit AgentBound(agentHash, tokenId, to, relayed);
        } else {
            revert BadKind();
        }
        if (statusKey != bytes32(0)) {
            token.configureTokenParam(tokenId, STATUS_KEY, statusKey);
            emit StatusKeySet(tokenId, statusKey);
        }
    }

    function _domainNameAndVersion() internal pure override returns (string memory, string memory) {
        return ("Block Buddies", "1");
    }

    /// @dev Name/version are constant; the domain still tracks chainId (fork safety).
    function _domainNameAndVersionMayChange() internal pure override returns (bool) {
        return false;
    }
}
