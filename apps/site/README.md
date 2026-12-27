# Site

`public/` is the site as it is served: v1.8.5, plus any changes waiting for the next deploy. Edit the files there directly.

```sh
npm ci --ignore-scripts --prefix apps/claim-api   # once
node apps/site/build.mjs --changed                # writes apps/site/dist
```

The build copies `public/`, bundles the claim service into `dist/api/`, and compares every file with
`v1.8.5.sha256`. `--changed` lists what differs, and fails only if a published image changed or is missing. Without it,
any difference fails.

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
