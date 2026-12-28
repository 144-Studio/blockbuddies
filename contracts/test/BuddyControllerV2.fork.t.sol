// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ISeriesCodeAdminV2, BuddyControllerV2SharedTest} from "./BuddyControllerV2.shared.sol";

/// @dev Runs the shared tests on a real ABX SeriesCode clone, on a fork of Base Sepolia, and adds the tests of that token's
///      own permissions. Token: `BB_TOKEN` (default: the v1 testnet token 0x05ba…0CE0, a real clone; after deploy, the v2 token).
contract BuddyControllerV2ForkTest is BuddyControllerV2SharedTest {
    function setUp() public {
        vm.createSelectFork(vm.envOr("BASE_SEPOLIA_RPC", string("https://sepolia.base.org")));
        _wire(ISeriesCodeAdminV2(vm.envOr("BB_TOKEN", address(0x05ba65E34F905bE3aE462bB379e3236Db1de0CE0))));
    }

    function test_ownerCannotOverwriteNameOrSeed32() public {
        uint256 id = _relay(1, alice, "trench trawler", AGENT, 0);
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

    function test_tokenOwnerCannotWriteName() public {
        uint256 id = _relay(0, alice, "brass otto", 0, 0);
        vm.prank(alice);
        vm.expectRevert(bytes4(keccak256("NotParamAuthorized()")));
        token.configureTokenParamData(id, "name", bytes("core sloth"));
    }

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

    function test_onlyControllerMintsOnToken() public {
        vm.prank(alice);
        vm.expectRevert(bytes4(keccak256("NotMinterOrOwner()")));
        token.mint(alice);
    }
}
