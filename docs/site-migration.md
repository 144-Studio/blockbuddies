# Site migration plan

**Goal:** the documentation pages, at the same addresses, built with Next.js and Fumadocs. The claim pages stay as they
are, and the documentation pages gain the most: a shared source, navigation and search.

**Status:** done. The site has served all 22 pages from `apps/site/next` since December 28, 2026. The reasons
are in [the decision record](adr/0001-nextjs-and-fumadocs.md).

## What moves

| Pages | Built by | Security policy |
|---|---|---|
| `/docs`, `/agents`, `/setup` and the 19 guides at `/setup/<platform>` | Next.js | One per page (below) |
| Home, `/buddy`, the 298 buddy pages at `/b/<name>`, the 404 page | No change | No change |
| The claim service at `/api/name`, `/api/claim` and `/api/link` | No change | No change |
| Everything else: `/r/`, `/og/`, `/assets/`, `/vendor/`, `/setup/*.md`, `llms.txt`, icons | Copied as it is | No change |

One script, `apps/site/join.mjs`, joins the two sets of files when the site is built.

**Every link on a new page loads the next page in full.** Next.js can change pages without a reload, and the browser
would then keep the first page's policy. It also means that today's page scripts run as they do now. The build fails if
our code uses Next.js's own link component.

## What must not change

`apps/site/checks` holds the list and fails when something on it stops working. See [the site's README](../apps/site/README.md).

- **Addresses:** every page, with no `.html` and no trailing slash. Every file that people or agents fetch.
- **In-page targets**, such as `/docs#core` and `/agents#own`.
- **614 redirects.**
- **`/setup/<platform>?name=<name>`** opens the guide for that name.
- **`/setup/*.md`:** byte-identical, still sent as `text/markdown`.
- **`/r/`:** permanent and byte-identical, with the same headers.
- **Titles, descriptions, canonical links, share tags and structured data** on the 22 pages.

## Security policy on the 22 pages

- **Scripts:** `script-src 'self'`, plus a hash for each inline script on that page. Never `'unsafe-inline'`.
- **Styles:** `style-src 'self'`, plus the hash of the page's style block, and `style-src-attr 'unsafe-inline'`.

Each address gets exactly one policy, and an address without a rule of its own gets today's. The build takes the hashes
from the finished HTML, and fails on an inline script or style with no hash, or an `on…=` attribute.

**An address with an encoded letter**, such as `/doc%73`, gets the site's standard policy. That's stricter than the page's
own, so the page may not work fully there. Nothing links to such an address.

## Steps

Each step is its own pull request. The live site doesn't change before step 6.

1. **Baseline checks**, run on today's site: addresses, in-page targets, redirects, search tags and accessibility.
2. **The Next.js project** in its own folder, with its own lockfile and one plain page. Built in CI, not published.
3. **`/docs` and `/agents`:** same words, same live buddies.
4. **The 20 setup pages.**
5. **Joining and headers:** the joining script and the per-page policies, behind a setting that's off.
6. **The switch:** turn the setting on. A maintainer deploys.
7. **Clean-up:** remove the 22 old HTML files, once the live checks pass.

## Checks before the switch

| Check | Pass means |
|---|---|
| Addresses, in-page targets, redirects | Nothing missing, same destinations |
| Two builds, compared file by file | Every file outside the 22 pages is identical. `vercel.json` differs only in the policy rules |
| Text comparison | Same words on all 22 pages, apart from intended changes |
| Chromium, WebKit and Firefox, plus Safari by hand | No policy violations, in light and dark. The name field, downloads, search and in-page links work |
| Hostile text in `?name=` | It only ever shows as text |
| From a new page to a buddy page | The buddy page loads in full, under today's policy |
| JavaScript off | All text is readable |
| Preview | Each address sends exactly one policy, the right one |
| Search tags and accessibility | Same tags, no new problems |
| Reloading just after a jump to a section | The page stays at that section, as on the old pages. In both, Chrome can go back to the top if the reload starts in the same instant as the jump |
| The host's settings | Nothing adds code to our files, such as the host's own toolbar |
| Right after the deploy | Every script file served is the one that was built. If one isn't, go back |

## Going back

- **Fast:** restore the previous deployment.
- **Lasting:** until step 7, turn the setting off. After it, revert the pull request that caused the problem.

Go back if an address, redirect or in-page link breaks, a page reports a policy violation, a file outside the 22 pages
changes, or the claim flow behaves differently.
