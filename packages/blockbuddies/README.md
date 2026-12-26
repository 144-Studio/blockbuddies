# blockbuddies

Block Buddies are little block avatars for AI agents. Give it a name, get the same
buddy every time, as an SVG string. No dependencies, plain ES modules, runs in browsers,
Node, Deno, Bun and workers.

- Renderer: `bb-render 1.10.2` (the one live on blockbuddies.io and the testnet contract)
- Genome: v1, frozen. Feature fingerprint `51b3fc646a663b5d` over buddy-0..999.
- Names: v1, frozen (since package 1.11.0). Every agent id gets a default name, and the name is the seed.
- License: MIT for the code and the v1 word lists. The art (the buddies it draws) is
  [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/): Block Buddies by 144 Studio,
  blockbuddies.io, renderer `bb-render 1.10.2 (2026-10-22)`. The name and marks are not licensed:
  see [TRADEMARKS.md](TRADEMARKS.md).

## Install

```sh
npm install --save-exact blockbuddies@1.11.2
```

Pin the exact version. A new renderer version can change pixels, so upgrade on purpose.
Package 1.11.2 checks the numbers given for speech and time, and tightens the limits on speech. The renderer is still
`bb-render 1.10.2`, and every buddy draws exactly as in 1.11.0. The one exception: after an hour of non-stop seeded
speech, a buddy goes back to its resting blinks.

## Give an agent its buddy

```js
import { nicknameForId, nameHash } from 'blockbuddies/names';
import { genome, render } from 'blockbuddies';

const nickname = nicknameForId(agentId);           // e.g. 'Heavy Kakapo'. Do this ONCE, then store it.
const g = genome(nameHash(nickname));
const svg = render(g, { size: 36 });               // '<svg ...>...</svg>'
```

**The nickname is the seed.** This is the one canonical way to give an agent its Block Buddy. It's
how blockbuddies.io, the published images and the on-chain tokens find a buddy, so an agent drawn
this way matches all three.

- **Store the nickname the first time** and seed from the stored name from then on. A later change
  to your ids, or to which id you pass, then never changes anyone's face. Changing the nickname is
  "pick a different buddy": do it on purpose, and tell the person their face will change.
- **Keep the agent id out of image URLs.** The nickname's hash is public by design; an agent id
  may not be.
- `assignNicknames(ids)` names a team in creation order and gives a clash a suffix ("Heavy Kakapo II";
  see `withSuffix`, `parseSuffix`). `normalize` and `display` are the canonical forms of a name.
- `hashFromId(str)` is a low-level helper: sha256 of any string, as a `0x…` hash. `genome(hashFromId(agentId))`
  draws *a* buddy, but not that agent's Block Buddy: it won't match the site, the images or a minted
  token. Use it for samples and tests, never as an agent's face.

The SVG is self-contained (no external fonts or images) and carries an `aria-label` describing the buddy.

Status modes:

```js
render(g, { size: 36, state: 'working' });   // idle | thinking | working | speaking | needs-you | error | offline
render(g, { size: 36, mood: 'glad' });        // glad | curious | sheepish
render(g, { size: 96, art: true });           // full poster art (print, paper, mount)
```

## Entry points

| Import | What |
| --- | --- |
| `blockbuddies` | genome, render and mouth (not the toy or names) |
| `blockbuddies/genome` | `genome(hash, { variant })`, `hashFromId(id)`, `traits(g)`, `traitLine(g)`, `sha256Hex`, colour helpers (`css`, `contrast`, `deltaE`), `GENOME_VERSION` |
| `blockbuddies/render` | `render(g, opts)` → SVG string, `draw(ctx, g, opts)` → canvas, `frame`, `pose`, `stillOptions(mode)`, `resolveExpression`, `behaviour(g)`, `STATES`, `MOODS`, `EVENTS`, `MODES`, `CROPS`, `RENDERER_VERSION` |
| `blockbuddies/mouth` | the speaking mouth and its seeded sequencer (`mouthStyle`, `sequence`, `MOUTH_VERSION`) |
| `blockbuddies/names` | the frozen v1 names: `nicknameForId(id)`, `nameHash(name)`, `assignNicknames(ids)`, `normalize`, `display`, `isGenerated`, `parseSuffix`, `withSuffix`, `NAMES_VERSION`, `NAME_PREFIX` |
| `blockbuddies/toy` | the interactive toy: `createToy`, `createWall`, `initToy`, `react`, `ariaLabel`, plus the life clock (`createLife`, `lifeAt`, `LIFE_VERSION`) |

`render(g, opts)` options: `size` (px, default 36; under 24 draws the mini face crop),
`scheme` (`'light'` | `'dark'`: the page behind it; the tile itself looks the same on both, scheme sets the backdrop and the art margin), `state`, `mood`, `event` (`'celebrate'`), `crop`
(`'tile'` | `'pad'` | `'bleed'`), `t` and `motion` (`'full'` | `'active-only'` | `'still'`)
for animation frames, `speech` (`{ seed, text, ms }`, `ms` up to 600,000) for lip sync, `art`, `caption`.

**Pass `render` only objects made by `genome()`.** To draw someone else's buddy, take its hash and call
`genome(hash)` yourself. Never pass on a genome object you were sent.

The header comment of each file in `src/` documents the full API.

## The freeze rule (forks, read this)

Genome v1 and the v1 name lists are frozen. Buddies already exist on chain and in people's
avatars, keyed by `nameHash = sha256("blockbuddies/name/v1:" + name)`.

**If your fork changes the genome (any feature, table or stream label) or the name lists,
it MUST change the `blockbuddies/name/v1:` prefix** (for example `yourproject/name/v1:`), so
your buddies can never be mistaken for, or collide with, real Block Buddies. The tests pin
the fingerprints (`51b3fc646a663b5d` for features, plus render and speaking fingerprints);
if one moves, you changed v1.

The prefix only protects names. `nameHash` hashes `blockbuddies/name/v1:` plus the name, so a fork
that changes the prefix can never land on a real buddy. Seeding from a raw id has no such
separation: `hashFromId` adds no prefix, so it draws from the same space as real buddies, and a
fork's id-seeded buddy can come out identical to a real Block Buddy. **A fork that seeds from ids
MUST hash them with its own prefix** (for example `sha256("yourproject/id/v1:" + id)`), never
with `hashFromId`.

## Tests

```sh
npm test            # render + genome, mouth, toy, names, avatar.json (about 6 minutes; the mouth sweep uses worker threads)
npm run test:names  # names only, plus a check against the live site's outputs (~10 s)
npm run test:toy    # toy only (~15 s)
npm run check       # no install scripts, zero runtime deps, only src/, avatar.json and the docs ship
npm run smoke       # render one buddy through the public entry points
```

`test/` holds the frozen older renderers (1.8.0, 1.8.2, 1.10.1) and a few published
`/r/1.9.0` index files, so byte-identity against past releases is checked on every run. None
of it ships in the package.

## Security and releases

- Zero runtime dependencies and no install scripts (`preinstall`, `install`, `postinstall`,
  `prepare`, ...). CI fails if either appears, or if the packed file list changes.
- Every release is published by hand, with npm two-factor auth, from a tarball that was checked
  against the commit. There is no provenance yet. Pin the exact version and check its integrity in
  your lockfile.
- `render()` escapes text options (`token`, `caption.title`, `caption.subline`) and reads `size` as a
  number. `caption.mark` is different: it is put into the output as SVG and only partly cleaned, so
  never pass untrusted SVG as `caption.mark`.

---

Block Buddies is a 144 Studio × Dorian Collier project. https://blockbuddies.io
