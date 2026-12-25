// node claim-api/bundle.mjs   → claim-api/.deploy/api/name.mjs + claim.mjs + link.mjs (gitignored)
// Each route becomes ONE self-contained ES module (viem, @noble/curves, lib/, fn-card's name filter and names v1 inlined), so the
// site's Vercel project needs no package.json, no install and no build step, the same as fn-card. Copy the three files
// into the site build's api/ folder next to card.mjs and add the vercel.json `functions` entries from README.md.
import { build } from 'esbuild';
import { mkdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const here = new URL('./', import.meta.url).pathname;
const out = join(here, '.deploy', 'api');
rmSync(join(here, '.deploy'), { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({
  entryPoints: [join(here, 'api/name.mjs'), join(here, 'api/claim.mjs'), join(here, 'api/link.mjs')],
  outdir: out, outExtension: { '.js': '.mjs' }, bundle: true, platform: 'node', format: 'esm', target: 'node20',
  legalComments: 'none', minify: false, logLevel: 'warning',
});
for (const f of ['name.mjs', 'claim.mjs', 'link.mjs']) console.log(`${join(out, f)}  ${(statSync(join(out, f)).size / 1024).toFixed(0)} KB`);
