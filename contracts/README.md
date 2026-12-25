# Contracts

- `src/BuddyControllerV2.sol`: the controller the claim service uses on Base Sepolia. The name is the seed.
- `src/BuddyController.sol`: the first testnet version, kept for reference.

```sh
forge soldeer install
forge build
forge test --no-match-path 'test/*.fork.t.sol'   # no network
forge test                                       # also forks Base Sepolia; set BASE_SEPOLIA_RPC to use your own RPC
```

`*.abi.json` are the compiled interfaces.
