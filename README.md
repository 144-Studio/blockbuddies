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
node apps/site/build.mjs
```

The genome (v1) and the names (v1) are frozen: a change to either would change buddies people already have.

The package is MIT licensed (see its `LICENSE`). The Block Buddies name and marks are not
(see [`TRADEMARKS.md`](packages/blockbuddies/TRADEMARKS.md)).
