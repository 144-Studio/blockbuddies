// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console2} from "forge-std/Test.sol";
import {BuddyControllerV2, IBuddyTokenV2} from "../src/BuddyControllerV2.sol";

/// @notice The live SeriesCode surface the fork tests drive as its owner.
interface ISeriesCodeAdminV2 is IBuddyTokenV2 {
    function owner() external view returns (address);
    function setParamSchema(
        bytes32 key,
        uint8 paramType,
        uint8 auth,
        address authAddress,
        uint48 lockAfter,
        bytes32 min,
        bytes32 max,
        string[] calldata selectOptions
    ) external;
    function setParamHooks(address configureHook, address augmentHook, address transferHook) external;
    function setMinter(address minter) external;
    function setPaused(bool paused) external;
    function setTokenParam(uint256 tokenId, bytes32 key, bytes32 value) external;
    function setTokenParamData(uint256 tokenId, bytes32 key, bytes calldata data) external;
    function transferFrom(address from, address to, uint256 tokenId) external;
    function totalSupply() external view returns (uint256);
}

/// @notice Minimal ERC-1271 smart wallet: valid iff its EOA signer signed the digest.
contract Mock1271WalletV2 {
    address public immutable signer;

    constructor(address s) {
        signer = s;
    }

    function isValidSignature(bytes32 digest, bytes calldata sig) external view returns (bytes4) {
        bytes32 r = bytes32(sig[0:32]);
        bytes32 s = bytes32(sig[32:64]);
        uint8 v = uint8(sig[64]);
        return ecrecover(digest, v, r, s) == signer ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
    }
}

/// @dev Forks Base Sepolia and wires a FRESH v2 controller into a real ABX SeriesCode clone by
///      pranking its owner, the same calls as the `abx` wiring commands. Token: `BB_TOKEN`
///      (default: the v1 testnet token 0x05ba…0CE0, a real clone; after deploy, the v2 token).
contract BuddyControllerV2ForkTest is Test {
    ISeriesCodeAdminV2 token;
    uint8 constant UINT256_RANGE = 2;
    uint8 constant STRING = 7;
    uint8 constant AUTH_CREATOR = 0;
    uint8 constant AUTH_TOKEN_OWNER = 1;
    uint8 constant AUTH_ADDRESS = 2;
    uint8 constant AUTH_TOKEN_OWNER_OR_ADDRESS = 5;

    BuddyControllerV2 ctrl;
    address owner;
    uint256 attesterPk = 0xA77E57;
    address attester;
    uint256 alicePk = 0xA11CE;
    address alice;
    address bob = makeAddr("bob");
    address relayer = makeAddr("relayer");

    bytes32 immutable CODY = sha256("01M50863DN00K3ZHNYBGCJR1P1"); // nickname: Trench Trawler
    bytes32 immutable DESIGNER = sha256("01M50ZCM5KZF236JGK50H6HFJM"); // nickname: Core Sloth
    bytes32 constant SK = bytes32(uint256(0x5eed));

    function setUp() public {
        vm.createSelectFork(vm.envOr("BASE_SEPOLIA_RPC", string("https://sepolia.base.org")));
        token = ISeriesCodeAdminV2(vm.envOr("BB_TOKEN", address(0x05ba65E34F905bE3aE462bB379e3236Db1de0CE0)));
        owner = token.owner();
        attester = vm.addr(attesterPk);
        alice = vm.addr(alicePk);
        ctrl = new BuddyControllerV2(IBuddyTokenV2(address(token)), owner, attester, 100);

        string[] memory none = new string[](0);
        vm.startPrank(owner);
        token.setParamSchema("name", STRING, AUTH_ADDRESS, address(ctrl), 0, 0, 0, none);
        token.setParamSchema("seed32", UINT256_RANGE, AUTH_ADDRESS, address(ctrl), 0, 0, 0, none);
        token.setParamSchema("statusKey", UINT256_RANGE, AUTH_TOKEN_OWNER_OR_ADDRESS, address(ctrl), 0, 0, 0, none);
        token.setParamHooks(address(ctrl), address(0), address(ctrl));
        token.setMinter(address(ctrl));
        token.setPaused(false);
        vm.stopPrank();
    }

    // ── helpers ────────────────────────────────────────────────────────────────

    function _sign(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _attest(uint8 kind, address to, string memory name, bytes32 agent, bytes32 sk, uint256 dl)
        internal
        view
        returns (bytes memory)
    {
        bytes32 seed = ctrl.seedOf(name);
        uint256 nonce = ctrl.nonces(to);
        bytes32 digest = ctrl.mintRequestDigest(kind, to, seed, agent, sk, nonce, dl);
        return _sign(attesterPk, digest);
    }

    function _relay(uint8 kind, address to, string memory name, bytes32 agent, bytes32 sk) internal returns (uint256) {
        uint256 dl = block.timestamp + 300;
        bytes memory sig = _attest(kind, to, name, agent, sk, dl);
        vm.prank(relayer);
        return ctrl.mintFor(to, kind, name, agent, sk, dl, sig);
    }

    function _param(uint256 id, bytes32 key) internal view returns (bytes32 v, bool isSet) {
        (v,, isSet) = token.tokenParam(id, key);
    }

    // ── relayed mints ──────────────────────────────────────────────────────────

    function test_relayedGenesis_storesNameAndSeed32() public {
        uint256 before = token.totalSupply();
        uint256 g = gasleft();
        uint256 id = _relay(0, alice, "brass otto", 0, 0);
        console2.log("gas: relayed Genesis mintFor", g - gasleft());
        assertEq(id, before);
        assertEq(token.ownerOf(id), alice);
        assertEq(token.tokenParamData(id, "name"), bytes("brass otto"));
        (bytes32 s, bool sSet) = _param(id, "seed32");
        assertTrue(sSet);
        assertEq(s, 0x4f7857573d121112474507868c95e98e2cbb66d73cc61e786482793f28ed9bb0, "= names.js nameHash");
        (uint256 t, bool taken) = ctrl.tokenOfName("brass otto");
        assertTrue(taken);
        assertEq(t, id);
        assertEq(ctrl.genesisMinted(alice), 1);
        assertEq(ctrl.nonces(alice), 1);
        assertEq(ctrl.relayedToday(), 1);
    }

    function test_relayedNamed_agentNicknameAndStatusKey() public {
        uint256 g = gasleft();
        uint256 id = _relay(1, alice, "trench trawler", CODY, SK);
        console2.log("gas: relayed Named mintFor (with statusKey)", g - gasleft());
        assertEq(token.tokenParamData(id, "name"), bytes("trench trawler"));
        (bytes32 s,) = _param(id, "seed32");
        assertEq(s, 0xc142dbcccf64a86e52a8db0cf89b652705037cccee2b6087338ea15496d51720);
        (bytes32 k,) = _param(id, "statusKey");
        assertEq(k, SK);
        assertEq(ctrl.genesisMinted(alice), 0, "Named mints don't count toward the Genesis cap");
    }

    function test_directMint() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(1, bob, "core sloth", DESIGNER, 0, dl);
        vm.prank(bob);
        uint256 id = ctrl.mint(1, "core sloth", DESIGNER, 0, dl, sig);
        assertEq(token.ownerOf(id), bob);
        assertEq(ctrl.relayedToday(), 0, "direct mints are outside the relay cap");
    }

    function test_directMint_sigForOtherCallerFails() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(1, bob, "core sloth", DESIGNER, 0, dl);
        vm.prank(alice);
        vm.expectRevert(BuddyControllerV2.BadSignature.selector);
        ctrl.mint(1, "core sloth", DESIGNER, 0, dl, sig);
    }

    // ── one token per name ─────────────────────────────────────────────────────

    function test_duplicateNameReverts() public {
        _relay(0, alice, "brass otto", 0, 0);
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(0, bob, "brass otto", 0, 0, dl);
        vm.expectRevert(BuddyControllerV2.NameTaken.selector);
        ctrl.mintFor(bob, 0, "brass otto", 0, 0, dl, sig);
        // the same name through the other kind and the direct path is taken too
        sig = _attest(1, bob, "brass otto", DESIGNER, 0, dl);
        vm.prank(bob);
        vm.expectRevert(BuddyControllerV2.NameTaken.selector);
        ctrl.mint(1, "brass otto", DESIGNER, 0, dl, sig);
    }

    function test_nonNormalizedNameRejected() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = new bytes(65);
        vm.expectRevert(BuddyControllerV2.BadName.selector);
        ctrl.mintFor(alice, 0, "Brass Otto", 0, 0, dl, sig); // display form: normalize first
        vm.expectRevert(BuddyControllerV2.BadName.selector);
        ctrl.mintFor(alice, 0, "brass  otto", 0, 0, dl, sig);
        vm.expectRevert(BuddyControllerV2.BadName.selector);
        ctrl.mintFor(alice, 0, "r2 d2", 0, 0, dl, sig);
    }

    // ── EIP-712, attester, replay, deadline ────────────────────────────────────

    function test_domain() public view {
        (, string memory name, string memory version, uint256 chainId, address vc,,) = ctrl.eip712Domain();
        assertEq(name, "Block Buddies");
        assertEq(version, "2");
        assertEq(chainId, 84532);
        assertEq(vc, address(ctrl));
        assertEq(
            ctrl.MINT_REQUEST_TYPEHASH(),
            keccak256(
                "MintRequest(uint8 kind,address to,bytes32 seed32,bytes32 agentHash,bytes32 statusKey,uint256 nonce,uint256 deadline)"
            )
        );
    }

    function test_rejectsNonAttesterSig() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _sign(alicePk, ctrl.mintRequestDigest(0, alice, ctrl.seedOf("brass otto"), 0, 0, 0, dl));
        vm.expectRevert(BuddyControllerV2.BadSignature.selector);
        ctrl.mintFor(alice, 0, "brass otto", 0, 0, dl, sig);
    }

    function test_rejectsTamperedArgs() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(1, alice, "trench trawler", CODY, SK, dl);
        vm.expectRevert(BuddyControllerV2.BadSignature.selector);
        ctrl.mintFor(bob, 1, "trench trawler", CODY, SK, dl, sig); // other recipient
        vm.expectRevert(BuddyControllerV2.BadSignature.selector);
        ctrl.mintFor(alice, 1, "core sloth", CODY, SK, dl, sig); // other name
        vm.expectRevert(BuddyControllerV2.BadSignature.selector);
        ctrl.mintFor(alice, 1, "trench trawler", DESIGNER, SK, dl, sig); // other agent
        vm.expectRevert(BuddyControllerV2.BadSignature.selector);
        ctrl.mintFor(alice, 0, "trench trawler", 0, SK, dl, sig); // other kind
        vm.expectRevert(BuddyControllerV2.BadSignature.selector);
        ctrl.mintFor(alice, 1, "trench trawler", CODY, bytes32(uint256(1)), dl, sig); // other status key
        vm.expectRevert(BuddyControllerV2.BadSignature.selector);
        ctrl.mintFor(alice, 1, "trench trawler", CODY, SK, dl + 1, sig); // other deadline
        ctrl.mintFor(alice, 1, "trench trawler", CODY, SK, dl, sig); // the real one still works
    }

    function test_rejectsReplay() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(0, alice, "brass otto", 0, 0, dl);
        ctrl.mintFor(alice, 0, "brass otto", 0, 0, dl, sig);
        vm.expectRevert(BuddyControllerV2.BadSignature.selector);
        ctrl.mintFor(alice, 0, "brass otto", 0, 0, dl, sig);
    }

    function test_rejectsExpired() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(0, alice, "brass otto", 0, 0, dl);
        vm.warp(dl + 1);
        vm.expectRevert(BuddyControllerV2.Expired.selector);
        ctrl.mintFor(alice, 0, "brass otto", 0, 0, dl, sig);
    }

    function test_rejectsOtherChainDomain() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(0, alice, "brass otto", 0, 0, dl);
        vm.chainId(8453);
        vm.expectRevert(BuddyControllerV2.BadSignature.selector);
        ctrl.mintFor(alice, 0, "brass otto", 0, 0, dl, sig);
    }

    function test_attesterRotation() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(0, alice, "brass otto", 0, 0, dl);
        vm.prank(owner);
        ctrl.setAttester(bob);
        vm.expectRevert(BuddyControllerV2.BadSignature.selector);
        ctrl.mintFor(alice, 0, "brass otto", 0, 0, dl, sig);
    }

    function test_kindValidation() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(0, alice, "brass otto", CODY, 0, dl);
        vm.expectRevert(BuddyControllerV2.BadKind.selector); // Genesis with an agent
        ctrl.mintFor(alice, 0, "brass otto", CODY, 0, dl, sig);
        sig = _attest(1, alice, "brass otto", 0, 0, dl);
        vm.expectRevert(BuddyControllerV2.BadKind.selector); // Named without one
        ctrl.mintFor(alice, 1, "brass otto", 0, 0, dl, sig);
        sig = _attest(2, alice, "brass otto", 0, 0, dl);
        vm.expectRevert(BuddyControllerV2.BadKind.selector);
        ctrl.mintFor(alice, 2, "brass otto", 0, 0, dl, sig);
    }

    // ── caps ───────────────────────────────────────────────────────────────────

    function _genesisName(uint256 i) internal pure returns (string memory) {
        bytes memory b = bytes("buddy a");
        b[6] = bytes1(uint8(0x61 + i));
        return string(b);
    }

    function test_genesisCapPerWallet() public {
        for (uint256 i; i < 6; ++i) _relay(0, alice, _genesisName(i), 0, 0);
        uint256 dl = block.timestamp + 60;
        for (uint256 i = 6; i < 10; ++i) {
            bytes memory s = _attest(0, alice, _genesisName(i), 0, 0, dl);
            vm.prank(alice);
            ctrl.mint(0, _genesisName(i), 0, 0, dl, s);
        }
        assertEq(ctrl.genesisMinted(alice), 10);
        bytes memory sig = _attest(0, alice, _genesisName(10), 0, 0, dl);
        vm.expectRevert(BuddyControllerV2.GenesisCapReached.selector);
        ctrl.mintFor(alice, 0, _genesisName(10), 0, 0, dl, sig);
        // a Named mint is still open to a capped wallet
        _relay(1, alice, "trench trawler", CODY, 0);
    }

    function test_dailyRelayCap() public {
        vm.prank(owner);
        ctrl.setDailyRelayCap(2);
        _relay(0, alice, "brass otto", 0, 0);
        _relay(0, bob, "velvet rook", 0, 0);
        uint256 dl = block.timestamp + 2 days;
        bytes memory sig = _attest(0, alice, "grid blix", 0, 0, dl);
        vm.expectRevert(BuddyControllerV2.DailyCapReached.selector);
        ctrl.mintFor(alice, 0, "grid blix", 0, 0, dl, sig);
        vm.warp(block.timestamp + 1 days);
        ctrl.mintFor(alice, 0, "grid blix", 0, 0, dl, sig); // new day, same signature (nonce unused)
        vm.prank(owner);
        ctrl.setDailyRelayCap(0);
        sig = _attest(0, bob, "static mochi", 0, 0, dl);
        vm.expectRevert(BuddyControllerV2.DailyCapReached.selector);
        ctrl.mintFor(bob, 0, "static mochi", 0, 0, dl, sig);
    }

    function test_pause() public {
        vm.prank(owner);
        ctrl.setPaused(true);
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(0, alice, "brass otto", 0, 0, dl);
        vm.expectRevert(BuddyControllerV2.Paused.selector);
        ctrl.mintFor(alice, 0, "brass otto", 0, 0, dl, sig);
        vm.prank(alice);
        vm.expectRevert(BuddyControllerV2.Paused.selector);
        ctrl.mint(0, "brass otto", 0, 0, dl, sig);
        vm.expectRevert(BuddyControllerV2.Paused.selector);
        ctrl.setStatusKeyFor(0, SK, dl, sig);
        vm.prank(owner);
        ctrl.setPaused(false);
        ctrl.mintFor(alice, 0, "brass otto", 0, 0, dl, sig);
    }

    function test_onlyOwnerAdmin() public {
        vm.startPrank(alice);
        vm.expectRevert();
        ctrl.setPaused(true);
        vm.expectRevert();
        ctrl.setDailyRelayCap(1);
        vm.expectRevert();
        ctrl.setAttester(alice);
        vm.stopPrank();
    }

    // ── write-once name + seed32 ───────────────────────────────────────────────

    function test_ownerCannotOverwriteNameOrSeed32() public {
        uint256 id = _relay(1, alice, "trench trawler", CODY, 0);
        bytes4 notAuth = bytes4(keccak256("NotParamAuthorized()"));
        vm.startPrank(owner);
        vm.expectRevert(notAuth);
        token.configureTokenParam(id, "seed32", bytes32(uint256(1)));
        vm.expectRevert(notAuth);
        token.configureTokenParamData(id, "name", bytes("core sloth"));
        vm.expectRevert(bytes4(keccak256("SchemaGoverned()")));
        token.setTokenParam(id, "seed32", bytes32(uint256(1)));
        vm.expectRevert(bytes4(keccak256("SchemaGoverned()")));
        token.setTokenParamData(id, "name", bytes("core sloth"));
        vm.stopPrank();
    }

    function test_hookBlocksWritesEvenIfSchemaReverted() public {
        uint256 id = _relay(1, alice, "trench trawler", CODY, 0);
        string[] memory none = new string[](0);
        vm.startPrank(owner);
        token.setParamSchema("seed32", UINT256_RANGE, AUTH_CREATOR, address(0), 0, 0, 0, none);
        token.setParamSchema("name", STRING, AUTH_CREATOR, address(0), 0, 0, 0, none);
        vm.expectRevert(BuddyControllerV2.ParamWriteForbidden.selector);
        token.configureTokenParam(id, "seed32", bytes32(uint256(1)));
        vm.expectRevert(BuddyControllerV2.ParamWriteForbidden.selector);
        token.configureTokenParamData(id, "name", bytes("core sloth"));
        vm.expectRevert(BuddyControllerV2.ParamWriteForbidden.selector);
        token.configureTokenParamData(0, "name", bytes("core sloth")); // even on an unnamed token
        vm.stopPrank();
    }

    function test_controllerCannotWriteTwice() public {
        uint256 id = _relay(1, alice, "trench trawler", CODY, 0);
        vm.startPrank(address(ctrl));
        vm.expectRevert(BuddyControllerV2.ParamWriteForbidden.selector);
        token.configureTokenParam(id, "seed32", bytes32(uint256(1)));
        vm.expectRevert(BuddyControllerV2.ParamWriteForbidden.selector);
        token.configureTokenParamData(id, "name", bytes("core sloth"));
        vm.stopPrank();
    }

    function test_tokenOwnerCannotWriteName() public {
        uint256 id = _relay(0, alice, "brass otto", 0, 0);
        vm.prank(alice);
        vm.expectRevert(bytes4(keccak256("NotParamAuthorized()")));
        token.configureTokenParamData(id, "name", bytes("core sloth"));
    }

    // ── statusKey ──────────────────────────────────────────────────────────────

    function test_statusKey_ownerDirectAndStrangerBlocked() public {
        uint256 id = _relay(0, alice, "brass otto", 0, 0);
        vm.prank(alice);
        token.configureTokenParam(id, "statusKey", SK);
        (bytes32 s,) = _param(id, "statusKey");
        assertEq(s, SK);
        vm.prank(bob);
        vm.expectRevert(bytes4(keccak256("NotParamAuthorized()")));
        token.configureTokenParam(id, "statusKey", bytes32(uint256(7)));
    }

    function test_setStatusKeyFor() public {
        uint256 id = _relay(0, alice, "brass otto", 0, 0);
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _sign(alicePk, ctrl.setStatusKeyDigest(id, SK, 0, dl));
        vm.prank(relayer);
        ctrl.setStatusKeyFor(id, SK, dl, sig);
        (bytes32 s,) = _param(id, "statusKey");
        assertEq(s, SK);
        vm.expectRevert(BuddyControllerV2.BadSignature.selector); // replay
        ctrl.setStatusKeyFor(id, SK, dl, sig);
        bytes memory other = _sign(attesterPk, ctrl.setStatusKeyDigest(id, SK, 1, dl));
        vm.expectRevert(BuddyControllerV2.BadSignature.selector); // not the owner (even the attester)
        ctrl.setStatusKeyFor(id, SK, dl, other);
        sig = _sign(alicePk, ctrl.setStatusKeyDigest(id, SK, 1, dl));
        vm.warp(dl + 1);
        vm.expectRevert(BuddyControllerV2.Expired.selector);
        ctrl.setStatusKeyFor(id, SK, dl, sig);
    }

    function test_setStatusKeyFor_erc1271Owner() public {
        Mock1271WalletV2 wallet = new Mock1271WalletV2(alice);
        uint256 id = _relay(0, address(wallet), "brass otto", 0, 0);
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _sign(alicePk, ctrl.setStatusKeyDigest(id, SK, 0, dl));
        ctrl.setStatusKeyFor(id, SK, dl, sig);
        (bytes32 s,) = _param(id, "statusKey");
        assertEq(s, SK);
    }

    function test_transferClearsStatusKey_nameSurvives() public {
        uint256 id = _relay(1, alice, "trench trawler", CODY, SK);
        vm.prank(alice);
        token.transferFrom(alice, alice, id); // self-transfer keeps it
        (bytes32 s,) = _param(id, "statusKey");
        assertEq(s, SK);
        uint256 g = gasleft();
        vm.prank(alice);
        token.transferFrom(alice, bob, id);
        console2.log("gas: transfer incl. statusKey clear", g - gasleft());
        (s,) = _param(id, "statusKey");
        assertEq(s, bytes32(0));
        assertEq(token.tokenParamData(id, "name"), bytes("trench trawler"), "name survives transfer");
        (bytes32 seed,) = _param(id, "seed32");
        assertEq(seed, ctrl.seedOf("trench trawler"));
    }

    function test_transferHookNeverVetoes() public {
        uint256 id = _relay(0, alice, "brass otto", 0, SK);
        string[] memory none = new string[](0);
        vm.prank(owner);
        token.setParamSchema("statusKey", UINT256_RANGE, AUTH_TOKEN_OWNER, address(0), 0, 0, 0, none);
        vm.prank(alice);
        token.transferFrom(alice, bob, id);
        assertEq(token.ownerOf(id), bob);
    }

    function test_hooksOnlyFromToken() public {
        vm.expectRevert(BuddyControllerV2.OnlyToken.selector);
        ctrl.onTokenTransfer(0, alice, bob, alice, 1);
        vm.expectRevert(BuddyControllerV2.OnlyToken.selector);
        ctrl.onParamConfigured(0, "name", bytes32(0), address(ctrl), 0, address(0));
    }

    function test_onlyControllerMintsOnToken() public {
        vm.prank(alice);
        vm.expectRevert(bytes4(keccak256("NotMinterOrOwner()")));
        token.mint(alice);
    }
}
