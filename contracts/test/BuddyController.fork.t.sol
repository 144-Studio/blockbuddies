// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console2} from "forge-std/Test.sol";
import {BuddyController, IBuddyToken} from "../src/BuddyController.sol";

/// @notice The live SeriesCode surface the fork tests drive as its owner.
interface ISeriesCodeAdmin is IBuddyToken {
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
    function transferFrom(address from, address to, uint256 tokenId) external;
    function totalSupply() external view returns (uint256);
}

/// @notice Minimal ERC-1271 smart wallet: valid iff its EOA signer signed the digest.
contract Mock1271Wallet {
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

/// @dev Forks Base Sepolia and wires a fresh controller into the LIVE testnet token
///      (0x05ba…0CE0) by pranking its owner, exactly as the `abx` wiring commands do.
contract BuddyControllerForkTest is Test {
    ISeriesCodeAdmin constant TOKEN = ISeriesCodeAdmin(0x05ba65E34F905bE3aE462bB379e3236Db1de0CE0);
    uint8 constant UINT256_RANGE = 2;
    uint8 constant AUTH_CREATOR = 0;
    uint8 constant AUTH_ADDRESS = 2;
    uint8 constant AUTH_TOKEN_OWNER_OR_ADDRESS = 5;

    BuddyController ctrl;
    address owner;
    uint256 attesterPk = 0xA77E57;
    address attester;
    uint256 alicePk = 0xA11CE;
    address alice;
    address bob = makeAddr("bob");
    address relayer = makeAddr("relayer");

    bytes32 immutable DOMAINS_HASH = sha256("01M560EBK9KE4GXVC299ZMK3P6");
    bytes32 immutable CODY_HASH = sha256("01M50863DN00K3ZHNYBGCJR1P1"); // bound to #20 in phase 1
    bytes32 constant SK = bytes32(uint256(0x5eed));

    function setUp() public {
        vm.createSelectFork(vm.envOr("BASE_SEPOLIA_RPC", string("https://sepolia.base.org")));
        owner = TOKEN.owner();
        attester = vm.addr(attesterPk);
        alice = vm.addr(alicePk);
        ctrl = new BuddyController(IBuddyToken(address(TOKEN)), owner, attester, 100);

        string[] memory none = new string[](0);
        vm.startPrank(owner);
        TOKEN.setParamSchema("agent", UINT256_RANGE, AUTH_ADDRESS, address(ctrl), 0, 0, 0, none);
        TOKEN.setParamSchema("statusKey", UINT256_RANGE, AUTH_TOKEN_OWNER_OR_ADDRESS, address(ctrl), 0, 0, 0, none);
        TOKEN.setParamHooks(address(ctrl), address(0), address(ctrl));
        TOKEN.setMinter(address(ctrl));
        TOKEN.setPaused(false);
        vm.stopPrank();
    }

    // ── helpers ────────────────────────────────────────────────────────────────

    function _sign(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _attest(uint8 kind, address to, bytes32 agentHash, bytes32 sk, uint256 deadline)
        internal
        view
        returns (bytes memory)
    {
        return _sign(attesterPk, ctrl.mintRequestDigest(kind, to, agentHash, sk, ctrl.nonces(to), deadline));
    }

    function _relay(uint8 kind, address to, bytes32 agentHash, bytes32 sk) internal returns (uint256) {
        uint256 dl = block.timestamp + 300;
        bytes memory sig = _attest(kind, to, agentHash, sk, dl);
        vm.prank(relayer);
        return ctrl.mintFor(to, kind, agentHash, sk, dl, sig);
    }

    function _param(uint256 id, bytes32 key) internal view returns (bytes32 v, bool isSet) {
        (v,, isSet) = TOKEN.tokenParam(id, key);
    }

    // ── relayed mints ──────────────────────────────────────────────────────────

    function test_relayedGenesisMint() public {
        uint256 before = TOKEN.totalSupply();
        uint256 g = gasleft();
        uint256 id = _relay(0, alice, 0, 0);
        console2.log("gas: relayed Genesis mintFor (incl. sig gen overhead)", g - gasleft());
        assertEq(id, before);
        assertEq(TOKEN.ownerOf(id), alice);
        assertEq(ctrl.genesisMinted(alice), 1);
        assertEq(ctrl.nonces(alice), 1);
        assertEq(ctrl.relayedToday(), 1);
        (, bool agentSet) = _param(id, "agent");
        assertFalse(agentSet);
    }

    function test_relayedAgentMintBindsAndSetsStatusKey() public {
        uint256 id = _relay(1, alice, DOMAINS_HASH, SK);
        assertEq(TOKEN.ownerOf(id), alice);
        (bytes32 a, bool aSet) = _param(id, "agent");
        assertTrue(aSet);
        assertEq(a, DOMAINS_HASH);
        (bytes32 s,) = _param(id, "statusKey");
        assertEq(s, SK);
        (uint256 bound, bool isBound) = ctrl.tokenOfAgent(DOMAINS_HASH);
        assertTrue(isBound);
        assertEq(bound, id);
        assertEq(ctrl.genesisMinted(alice), 0, "agent mints don't count toward the Genesis cap");
    }

    function test_directMintAgent() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(1, bob, DOMAINS_HASH, 0, dl);
        vm.prank(bob);
        uint256 id = ctrl.mintAgent(DOMAINS_HASH, 0, dl, sig);
        assertEq(TOKEN.ownerOf(id), bob);
        (bytes32 a,) = _param(id, "agent");
        assertEq(a, DOMAINS_HASH);
    }

    function test_directMintAgent_sigForOtherCallerFails() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(1, bob, DOMAINS_HASH, 0, dl);
        vm.prank(alice);
        vm.expectRevert(BuddyController.BadSignature.selector);
        ctrl.mintAgent(DOMAINS_HASH, 0, dl, sig);
    }

    // ── EIP-712, attester, replay, deadline ────────────────────────────────────

    function test_domain() public view {
        (, string memory name, string memory version, uint256 chainId, address vc,,) = ctrl.eip712Domain();
        assertEq(name, "Block Buddies");
        assertEq(version, "1");
        assertEq(chainId, 84532);
        assertEq(vc, address(ctrl));
        assertEq(
            ctrl.MINT_REQUEST_TYPEHASH(),
            keccak256("MintRequest(uint8 kind,address to,bytes32 agentHash,bytes32 statusKey,uint256 nonce,uint256 deadline)")
        );
    }

    function test_rejectsNonAttesterSig() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _sign(alicePk, ctrl.mintRequestDigest(0, alice, 0, 0, 0, dl));
        vm.expectRevert(BuddyController.BadSignature.selector);
        ctrl.mintFor(alice, 0, 0, 0, dl, sig);
    }

    function test_rejectsTamperedArgs() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(1, alice, DOMAINS_HASH, SK, dl);
        vm.expectRevert(BuddyController.BadSignature.selector);
        ctrl.mintFor(bob, 1, DOMAINS_HASH, SK, dl, sig); // other recipient
        vm.expectRevert(BuddyController.BadSignature.selector);
        ctrl.mintFor(alice, 1, CODY_HASH, SK, dl, sig); // other agent
        vm.expectRevert(BuddyController.BadSignature.selector);
        ctrl.mintFor(alice, 1, DOMAINS_HASH, bytes32(uint256(1)), dl, sig); // other status key
        vm.expectRevert(BuddyController.BadSignature.selector);
        ctrl.mintFor(alice, 1, DOMAINS_HASH, SK, dl + 1, sig); // other deadline
        ctrl.mintFor(alice, 1, DOMAINS_HASH, SK, dl, sig); // the real one still works
    }

    function test_rejectsReplay() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(0, alice, 0, 0, dl);
        ctrl.mintFor(alice, 0, 0, 0, dl, sig);
        vm.expectRevert(BuddyController.BadSignature.selector);
        ctrl.mintFor(alice, 0, 0, 0, dl, sig);
    }

    function test_rejectsExpired() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(0, alice, 0, 0, dl);
        vm.warp(dl + 1);
        vm.expectRevert(BuddyController.Expired.selector);
        ctrl.mintFor(alice, 0, 0, 0, dl, sig);
    }

    function test_rejectsOtherChainDomain() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(0, alice, 0, 0, dl);
        vm.chainId(8453); // same calldata replayed on "mainnet"
        vm.expectRevert(BuddyController.BadSignature.selector);
        ctrl.mintFor(alice, 0, 0, 0, dl, sig);
    }

    function test_attesterRotation() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(0, alice, 0, 0, dl);
        vm.prank(owner);
        ctrl.setAttester(bob);
        vm.expectRevert(BuddyController.BadSignature.selector);
        ctrl.mintFor(alice, 0, 0, 0, dl, sig);
    }

    function test_kindValidation() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(0, alice, DOMAINS_HASH, 0, dl);
        vm.expectRevert(BuddyController.BadKind.selector);
        ctrl.mintFor(alice, 0, DOMAINS_HASH, 0, dl, sig);
        sig = _attest(1, alice, 0, 0, dl);
        vm.expectRevert(BuddyController.BadKind.selector);
        ctrl.mintFor(alice, 1, 0, 0, dl, sig);
        sig = _attest(2, alice, 0, 0, dl);
        vm.expectRevert(BuddyController.BadKind.selector);
        ctrl.mintFor(alice, 2, 0, 0, dl, sig);
    }

    // ── caps ───────────────────────────────────────────────────────────────────

    function test_genesisCapPerWallet() public {
        for (uint256 i; i < 6; ++i) _relay(0, alice, 0, 0);
        for (uint256 i; i < 4; ++i) {
            vm.prank(alice);
            ctrl.mint();
        }
        assertEq(ctrl.genesisMinted(alice), 10);
        vm.prank(alice);
        vm.expectRevert(BuddyController.GenesisCapReached.selector);
        ctrl.mint();
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(0, alice, 0, 0, dl);
        vm.expectRevert(BuddyController.GenesisCapReached.selector);
        ctrl.mintFor(alice, 0, 0, 0, dl, sig);
        // an agent mint is still open to a capped wallet
        _relay(1, alice, DOMAINS_HASH, 0);
    }

    function test_onePerAgent() public {
        _relay(1, alice, DOMAINS_HASH, 0);
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(1, bob, DOMAINS_HASH, 0, dl);
        vm.expectRevert(BuddyController.AgentAlreadyBound.selector);
        ctrl.mintFor(bob, 1, DOMAINS_HASH, 0, dl, sig);
    }

    function test_dailyRelayCap() public {
        vm.prank(owner);
        ctrl.setDailyRelayCap(2);
        _relay(0, alice, 0, 0);
        _relay(0, bob, 0, 0);
        uint256 dl = block.timestamp + 2 days;
        bytes memory sig = _attest(0, alice, 0, 0, dl);
        vm.expectRevert(BuddyController.DailyCapReached.selector);
        ctrl.mintFor(alice, 0, 0, 0, dl, sig);
        vm.prank(alice);
        ctrl.mint(); // direct (self-paid) mints are outside the relay cap
        vm.warp(block.timestamp + 1 days);
        ctrl.mintFor(alice, 0, 0, 0, dl, sig); // new day, same signature still valid (nonce unused)
        vm.prank(owner);
        ctrl.setDailyRelayCap(0);
        sig = _attest(0, bob, 0, 0, dl);
        vm.expectRevert(BuddyController.DailyCapReached.selector);
        ctrl.mintFor(bob, 0, 0, 0, dl, sig);
    }

    function test_pause() public {
        vm.prank(owner);
        ctrl.setPaused(true);
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(0, alice, 0, 0, dl);
        vm.expectRevert(BuddyController.Paused.selector);
        ctrl.mintFor(alice, 0, 0, 0, dl, sig);
        vm.prank(alice);
        vm.expectRevert(BuddyController.Paused.selector);
        ctrl.mint();
        vm.expectRevert(BuddyController.Paused.selector);
        ctrl.mintAgent(DOMAINS_HASH, 0, dl, sig);
        vm.expectRevert(BuddyController.Paused.selector);
        ctrl.setStatusKeyFor(0, SK, dl, sig);
        vm.prank(owner);
        ctrl.setPaused(false);
        ctrl.mintFor(alice, 0, 0, 0, dl, sig);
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

    // ── write-once agent ───────────────────────────────────────────────────────

    function test_ownerCannotOverwriteAgent() public {
        uint256 id = _relay(1, alice, DOMAINS_HASH, 0);
        vm.startPrank(owner);
        bytes4 notAuth = bytes4(keccak256("NotParamAuthorized()"));
        vm.expectRevert(notAuth);
        TOKEN.configureTokenParam(id, "agent", CODY_HASH);
        vm.expectRevert(notAuth);
        TOKEN.configureTokenParam(20, "agent", DOMAINS_HASH); // phase-1 binding, now frozen too
        vm.expectRevert(bytes4(keccak256("SchemaGoverned()")));
        TOKEN.setTokenParam(20, "agent", DOMAINS_HASH);
        vm.stopPrank();
    }

    function test_hookBlocksAgentWriteEvenIfSchemaReverted() public {
        // the owner flips the schema back to Creator: the configure hook still refuses
        string[] memory none = new string[](0);
        vm.startPrank(owner);
        TOKEN.setParamSchema("agent", UINT256_RANGE, AUTH_CREATOR, address(0), 0, 0, 0, none);
        vm.expectRevert(BuddyController.AgentWriteForbidden.selector);
        TOKEN.configureTokenParam(20, "agent", DOMAINS_HASH);
        vm.expectRevert(BuddyController.AgentWriteForbidden.selector);
        TOKEN.configureTokenParam(0, "agent", DOMAINS_HASH); // even on an unbound Genesis token
        vm.stopPrank();
    }

    function test_controllerCannotWriteAgentTwice() public {
        uint256 id = _relay(1, alice, DOMAINS_HASH, 0);
        vm.prank(address(ctrl));
        vm.expectRevert(BuddyController.AgentWriteForbidden.selector);
        TOKEN.configureTokenParam(id, "agent", CODY_HASH);
    }

    function test_importLegacyBinding() public {
        (bytes32 onchain,) = _param(20, "agent");
        assertEq(onchain, CODY_HASH, "phase-1 #20 is cody-p-grammer");
        ctrl.importBinding(20);
        (uint256 id, bool bound) = ctrl.tokenOfAgent(CODY_HASH);
        assertTrue(bound);
        assertEq(id, 20);
        vm.expectRevert(BuddyController.AgentAlreadyBound.selector);
        ctrl.importBinding(20);
        vm.expectRevert(BuddyController.AgentNotSet.selector);
        ctrl.importBinding(0);
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(1, alice, CODY_HASH, 0, dl);
        vm.expectRevert(BuddyController.AgentAlreadyBound.selector);
        ctrl.mintFor(alice, 1, CODY_HASH, 0, dl, sig);
    }

    // ── statusKey ──────────────────────────────────────────────────────────────

    function test_statusKey_ownerDirectAndStrangerBlocked() public {
        uint256 id = _relay(0, alice, 0, 0);
        vm.prank(alice);
        TOKEN.configureTokenParam(id, "statusKey", SK);
        (bytes32 s,) = _param(id, "statusKey");
        assertEq(s, SK);
        vm.prank(bob);
        vm.expectRevert(bytes4(keccak256("NotParamAuthorized()")));
        TOKEN.configureTokenParam(id, "statusKey", bytes32(uint256(7)));
    }

    function test_setStatusKeyFor() public {
        uint256 id = _relay(0, alice, 0, 0);
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _sign(alicePk, ctrl.setStatusKeyDigest(id, SK, 0, dl));
        vm.prank(relayer);
        ctrl.setStatusKeyFor(id, SK, dl, sig);
        (bytes32 s,) = _param(id, "statusKey");
        assertEq(s, SK);
        vm.expectRevert(BuddyController.BadSignature.selector); // replay
        ctrl.setStatusKeyFor(id, SK, dl, sig);
        bytes memory bobSig = _sign(attesterPk, ctrl.setStatusKeyDigest(id, SK, 1, dl));
        vm.expectRevert(BuddyController.BadSignature.selector); // not the owner (even the attester)
        ctrl.setStatusKeyFor(id, SK, dl, bobSig);
        sig = _sign(alicePk, ctrl.setStatusKeyDigest(id, SK, 1, dl));
        vm.warp(dl + 1);
        vm.expectRevert(BuddyController.Expired.selector);
        ctrl.setStatusKeyFor(id, SK, dl, sig);
    }

    function test_setStatusKeyFor_erc1271Owner() public {
        Mock1271Wallet wallet = new Mock1271Wallet(alice);
        uint256 id = _relay(0, address(wallet), 0, 0);
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _sign(alicePk, ctrl.setStatusKeyDigest(id, SK, 0, dl));
        ctrl.setStatusKeyFor(id, SK, dl, sig);
        (bytes32 s,) = _param(id, "statusKey");
        assertEq(s, SK);
    }

    function test_transferClearsStatusKey() public {
        uint256 id = _relay(1, alice, DOMAINS_HASH, SK);
        vm.prank(alice);
        TOKEN.transferFrom(alice, alice, id); // self-transfer keeps it
        (bytes32 s,) = _param(id, "statusKey");
        assertEq(s, SK);
        uint256 dl = block.timestamp + 60;
        bytes memory staleSig = _sign(alicePk, ctrl.setStatusKeyDigest(id, bytes32(uint256(9)), 0, dl));
        uint256 g = gasleft();
        vm.prank(alice);
        TOKEN.transferFrom(alice, bob, id);
        console2.log("gas: transfer incl. statusKey clear", g - gasleft());
        (s,) = _param(id, "statusKey");
        assertEq(s, bytes32(0));
        (bytes32 a,) = _param(id, "agent");
        assertEq(a, DOMAINS_HASH, "agent binding survives transfer");
        vm.expectRevert(BuddyController.BadSignature.selector); // old owner's sig is dead
        ctrl.setStatusKeyFor(id, bytes32(uint256(9)), dl, staleSig);
        vm.prank(alice);
        vm.expectRevert(bytes4(keccak256("NotParamAuthorized()")));
        TOKEN.configureTokenParam(id, "statusKey", SK);
    }

    function test_transferHookNeverVetoes() public {
        uint256 id = _relay(0, alice, 0, SK);
        // schema re-pointed away from the controller: the clear fails, the transfer must not
        string[] memory none = new string[](0);
        vm.prank(owner);
        TOKEN.setParamSchema("statusKey", UINT256_RANGE, 1 /* TokenOwner */, address(0), 0, 0, 0, none);
        vm.prank(alice);
        TOKEN.transferFrom(alice, bob, id);
        assertEq(TOKEN.ownerOf(id), bob);
    }

    function test_hooksOnlyFromToken() public {
        vm.expectRevert(BuddyController.OnlyToken.selector);
        ctrl.onTokenTransfer(0, alice, bob, alice, 1);
        vm.expectRevert(BuddyController.OnlyToken.selector);
        ctrl.onParamConfigured(0, "agent", DOMAINS_HASH, address(ctrl), 0, address(0));
    }

    function test_onlyControllerMintsOnToken() public {
        vm.prank(alice);
        vm.expectRevert(bytes4(keccak256("NotMinterOrOwner()")));
        TOKEN.mint(alice);
    }
}
