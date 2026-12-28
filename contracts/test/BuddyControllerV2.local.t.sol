// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IAbxConfigureHook, IAbxTransferHook} from
    "abx-contracts/src/extensions/configurable-params/IAbxParamHooks.sol";
import {ISeriesCodeAdminV2, BuddyControllerV2SharedTest} from "./BuddyControllerV2.shared.sol";

/// @dev A stand-in for the ABX token, so the shared tests need no network: owners, one value per key, who may write it, and
///      the two hooks, called when the real token calls them (configure before the write, transfer after the move and on a
///      mint). It covers what the controller relies on, and nothing else. The fork tests check the real one.
contract StandInToken is ISeriesCodeAdminV2 {
    struct Schema {
        uint8 auth;
        address who;
    }

    address public owner = msg.sender;
    address public minter;
    bool public paused = true;
    uint256 public totalSupply;
    address configureHook;
    address transferHook;
    mapping(bytes32 key => Schema) schemas;
    mapping(uint256 id => address) owners;
    mapping(uint256 id => mapping(bytes32 key => bytes32)) values;
    mapping(uint256 id => mapping(bytes32 key => bool)) written;
    mapping(uint256 id => mapping(bytes32 key => bytes)) datas;

    error NotAllowed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotAllowed();
        _;
    }

    function setParamSchema(bytes32 key, uint8, uint8 auth, address who, uint48, bytes32, bytes32, string[] calldata)
        external
        onlyOwner
    {
        schemas[key] = Schema(auth, who);
    }

    function setParamHooks(address configure, address, address transfer) external onlyOwner {
        (configureHook, transferHook) = (configure, transfer);
    }

    function setMinter(address minter_) external onlyOwner {
        minter = minter_;
    }

    function setPaused(bool paused_) external onlyOwner {
        paused = paused_;
    }

    function mint(address to) external returns (uint256 id) {
        if (msg.sender != minter && msg.sender != owner) revert NotAllowed();
        id = totalSupply++;
        owners[id] = to;
        if (transferHook != address(0)) IAbxTransferHook(transferHook).onTokenTransfer(id, address(0), to, msg.sender, 1);
    }

    function transferFrom(address from, address to, uint256 id) external {
        if (owners[id] != from || msg.sender != from) revert NotAllowed();
        owners[id] = to;
        IAbxTransferHook(transferHook).onTokenTransfer(id, from, to, msg.sender, 1);
    }

    function configureTokenParam(uint256 id, bytes32 key, bytes32 value) external {
        _write(id, key, value, 0);
    }

    function configureTokenParamData(uint256 id, bytes32 key, bytes calldata data) external {
        _write(id, key, keccak256(data), data.length);
        datas[id][key] = data;
    }

    function _write(uint256 id, bytes32 key, bytes32 value, uint256 length) private {
        Schema memory s = schemas[key];
        bool isCreator = s.auth == 0 && msg.sender == owner;
        bool isHolder = (s.auth == 1 || s.auth == 5) && msg.sender == owners[id];
        bool isNamed = (s.auth == 2 || s.auth == 5) && msg.sender == s.who;
        if (!isCreator && !isHolder && !isNamed) revert NotAllowed();
        IAbxConfigureHook(configureHook).onParamConfigured(id, key, value, msg.sender, length, address(0));
        (values[id][key], written[id][key]) = (value, true);
    }

    function setTokenParam(uint256, bytes32, bytes32) external pure {
        revert NotAllowed();
    }

    function setTokenParamData(uint256, bytes32, bytes calldata) external pure {
        revert NotAllowed();
    }

    function tokenParam(uint256 id, bytes32 key) external view returns (bytes32, bool, bool) {
        return (values[id][key], false, written[id][key]);
    }

    function tokenParamData(uint256 id, bytes32 key) external view returns (bytes memory) {
        return datas[id][key];
    }

    function ownerOf(uint256 id) external view returns (address) {
        return owners[id];
    }
}

/// @notice The shared tests with no network.
contract BuddyControllerV2LocalTest is BuddyControllerV2SharedTest {
    function setUp() public {
        vm.chainId(84532);
        vm.warp(1_800_000_000);
        StandInToken t = new StandInToken();
        t.mint(bob); // token 0 was minted before the controller, so it has no name
        _wire(t);
    }
}
