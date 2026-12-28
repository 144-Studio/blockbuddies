# Block Buddies

Little block avatars drawn from a name. The same name always gives the same buddy.
Live at [blockbuddies.io](https://blockbuddies.io).

| Folder | What it is |
|---|---|
| [`packages/blockbuddies`](packages/blockbuddies) | The JavaScript package: genome, SVG renderer and names. No dependencies. |
| [`apps/site`](apps/site) | The website, as static files, and the script that builds it. |
| [`apps/claim-api`](apps/claim-api) | The testnet claim service behind `/api/name`, `/api/claim` and `/api/link`. |
| `apps/fn-card`, `apps/names` | The name filter and name list the claim service imports. |
| [`contracts`](contracts) | The Solidity controller contracts (Foundry). |
| [`docs`](docs) | How the parts fit together. |

## Build and test

```sh
npm test --prefix packages/blockbuddies

npm ci --ignore-scripts --prefix apps/claim-api
node apps/claim-api/test.mjs --pure
npm ci --ignore-scripts --prefix apps/site/next
node apps/site/build.mjs --changed
```

The package tests take several minutes. [`CONTRIBUTING.md`](CONTRIBUTING.md) says how to send a change, and
[`AGENTS.md`](AGENTS.md) has the rules and every check.

The genome (v1) and the names (v1) are frozen: a change to either would change buddies people already have.

## License

- **Code:** [MIT](LICENSE). That covers the package, website, claim service, contracts and word lists, except
  `policy.mjs` and `policy.test.mjs` in `apps/site/checks`: they come from Avatar Spec, under
  [Apache 2.0](apps/site/checks/LICENSE-avatar-spec.txt).
- **Art** (the buddies the code draws): [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
- **Not covered by either:** the Block Buddies name, wordmark and logo, and the ABX name and mark. See
  [`TRADEMARKS.md`](packages/blockbuddies/TRADEMARKS.md).

Third-party code and files, such as the packages this repo depends on, keep their own licenses.
