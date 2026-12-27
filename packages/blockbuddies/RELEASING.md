# Releasing blockbuddies

Releases are published by hand, with npm two-factor auth, from a tarball that was checked against
the commit it was built from.

## Prepare a release

Run these steps in `packages/blockbuddies`.

1. Change the package version in `package.json`, `avatar.json` (`upstream.version`) and `README.md` (the install
   command and the text under it).
   - **If a maintainer approved a change to the drawing,** also change `RENDERER_VERSION`, and its copies in `README.md`,
     `avatar.json` and the `package.json` description. Then re-pin the renderer's fingerprints in `test/`.
   - **Never re-pin a genome or name fingerprint.** Those are frozen. If one moves, something is wrong.
2. If a file in `src/` or `TRADEMARKS.md` changed, update its sha384 in `avatar.json`
   (`test/avatar.test.mjs` prints the new value).
3. Run the checks:
   ```sh
   npm test
   npm run check
   npm run smoke
   ```
4. Open a pull request to `main` and merge it once CI is green.

## Build and compare the tarball

From the repo root, make a clean worktree of the merge commit and build there:

```sh
git worktree add --detach ../block-buddies-release/X.Y.Z <merge commit>
cd ../block-buddies-release/X.Y.Z/packages/blockbuddies
git status --short          # must print nothing
npm pack --ignore-scripts   # -> blockbuddies-X.Y.Z.tgz
shasum -a 256 blockbuddies-X.Y.Z.tgz
```

`npm pack` gives the same bytes for the same commit, so anyone can repeat this and compare the
sha256. The tarball is published only if the two match, and it is the checked file that is
published, not the folder. Afterwards `npm view blockbuddies@X.Y.Z dist.integrity` must equal the
integrity of that file.

Remove the worktree with `git worktree remove ../block-buddies-release/X.Y.Z`, from the main checkout.

## After it's on npm

The site names the version in its install commands: `docs.html`, `agents.html` and `llms.txt` in `apps/site/public`, and
`docs.html` and `agents.html` in `apps/site/next/content`. Change them in the next site release.

## Name lists

The v1 name lists ship as `src/names.js` (`blockbuddies/names`, since 1.11.0). They are frozen: any
change to the lists, their order, the pair filter or the `nickname` label renames agents. Forks that
change them MUST change the `blockbuddies/name/v1:` prefix (see the README).
