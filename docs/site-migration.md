# Site migration plan

**Goal:** the same site at the same addresses, built with Next.js and Fumadocs. **Not started.** The live site stays on
the static files in `apps/site/public` until step 5.

## What must not change

| Today | Rule |
|---|---|
| Page addresses, with no `.html` and no trailing slash | Same address, same status code |
| 298 buddy pages at `/b/<name>` | Same address, title, share image and structured data. The `.png` beside each page stays too |
| Setup guides at `/setup/<name>`, and their agent versions at `/setup/<name>.md` | Both stay. The `.md` files stay byte-identical |
| Images in `/r/`, share cards in `/og/` | Served as plain files, byte-identical, with the same headers |
| `/api/name`, `/api/claim`, `/api/link` | Same built files, same limits |
| 614 redirects and 11 header rules in `vercel.json` | Same results |
| `llms.txt`, `sitemap.xml`, `robots.txt`, icons | Same addresses |

## Decide first: scripts and the security policy

The site allows scripts only from its own files (`script-src 'self'`). Next.js puts inline scripts in static pages, which
that policy blocks. Per-request nonces would mean giving up static pages. Next.js has an experimental integrity (SRI)
option for script files, but its own inline scripts still need an answer.

So step 1 is a small test, not a page. Try, in this order:

1. Static pages with the inline scripts allowed by hash
2. Next.js's experimental options for avoiding inline scripts

The policy blocks inline styles as well (`style-src 'self'`), so check those in the same test. Don't add
`'unsafe-inline'` for scripts. If neither works, stop and rethink before moving pages.

## Decide first: static export or not

A Next.js static export doesn't support redirects or headers in its own config. They'd have to stay in `vercel.json`,
where they are now. That's the smallest change, so start there.

## Steps

Each step is its own pull request, and the live site doesn't change until step 5.

1. **Test:** one plain page and one Fumadocs page, passing the current security policy in a real browser.
2. **Address check:** a script that takes every address in the sitemap, every redirect and a sample of `/r/`, and compares
   status, headers, title and share tags between the old and new builds. CI runs it.
3. **Docs and guides:** `/docs`, `/agents` and `/setup/*` in Fumadocs. Fumadocs can build its
   search index ahead of time, so search needs no server. Check it works under the security policy.
4. **Everything else:** home, `/buddy`, `/b/*` and the 404 page. The interactive code in `assets/` moves over as it is first;
   tidy it later. The renderer and names come from the npm package once the drawings are shown to be identical.
5. **Switch:** a preview, a design check and a security check, then a maintainer deploys. The old build stays ready to
   restore.

## Done means

- The address check finds no differences that weren't agreed.
- Pages work with a keyboard, with reduced motion, and in light and dark.
- Pages load at least as fast as today, measured on the home page and one buddy page.
