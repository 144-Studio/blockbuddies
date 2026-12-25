// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice TESTNET relayer stand-in. `abx deploy-contract --sponsor` can only send creation code,
///         so a relayed call is a one-shot contract whose constructor makes it: ABX pays the gas,
///         and the controller sees this contract as the (untrusted) relayer. Reverts bubble, so a
///         failed relay fails the deploy instead of leaving a dead contract.
contract RelayOnce {
    constructor(address target, bytes memory data) {
        (bool ok, bytes memory ret) = target.call(data);
        if (!ok) {
            assembly {
                revert(add(ret, 0x20), mload(ret))
            }
        }
    }
}
