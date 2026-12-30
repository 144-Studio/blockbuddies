// node bundle.mjs   → .deploy (gitignored), the whole upload: api/name.mjs, claim.mjs and link.mjs, and vercel.json. Run it
// from this folder: the bundles record module paths relative to where it runs. It fails unless the three files are the ones
// in approved.sha256.
// Each route becomes ONE self-contained ES module (viem, @noble/curves, lib/, fn-card's name filter and names v1 inlined), so the
// host needs no package.json, no install and no build step.
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { uploadProblems } from './upload.mjs';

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
cpSync(join(here, 'vercel.json'), join(here, '.deploy/vercel.json'));
const problems = uploadProblems(join(here, '.deploy'), readFileSync(join(here, 'approved.sha256'), 'utf8'), join(here, 'vercel.json'));
if (problems.length) { console.error(`not the approved claim service:\n${problems.join('\n')}`); process.exitCode = 1; }
