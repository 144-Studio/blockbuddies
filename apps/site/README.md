# Site

`public/` is the site as it is served: v1.8.4, plus any changes waiting for the next deploy. Edit the files there directly.

```sh
npm ci --ignore-scripts --prefix apps/claim-api   # once
node apps/site/build.mjs --changed                # writes apps/site/dist
```

The build copies `public/`, bundles the claim service into `dist/api/`, and compares every file with
`v1.8.4.sha256`. `--changed` lists what differs, and fails only if a published image changed or is missing. Without it,
any difference fails.

- `public/r/` holds published image files at permanent addresses. Never change or remove one.
  `public/r/PUBLISHED.json` lists them.
- `public/vendor/` is the copy of the renderer, names and exporters that the pages load.
- `public/vercel.json` holds the headers, redirects and function limits.
