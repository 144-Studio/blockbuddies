# Contracts

- `src/BuddyControllerV2.sol`: the controller the claim service uses on Base Sepolia. The name is the seed.
- `src/BuddyController.sol`: the first testnet version, kept for reference.

```sh
forge soldeer install
forge build
forge test --no-match-path 'test/*.fork.t.sol'   # no network
forge test                                       # also forks Base Sepolia; set BASE_SEPOLIA_RPC to use your own RPC
```

The v2 controller's tests are in `test/BuddyControllerV2.shared.sol` and run twice: on a stand-in token with no network, which
CI does, and on the real token through the fork.

`*.abi.json` are the compiled interfaces.

## Deployed on Base Sepolia

| | Address |
|---|---|
| `BuddyControllerV2` | `0xE784FB38Efc74d633C8f3Fa30cDdD9F45DB7276A` |
| The token it mints | `0xc696221A7Dba1F02c92A84b74668609BbDc8770e` |

The claim service reads both from `apps/claim-api/lib/chain.mjs`.

**The source has to keep compiling to the same bytes as the deployed contracts.** So don't change anything in `src/`, not
even a comment, or the compiler settings in `foundry.toml`, `remappings.txt` or the dependency versions.
