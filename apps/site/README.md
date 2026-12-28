# Site

`public/` is the site as it is served, plus any changes waiting for the next deploy. Edit the files there directly. The 22
documentation pages are the exception: they're built from `next/` (below).

```sh
npm ci --ignore-scripts --prefix apps/claim-api   # once
npm ci --ignore-scripts --prefix apps/site/next   # once
node apps/site/build.mjs --changed                # writes apps/site/dist
```

The build copies `public/`, bundles the claim service into `dist/api/`, puts in the documentation pages, and compares
every file with `v1.8.5.sha256`. `--changed` lists what differs, and fails only if a published image or a claim API bundle
changed or is missing, if `api/` holds anything else, or if `r/PUBLISHED.json` isn't an exact list of the
images. Without it, any difference fails. The list includes everything changed since v1.8.5, live or not, so read it for
files you didn't mean to change.

A claim release updates the bundle lines in `v1.8.5.sha256` in the same pull request. CI can't tell a planned change there
from a mistake, so any pull request that touches those lines needs approval from the claim service's maintainer and a
security review before it merges.

- `public/r/` holds published image files at permanent addresses. Never change or remove one.
  `public/r/PUBLISHED.json` lists them.
- `public/vendor/` is the copy of the renderer, names and exporters that the pages load.
- `public/vercel.json` holds the headers, redirects and function limits.

## Checks

`checks/` makes sure that a change to the site doesn't break what people already use. CI runs all of it. After a build:

```sh
node --test apps/site/checks/checks.test.mjs       # the checks' own tests
node apps/site/checks/addresses.mjs                # every published page, in-page link, file and redirect still works
node apps/site/checks/seo.mjs                      # titles, share tags and the sitemap
npm ci --ignore-scripts --prefix apps/site/checks  # once
node apps/site/checks/a11y.mjs                     # axe-core in your own Chrome, in light and dark
```

- **Added a page?** Run `addresses.mjs update` to save its address. The list never drops an entry by itself.
- **Changed a documentation page's title or tags on purpose?** Run `seo.mjs update`.
- **`addresses.mjs live <origin>`** checks the same list against a running site.
- **`addresses.mjs compare <build> <build>`** lists every file that differs between two builds.
- **Accessibility exceptions** are in `checks/config.mjs`: single elements that axe-core is wrong about, each with the reason. Fix real problems instead of listing them.

## The documentation pages in Next.js

`next/` builds the 22 documentation pages with Next.js and Fumadocs, as plain files. They replace the
old copies in `public/` when the site is built. [The plan](../../docs/site-migration.md) has the steps.

```sh
npm ci --ignore-scripts --prefix apps/site/next    # its own package.json and lockfile
npm test --prefix apps/site/next
npm run build --prefix apps/site/next              # writes apps/site/next/out and checks it
npm run compare --prefix apps/site/next            # the new pages say the same as the old copies
```

- **`pages.mjs` lists the pages.** The build fails if it makes any other page, or misses one.
- **`content/` holds each page's words,** as the same HTML as in `public/`, and `content/pages.json` its title, description,
  contents list and scripts. Until the old copies in `public/` are removed, change both, or the comparison fails.
- **The header and footer come from `public/buddy.html`,** so there's one copy of them.
- **`join.mjs` puts the pages into the built site,** in `joined/`, with a security policy for each page: a hash for every
  inline script and style block, and one rule per address. It stops if anything else on the site would change.
- **`NEXT_LIVE` in `pages.mjs` publishes them.** It's on, so `build.mjs` builds and joins the pages itself, and the pages,
  their hashes and `vercel.json` always come from one build. Deploy that `dist/` as it is.
- **Links are always plain** (`components/link.tsx`), so every page loads in full, with its own security policy.
- **Package versions are exact.** Use versions that are at least a week old, unless one fixes a security problem.
