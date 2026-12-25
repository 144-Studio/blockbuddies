// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {BuddyController, IBuddyToken} from "../src/BuddyController.sol";

/// @dev A hostile token: on `mint` it records the controller's state (to prove effects landed
///      before the external call) and then tries to re-enter the controller.
contract HostileToken is IBuddyToken {
    BuddyController public ctrl;
    uint256 public next;
    bytes public reentryCall;
    bool public reentryReverted;
    bytes public reentryRevertData;
    uint256 public seenNonce;
    uint256 public seenGenesis;
    bool public seenBound;
    mapping(uint256 => mapping(bytes32 => bytes32)) public vals;
    mapping(uint256 => address) public owners;

    function setCtrl(BuddyController c) external {
        ctrl = c;
    }

    function setReentry(bytes calldata data) external {
        reentryCall = data;
    }

    function mint(address to) external returns (uint256 id) {
        seenNonce = ctrl.nonces(to);
        seenGenesis = ctrl.genesisMinted(to);
        (, seenBound) = ctrl.tokenOfAgent(keccak256("agent-x"));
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

    function tokenParam(uint256 id, bytes32 key) external view returns (bytes32, bool, bool) {
        return (vals[id][key], false, vals[id][key] != 0);
    }

    function ownerOf(uint256 id) external view returns (address) {
        return owners[id];
    }
}

contract BuddyControllerReentrancyTest is Test {
    HostileToken tok;
    BuddyController ctrl;
    uint256 attesterPk = 0xA77E57;
    address alice = makeAddr("alice");

    function setUp() public {
        tok = new HostileToken();
        ctrl = new BuddyController(IBuddyToken(address(tok)), address(this), vm.addr(attesterPk), 100);
        tok.setCtrl(ctrl);
    }

    function _attest(uint8 kind, address to, bytes32 h, uint256 nonce, uint256 dl) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(attesterPk, ctrl.mintRequestDigest(kind, to, h, 0, nonce, dl));
        return abi.encodePacked(r, s, v);
    }

    function test_effectsBeforeMintCall_genesis() public {
        uint256 dl = block.timestamp + 60;
        ctrl.mintFor(alice, 0, 0, 0, dl, _attest(0, alice, 0, 0, dl));
        assertEq(tok.seenNonce(), 1, "nonce consumed before token.mint");
        assertEq(tok.seenGenesis(), 1, "genesis counter bumped before token.mint");
    }

    function test_effectsBeforeMintCall_agent() public {
        bytes32 h = keccak256("agent-x");
        uint256 dl = block.timestamp + 60;
        ctrl.mintFor(alice, 1, h, 0, dl, _attest(1, alice, h, 0, dl));
        assertTrue(tok.seenBound(), "agent reserved before token.mint");
    }

    function test_reentrantMintForBlocked() public {
        uint256 dl = block.timestamp + 60;
        // the hostile token tries to replay a fresh, valid attestation from inside mint
        bytes memory inner = _attest(0, alice, 0, 1, dl);
        tok.setReentry(abi.encodeCall(BuddyController.mintFor, (alice, 0, 0, 0, dl, inner)));
        ctrl.mintFor(alice, 0, 0, 0, dl, _attest(0, alice, 0, 0, dl));
        assertTrue(tok.reentryReverted());
        assertEq(bytes4(tok.reentryRevertData()), bytes4(keccak256("Reentrancy()")));
        assertEq(ctrl.genesisMinted(alice), 1);
    }

    function test_reentrantDirectMintBlocked() public {
        tok.setReentry(abi.encodeCall(BuddyController.mint, ()));
        vm.prank(alice);
        ctrl.mint();
        assertTrue(tok.reentryReverted());
        assertEq(ctrl.genesisMinted(alice), 1);
    }
}
