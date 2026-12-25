// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "solady/auth/Ownable.sol";
import {EIP712} from "solady/utils/EIP712.sol";
import {ECDSA} from "solady/utils/ECDSA.sol";
import {ReentrancyGuard} from "solady/utils/ReentrancyGuard.sol";
import {IAbxConfigureHook, IAbxTransferHook} from
    "abx-contracts/src/extensions/configurable-params/IAbxParamHooks.sol";

/// @notice The slice of the ABX SeriesCode token the controller calls.
interface IBuddyTokenV2 {
    function mint(address to) external returns (uint256 tokenId);
    function configureTokenParam(uint256 tokenId, bytes32 key, bytes32 value) external;
    function configureTokenParamData(uint256 tokenId, bytes32 key, bytes calldata data) external;
    function tokenParam(uint256 tokenId, bytes32 key)
        external
        view
        returns (bytes32 value, bool valueIsHash, bool isSet);
    function tokenParamData(uint256 tokenId, bytes32 key) external view returns (bytes memory);
    function ownerOf(uint256 tokenId) external view returns (address);
}

/// @title BuddyControllerV2: the name is the seed
/// @notice A buddy is `genome(nameHash(name))`, `nameHash(name) = sha256("blockbuddies/name/v1:" + name)`
///         over the NORMALIZED name. This contract holds four roles on the ABX token:
///         1. **Minter** (`abx set-minter`). Two kinds, both attester-signed:
///            - Genesis: a random generated name the attester (or relayer) picked off-chain. Max 10 per wallet.
///            - Named: an agent's own default nickname; the signature proves the caller's binding to that agent.
///            One token per `seed32`, i.e. per normalized name.
///         2. **Sole writer of `name` (String) and `seed32` (Uint256Range)** (schema `Address(this)`).
///         3. **Co-writer of `statusKey`** (schema `TokenOwnerOrAddress(this)`).
///         4. **Configure hook** (`name` and `seed32` write-once, controller-only) and **transfer hook**
///            (clears `statusKey` when a token changes hands; never vetoes).
/// @dev The name must arrive normalized and mintable: 1..32 bytes of `a-z` words separated by single
///      spaces (names.js `isMintable` on an already-normalized string). For such a string
///      `normalize(name) == name`, so `seed32` is computed HERE with the sha256 precompile and nobody
///      has to be trusted for it. What the chain cannot check (the name is one the generator made, or
///      is this agent's nickname) is what the attester's signature covers.
///      v2 hardening (CONTROLLER.md): the attester is checked with plain ECDSA (no ERC-1271 path at
///      all), and the token owner's ERC-1271 check in `setStatusKeyFor` is gas-capped.
contract BuddyControllerV2 is Ownable, EIP712, ReentrancyGuard, IAbxConfigureHook, IAbxTransferHook {
    // ── constants ──────────────────────────────────────────────────────────────
    uint8 public constant KIND_GENESIS = 0;
    uint8 public constant KIND_NAMED = 1;
    uint256 public constant MAX_GENESIS_PER_WALLET = 10;
    uint256 public constant MAX_NAME_LENGTH = 32;
    /// @notice Gas forwarded to a token owner's `isValidSignature` (ERC-1271). Enough for a Safe or
    ///         a smart wallet; a hostile wallet can burn at most this much of the relayer's gas.
    uint256 public constant ERC1271_GAS = 100_000;
    bytes public constant NAME_PREFIX = "blockbuddies/name/v1:";

    bytes32 public constant NAME_KEY = "name";
    bytes32 public constant SEED32_KEY = "seed32";
    bytes32 public constant STATUS_KEY = "statusKey";

    bytes32 public constant MINT_REQUEST_TYPEHASH = keccak256(
        "MintRequest(uint8 kind,address to,bytes32 seed32,bytes32 agentHash,bytes32 statusKey,uint256 nonce,uint256 deadline)"
    );
    bytes32 public constant SET_STATUS_KEY_TYPEHASH =
        keccak256("SetStatusKey(uint256 tokenId,bytes32 statusKey,uint256 nonce,uint256 deadline)");

    // ── state ──────────────────────────────────────────────────────────────────
    IBuddyTokenV2 public immutable token;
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
    /// @dev seed32 => tokenId + 1 (0 = free).
    mapping(bytes32 seed32 => uint256) private _tokenOfSeedPlusOne;

    // ── events / errors ────────────────────────────────────────────────────────
    event Minted(
        uint256 indexed tokenId,
        bytes32 indexed seed32,
        address indexed to,
        uint8 kind,
        bytes32 agentHash,
        string name,
        bool relayed
    );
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
    error BadName();
    error ZeroAddress();
    error GenesisCapReached();
    error NameTaken();
    error DailyCapReached();
    error OnlyToken();
    error ParamWriteForbidden();

    constructor(IBuddyTokenV2 token_, address owner_, address attester_, uint256 dailyRelayCap_) {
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

    /// @notice Relayed mint: anyone may submit (normally our relayer, which pays gas). The attester's
    ///         EIP-712 `MintRequest` covers kind, to, seed32 (= the name), agentHash, statusKey,
    ///         `nonces[to]` and the deadline. Counts against the daily relayed-mint cap.
    /// @param agentHash Genesis: 0. Named: sha256(agentId) of the agent whose nickname `name` is.
    function mintFor(
        address to,
        uint8 kind,
        string calldata name,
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
        bytes32 seed32 = seedOf(name);
        _consumeAttestation(kind, to, seed32, agentHash, statusKey, deadline, attesterSig);
        tokenId = _mint(to, kind, name, seed32, agentHash, statusKey, true);
    }

    /// @notice Direct mint for a caller who pays their own gas: the same signed request with
    ///         `to = msg.sender`. Outside the daily relay cap; the Genesis wallet cap still applies.
    function mint(
        uint8 kind,
        string calldata name,
        bytes32 agentHash,
        bytes32 statusKey,
        uint256 deadline,
        bytes calldata attesterSig
    ) external nonReentrant returns (uint256 tokenId) {
        _requireLive();
        bytes32 seed32 = seedOf(name);
        _consumeAttestation(kind, msg.sender, seed32, agentHash, statusKey, deadline, attesterSig);
        tokenId = _mint(msg.sender, kind, name, seed32, agentHash, statusKey, false);
    }

    /// @notice Relayed status-key change, signed by the token's current owner (EOA, or ERC-1271
    ///         with at most `ERC1271_GAS`). Delegates (delegate.xyz) can instead call
    ///         `configureTokenParam` on the token directly.
    function setStatusKeyFor(uint256 tokenId, bytes32 statusKey, uint256 deadline, bytes calldata ownerSig)
        external
        nonReentrant
    {
        _requireLive();
        if (block.timestamp > deadline) revert Expired();
        address holder = token.ownerOf(tokenId);
        uint256 nonce = statusKeyNonces[tokenId]++;
        bytes32 digest = setStatusKeyDigest(tokenId, statusKey, nonce, deadline);
        if (!_holderSigned(holder, digest, ownerSig)) revert BadSignature();
        token.configureTokenParam(tokenId, STATUS_KEY, statusKey);
        emit StatusKeySet(tokenId, statusKey);
    }

    // ── reads ──────────────────────────────────────────────────────────────────

    /// @notice `nameHash(name)` for a normalized mintable name; reverts `BadName` otherwise.
    function seedOf(string calldata name) public pure returns (bytes32) {
        bytes calldata b = bytes(name);
        uint256 n = b.length;
        if (n == 0 || n > MAX_NAME_LENGTH) revert BadName();
        for (uint256 i; i < n; ++i) {
            bytes1 c = b[i];
            if (c == 0x20) {
                // single spaces between words only: not first, not last, not doubled
                if (i == 0 || i == n - 1 || b[i - 1] == 0x20) revert BadName();
            } else if (c < 0x61 || c > 0x7a) {
                revert BadName();
            }
        }
        return sha256(abi.encodePacked(NAME_PREFIX, b));
    }

    function tokenOfSeed(bytes32 seed32) public view returns (uint256 tokenId, bool taken) {
        uint256 p = _tokenOfSeedPlusOne[seed32];
        return p == 0 ? (0, false) : (p - 1, true);
    }

    /// @notice Who holds a name, by its normalized form. Reverts `BadName` for a non-mintable string.
    function tokenOfName(string calldata name) external view returns (uint256 tokenId, bool taken) {
        return tokenOfSeed(seedOf(name));
    }

    function mintRequestDigest(
        uint8 kind,
        address to,
        bytes32 seed32,
        bytes32 agentHash,
        bytes32 statusKey,
        uint256 nonce,
        uint256 deadline
    ) public view returns (bytes32) {
        return _hashTypedData(
            keccak256(abi.encode(MINT_REQUEST_TYPEHASH, kind, to, seed32, agentHash, statusKey, nonce, deadline))
        );
    }

    function setStatusKeyDigest(uint256 tokenId, bytes32 statusKey, uint256 nonce, uint256 deadline)
        public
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

    /// @notice Configure hook: `name` and `seed32` are write-once and controller-only, even if the
    ///         owner later re-points the schema. Everything else passes (the schema gates auth).
    function onParamConfigured(uint256 tokenId, bytes32 key, bytes32, address updatedBy, uint256, address)
        external
        view
    {
        if (msg.sender != address(token)) revert OnlyToken();
        if (key == NAME_KEY || key == SEED32_KEY) {
            if (updatedBy != address(this)) revert ParamWriteForbidden();
            (,, bool isSet) = token.tokenParam(tokenId, key);
            if (isSet) revert ParamWriteForbidden();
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

    /// @dev Checks + nonce bump (effects) before any external call. Plain ECDSA only: the attester
    ///      is an EOA, so no ERC-1271 / 7702 code path can run (and burn gas) here.
    function _consumeAttestation(
        uint8 kind,
        address to,
        bytes32 seed32,
        bytes32 agentHash,
        bytes32 statusKey,
        uint256 deadline,
        bytes calldata sig
    ) private {
        if (block.timestamp > deadline) revert Expired();
        uint256 nonce = nonces[to]++;
        bytes32 digest = mintRequestDigest(kind, to, seed32, agentHash, statusKey, nonce, deadline);
        address signer = ECDSA.tryRecoverCalldata(digest, sig);
        if (signer == address(0) || signer != attester) revert BadSignature();
    }

    /// @dev EOA signature first; then, only for an owner with code, ERC-1271 with a gas cap and a
    ///      32-byte return read (no return-data copy bomb).
    function _holderSigned(address holder, bytes32 digest, bytes calldata sig) private view returns (bool) {
        address signer = ECDSA.tryRecoverCalldata(digest, sig);
        if (signer != address(0) && signer == holder) return true;
        if (holder.code.length == 0) return false;
        bytes memory data = abi.encodeWithSelector(bytes4(0x1626ba7e), digest, sig);
        uint256 g = ERC1271_GAS;
        bool ok;
        bytes32 ret;
        assembly ("memory-safe") {
            ok := staticcall(g, holder, add(data, 0x20), mload(data), 0x00, 0x20)
            ret := mload(0x00)
            if lt(returndatasize(), 0x20) { ok := 0 }
        }
        return ok && ret == bytes32(bytes4(0x1626ba7e));
    }

    /// @dev Checks-effects-interactions: every counter and the name reservation are written before
    ///      `token.mint`; then name, seed32 and statusKey are written through the governed path.
    function _mint(
        address to,
        uint8 kind,
        string calldata name,
        bytes32 seed32,
        bytes32 agentHash,
        bytes32 statusKey,
        bool relayed
    ) private returns (uint256 tokenId) {
        if (to == address(0)) revert ZeroAddress();
        if (kind == KIND_GENESIS) {
            if (agentHash != bytes32(0)) revert BadKind();
            if (genesisMinted[to] >= MAX_GENESIS_PER_WALLET) revert GenesisCapReached();
            unchecked {
                ++genesisMinted[to];
            }
        } else if (kind == KIND_NAMED) {
            if (agentHash == bytes32(0)) revert BadKind();
        } else {
            revert BadKind();
        }
        if (_tokenOfSeedPlusOne[seed32] != 0) revert NameTaken();
        _tokenOfSeedPlusOne[seed32] = type(uint256).max; // reserve before the external call
        tokenId = token.mint(to);
        _tokenOfSeedPlusOne[seed32] = tokenId + 1;
        token.configureTokenParamData(tokenId, NAME_KEY, bytes(name));
        token.configureTokenParam(tokenId, SEED32_KEY, seed32);
        if (statusKey != bytes32(0)) {
            token.configureTokenParam(tokenId, STATUS_KEY, statusKey);
            emit StatusKeySet(tokenId, statusKey);
        }
        emit Minted(tokenId, seed32, to, kind, agentHash, name, relayed);
    }

    function _domainNameAndVersion() internal pure override returns (string memory, string memory) {
        return ("Block Buddies", "2");
    }

    /// @dev Name/version are constant; the domain still tracks chainId (fork safety).
    function _domainNameAndVersionMayChange() internal pure override returns (bool) {
        return false;
    }
}
