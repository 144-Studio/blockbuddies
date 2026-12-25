// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {BuddyControllerV2, IBuddyTokenV2} from "../src/BuddyControllerV2.sol";

/// @dev A hostile token: on `mint` it records the controller's state (to prove effects landed
///      before the external call) and then tries to re-enter the controller.
contract HostileTokenV2 is IBuddyTokenV2 {
    BuddyControllerV2 public ctrl;
    uint256 public next;
    bytes public reentryCall;
    bool public reentryReverted;
    bytes public reentryRevertData;
    uint256 public seenNonce;
    uint256 public seenGenesis;
    bool public seenTaken;
    bytes32 public watchSeed;
    mapping(uint256 => mapping(bytes32 => bytes32)) public vals;
    mapping(uint256 => mapping(bytes32 => bytes)) public datas;
    mapping(uint256 => address) public owners;

    function setCtrl(BuddyControllerV2 c, bytes32 seed) external {
        ctrl = c;
        watchSeed = seed;
    }

    function setReentry(bytes calldata data) external {
        reentryCall = data;
    }

    function mint(address to) external returns (uint256 id) {
        seenNonce = ctrl.nonces(to);
        seenGenesis = ctrl.genesisMinted(to);
        (, seenTaken) = ctrl.tokenOfSeed(watchSeed);
        if (reentryCall.length != 0) {
            (bool ok, bytes memory ret) = address(ctrl).call(reentryCall);
            reentryReverted = !ok;
            reentryRevertData = ret;
        }
        id = next++;
        owners[id] = to;
    }

    function configureTokenParam(uint256 id, bytes32 key, bytes32 value) external {
        vals[id][key] = value;
    }

    function configureTokenParamData(uint256 id, bytes32 key, bytes calldata data) external {
        datas[id][key] = data;
        vals[id][key] = keccak256(data);
    }

    function tokenParam(uint256 id, bytes32 key) external view returns (bytes32, bool, bool) {
        return (vals[id][key], false, vals[id][key] != 0);
    }

    function tokenParamData(uint256 id, bytes32 key) external view returns (bytes memory) {
        return datas[id][key];
    }

    function ownerOf(uint256 id) external view returns (address) {
        return owners[id];
    }
}

/// @dev Hostile ERC-1271 owner: burns every gas unit it is given.
contract GasBurner1271 {
    function isValidSignature(bytes32, bytes calldata) external view returns (bytes4) {
        uint256 x;
        while (gasleft() > 500) x++;
        return bytes4(uint32(x));
    }
}

/// @dev Hostile ERC-1271 owner: returns a huge blob (return-data bomb).
contract ReturnBomb1271 {
    function isValidSignature(bytes32, bytes calldata) external pure returns (bytes4) {
        assembly {
            mstore(0, 0x1626ba7e00000000000000000000000000000000000000000000000000000000)
            return(0, 50000)
        }
    }
}

/// @notice Unit tests (no fork): nameHash on-chain, name validation, reentrancy, gas caps.
contract BuddyControllerV2UnitTest is Test {
    HostileTokenV2 tok;
    BuddyControllerV2 ctrl;
    uint256 attesterPk = 0xA77E57;
    address alice = makeAddr("alice");

    function setUp() public {
        tok = new HostileTokenV2();
        ctrl = new BuddyControllerV2(IBuddyTokenV2(address(tok)), address(this), vm.addr(attesterPk), 100);
        tok.setCtrl(ctrl, ctrl.seedOf("brass otto"));
    }

    function _attest(uint8 kind, address to, string memory name, bytes32 agent, uint256 nonce, uint256 dl)
        internal
        view
        returns (bytes memory)
    {
        bytes32 d = ctrl.mintRequestDigest(kind, to, ctrl.seedOf(name), agent, 0, nonce, dl);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(attesterPk, d);
        return abi.encodePacked(r, s, v);
    }

    // ── nameHash parity with names/names.js (golden vectors from `nameHash`) ──

    function test_seedOf_matchesNamesJs() public view {
        assertEq(ctrl.seedOf("trench trawler"), 0xc142dbcccf64a86e52a8db0cf89b652705037cccee2b6087338ea15496d51720);
        assertEq(ctrl.seedOf("core sloth"), 0x4bb60ab1981e877bf9be54273deae56389d033b25a39af6b9875c91d144949af);
        assertEq(ctrl.seedOf("polar sarge"), 0x36fb132b2d59488ad63794a7b6f8e11278ab36a6769210c3b171e08c13f4511d);
        assertEq(ctrl.seedOf("booster quest"), 0xe246a0b1761096e63e8ca0a0e0af8ed64d388af148b8ac0b2728831f65f85d22);
        assertEq(ctrl.seedOf("lucid volt"), 0x5e6ab23cafd68d8b7a729cc7c6baf774b4d11a5df6bc42311c7ce889e41af51e);
        assertEq(ctrl.seedOf("brass otto"), 0x4f7857573d121112474507868c95e98e2cbb66d73cc61e786482793f28ed9bb0);
        assertEq(ctrl.seedOf("brass otto ii"), 0x1bed82818b10bebc4db8c9b59e54d49f0180d315cb6fb2a449bda40d9cbdb0d7);
        assertEq(ctrl.seedOf("a"), 0xb73d21c2e0688104a4d290e025789a98868d51bfa983845e9eecce002e8d9127);
        assertEq(
            ctrl.seedOf("abcdefghijklmno qrstuvwxyzabcdef"),
            0x0afd459545ce3a039e2618377a46a95de7e3b4584786caffbc4d332e0b43c901
        ); // 32 chars, the max
    }

    function test_seedOf_rejectsNonNormalizedOrNonMintable() public {
        string[14] memory bad = [
            "",
            " brass otto",
            "brass otto ",
            "brass  otto",
            "Brass Otto",
            "brass-otto",
            "brass_otto",
            "r2 d2",
            "caf\xc3\xa9",
            "brass\totto",
            "abcdefghijklmnop qrstuvwxyzabcdef", // 33
            " ",
            "brass otto!",
            "\x00"
        ];
        for (uint256 i; i < bad.length; ++i) {
            vm.expectRevert(BuddyControllerV2.BadName.selector);
            ctrl.seedOf(bad[i]);
        }
    }

    function testFuzz_seedOf_acceptsOnlyMintableShape(bytes calldata b) public view {
        bool ok = b.length > 0 && b.length <= 32;
        for (uint256 i; ok && i < b.length; ++i) {
            bytes1 c = b[i];
            if (c == 0x20) ok = i != 0 && i != b.length - 1 && b[i - 1] != 0x20;
            else ok = c >= 0x61 && c <= 0x7a;
        }
        try ctrl.seedOf(string(b)) returns (bytes32 h) {
            assertTrue(ok, "accepted a bad name");
            assertEq(h, sha256(abi.encodePacked("blockbuddies/name/v1:", b)));
        } catch {
            assertFalse(ok, "rejected a good name");
        }
    }

    // ── reentrancy + effects order ──

    function test_effectsBeforeMintCall() public {
        uint256 dl = block.timestamp + 60;
        ctrl.mintFor(alice, 0, "brass otto", 0, 0, dl, _attest(0, alice, "brass otto", 0, 0, dl));
        assertEq(tok.seenNonce(), 1, "nonce consumed before token.mint");
        assertEq(tok.seenGenesis(), 1, "genesis counter bumped before token.mint");
        assertTrue(tok.seenTaken(), "name reserved before token.mint");
        assertEq(tok.tokenParamData(0, "name"), bytes("brass otto"));
        (bytes32 s,,) = tok.tokenParam(0, "seed32");
        assertEq(s, ctrl.seedOf("brass otto"));
    }

    function test_reentrantMintForBlocked() public {
        uint256 dl = block.timestamp + 60;
        bytes memory inner = _attest(0, alice, "velvet rook", 0, 1, dl);
        tok.setReentry(abi.encodeCall(BuddyControllerV2.mintFor, (alice, 0, "velvet rook", 0, 0, dl, inner)));
        ctrl.mintFor(alice, 0, "brass otto", 0, 0, dl, _attest(0, alice, "brass otto", 0, 0, dl));
        assertTrue(tok.reentryReverted());
        assertEq(bytes4(tok.reentryRevertData()), bytes4(keccak256("Reentrancy()")));
        assertEq(ctrl.genesisMinted(alice), 1);
    }

    function test_reentrantDirectMintBlocked() public {
        uint256 dl = block.timestamp + 60;
        bytes memory inner = _attest(0, alice, "velvet rook", 0, 1, dl);
        tok.setReentry(abi.encodeCall(BuddyControllerV2.mint, (0, "velvet rook", 0, 0, dl, inner)));
        bytes memory sig = _attest(0, alice, "brass otto", 0, 0, dl);
        vm.prank(alice);
        ctrl.mint(0, "brass otto", 0, 0, dl, sig);
        assertTrue(tok.reentryReverted());
        assertEq(ctrl.genesisMinted(alice), 1);
    }

    // ── hardening ──

    function test_attesterIsPlainEcdsa_contractAttesterNeverCalled() public {
        // Rotate the attester to a contract that would burn gas via ERC-1271: v2 never calls it.
        GasBurner1271 burner = new GasBurner1271();
        ctrl.setAttester(address(burner));
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(0, alice, "brass otto", 0, 0, dl);
        uint256 g = gasleft();
        vm.expectRevert(BuddyControllerV2.BadSignature.selector);
        ctrl.mintFor(alice, 0, "brass otto", 0, 0, dl, sig);
        assertLt(g - gasleft(), 100_000, "no gas burned on a contract attester");
    }

    function test_rejectsMalformedSignatureLengths() public {
        uint256 dl = block.timestamp + 60;
        bytes memory sig = _attest(0, alice, "brass otto", 0, 0, dl);
        bytes memory short = new bytes(10);
        vm.expectRevert(BuddyControllerV2.BadSignature.selector);
        ctrl.mintFor(alice, 0, "brass otto", 0, 0, dl, short);
        vm.expectRevert(BuddyControllerV2.BadSignature.selector);
        ctrl.mintFor(alice, 0, "brass otto", 0, 0, dl, "");
        ctrl.mintFor(alice, 0, "brass otto", 0, 0, dl, sig);
    }

    function test_erc1271OwnerCheck_gasCapped() public {
        GasBurner1271 burner = new GasBurner1271();
        uint256 dl = block.timestamp + 60;
        ctrl.mintFor(address(burner), 0, "brass otto", 0, 0, dl, _attest(0, address(burner), "brass otto", 0, 0, dl));
        bytes memory junk = new bytes(65);
        uint256 g = gasleft();
        vm.expectRevert(BuddyControllerV2.BadSignature.selector);
        ctrl.setStatusKeyFor(0, bytes32(uint256(1)), dl, junk);
        uint256 used = g - gasleft();
        assertLt(used, ctrl.ERC1271_GAS() + 60_000, "1271 check burned more than its cap");
    }

    function test_erc1271OwnerCheck_returnBombIgnored() public {
        ReturnBomb1271 bomb = new ReturnBomb1271();
        uint256 dl = block.timestamp + 60;
        ctrl.mintFor(address(bomb), 0, "brass otto", 0, 0, dl, _attest(0, address(bomb), "brass otto", 0, 0, dl));
        uint256 g = gasleft();
        // the bomb returns the magic value (in a huge blob): accepted, and nothing large was copied
        ctrl.setStatusKeyFor(0, bytes32(uint256(1)), dl, new bytes(65));
        assertLt(g - gasleft(), 160_000);
    }
}
