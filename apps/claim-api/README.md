# Claim service

Testnet only (Base Sepolia, 84532). The code refuses any other chain.

| Route | What it does |
|---|---|
| `GET /api/name?n=<name>` | Says whether a name is free. Never signs. |
| `POST /api/claim` | Mints a free name to an address. The service pays the gas. |
| `GET /api/link?token=<id>` | Says whether an agent's key is linked to a buddy. Never signs. |
| `POST /api/link` | Links or unlinks an agent's Ed25519 key, signed by the buddy's owner. |

The header comment of each file in `api/` lists its request, responses and error codes.

## Settings

Set these in the host's environment, never in a file here.

| Name | Used for |
|---|---|
| `BB_CHAIN_ID` | Must be `84532` |
| `BB_RPC_URL` | The RPC, which must serve archive reads. Defaults to `https://sepolia.base.org`, where some claims and links get a 503: checking a full day of logs takes too many calls there |
| `BB_ATTESTER_KEY` | Signs claims |
| `BB_RELAYER_KEY` | Pays gas for claims. Must differ from `BB_ATTESTER_KEY` |
| `BB_LINK_RELAYER_KEY` | Pays gas for links. Must differ from the other two |

## Build and test

```sh
npm ci --ignore-scripts
node test.mjs --pure   # no chain
node --test client.test.mjs   # the website's claim and link code against this service. No chain, no browser
node --test pages.test.mjs    # the real pages in your own Chrome, against this service on a stand-in chain
node test.mjs          # needs anvil (Foundry); forks Base Sepolia with anvil's test keys
node bundle.mjs        # writes .deploy, the whole upload: one self-contained file per route, and vercel.json
node --test upload.test.mjs   # after bundle.mjs: the upload holds exactly the approved files
```

`pages.test.mjs` needs a built site (`node apps/site/build.mjs --changed`) and `npm ci --ignore-scripts` in
`apps/site/checks`. `test-chain.mjs` is its stand-in chain.

`node test.mjs --live` looks up two names on the real Base Sepolia and only reads. **Never add `--mint-a-real-token` as a
check:** with the real settings loaded it makes a real claim, which mints a token and uses up a name. Maintainers run it for
a claim release.

Run `bundle.mjs` from this folder. The bundles record module paths relative to where it runs.

## Deploy

The service is deployed on its own, at `claims.blockbuddies.io`, and the site sends its three `/api/` addresses there.
Maintainers upload `.deploy` as it is.

`approved.sha256` lists the three built files. `bundle.mjs` fails if one differs. A claim release updates the list in the
same pull request. CI can't tell a planned change there from a mistake, so any pull request that touches it needs approval
from the claim service's maintainer and a security review before it merges.

`vercel.json` sets the time limits and the same security headers as the site.
