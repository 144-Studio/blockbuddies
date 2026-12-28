# 1. Build the documentation pages with Next.js and Fumadocs

- **Status:** accepted. Narrowed from the whole site to the documentation pages
- **Date:** 2026-12-25, updated 2026-12-26

## Why

The site is 323 finished HTML pages with no shared source. Changing a header or a snippet means patching every page.
The docs have no search or navigation of their own.

The move must not break these:

- Every address, redirect and in-page link keeps working. Images in `/r/` are permanent.
- Inline scripts that the site did not publish never run.
- The claim flow, where people connect a wallet, keeps today's security policy.
- The text is readable without JavaScript.

## Options

| Option | Security policy | Search and navigation |
|---|---|---|
| 1. Keep patching finished pages | No change | None |
| 2. A template script of our own | No change | Written by hand |
| 3. Next.js and Fumadocs for the documentation pages only | Looser on 22 pages | Included |
| 4. Next.js for every page | Looser on every page, including the claim flow | Included |

With stable settings, a static Next.js page contains inline scripts, which today's policy blocks. Fumadocs' ready-made
interface also needs inline style attributes. [Avatar Spec](https://avatarspec.org), a site with the same setup, measured
both in a real browser.

## Decision

Use option 3: stable Next.js, exported as static files, with Fumadocs' ready-made interface, for `/docs`, `/agents`,
`/setup` and the 19 platform guides.

The home page, `/buddy`, the buddy pages, the 404 page, the claim service and all other files stay as they are, with
today's policy. Links from the new pages to those pages always load the page in full, so the new pages' policy never
carries over to them.

On the 22 pages, the policy changes in two ways:

- `script-src` stays `'self'`, plus the hash of each inline script on that page. `'unsafe-inline'` is not allowed for
  scripts.
- `style-src` stays `'self'`, plus the hash of the page's style block. `style-src-attr 'unsafe-inline'` allows inline
  style attributes.

The build takes the hashes from the finished HTML. It fails if an inline script or style block has no matching hash.
Any address without a rule of its own gets today's policy.

## What it costs

- An injected `style` attribute would take effect on those 22 pages. An injected script or style block would still be
  blocked.
- Those pages get heavier. Avatar Spec measured about 240 KB of extra compressed scripts.
- The site gains dependencies and a real build step, with its own lockfile.
- Two builders produce the site, and their headers and footers must be kept alike.
- The buddy pages still have no shared source. A template script can fix that later without changing their policy.

**Reconsider if** Next.js can export pages without inline scripts using stable settings, or Fumadocs stops needing
inline style attributes.

The steps are in [the migration plan](../site-migration.md).
