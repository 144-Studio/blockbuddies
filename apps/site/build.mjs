// Builds the site into apps/site/dist: the static files in public/, the claim API bundles from ../claim-api, and
// the documentation pages from next/.
//   npm ci --ignore-scripts --prefix apps/claim-api     (once)
//   npm ci --ignore-scripts --prefix apps/site/next     (once)
//   node apps/site/build.mjs                            build, then compare every file with v1.8.5.sha256
//   node apps/site/build.mjs --changed                  build after an intended change: list differences, and fail only if a published
//                                                       image in r/ or a claim API bundle in api/ changed or went missing
// Both also fail if r/PUBLISHED.json isn't an exact list of the images, or if api/ holds anything but the three bundles.
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const here = fileURLToPath(new URL('./', import.meta.url));
const api = fileURLToPath(new URL('../claim-api/', import.meta.url));
const dist = join(here, 'dist');

rmSync(dist, { recursive: true, force: true });
cpSync(join(here, 'public'), dist, { recursive: true, filter: f => !f.endsWith('.DS_Store') });
// cwd matters: esbuild writes module paths relative to it into the bundles
execFileSync(process.execPath, ['bundle.mjs'], { cwd: api, stdio: 'inherit' });
mkdirSync(join(dist, 'api'), { recursive: true });
const API = ['claim.mjs', 'link.mjs', 'name.mjs'];
for (const f of API) cpSync(join(api, '.deploy/api', f), join(dist, 'api', f));

// The documentation pages from Next.js: built here, so the pages, their hashes and vercel.json are one build. --without-next
// leaves them out, for the checks that join them step by step.
if (!process.argv.includes('--without-next')) {
  const next = join(here, 'next');
  rmSync(join(next, 'out'), { recursive: true, force: true });
  execFileSync('npm', ['run', 'build'], { cwd: next, stdio: 'inherit' });
  const { report } = await import('./join.mjs');
  if (!report(dist, join(next, 'out'), dist)) process.exit(1);
}

const walk = (dir, rel = '') => readdirSync(join(dir, rel), { withFileTypes: true })
  .flatMap(e => e.isDirectory() ? walk(dir, `${rel}${e.name}/`) : [rel + e.name]);
const want = new Map(readFileSync(join(here, 'v1.8.5.sha256'), 'utf8').trim().split('\n').map(l => [l.slice(66), l.slice(0, 64)]));
const got = new Map(walk(dist).map(f => [f, createHash('sha256').update(readFileSync(join(dist, f))).digest('hex')]));
const diff = [
  ...[...want].filter(([f]) => !got.has(f)).map(([f]) => `missing  ${f}`),
  ...[...got].filter(([f]) => !want.has(f)).map(([f]) => `added    ${f}`),
  ...[...got].filter(([f, h]) => want.has(f) && want.get(f) !== h).map(([f]) => `changed  ${f}`),
];
console.log(diff.length ? diff.join('\n') : `${got.size} files, all identical to v1.8.5`);
if (diff.length && !process.argv.includes('--changed')) process.exit(1);

const fail = (why, lines) => { if (lines.length) { console.error(`${why}:\n${lines.join('\n')}`); process.exitCode = 1; } };
// r/ is permanent. PUBLISHED.json is its list, which grows with it: one entry per image, with the image's hash.
const LIST = 'r/PUBLISHED.json';
const lost = dir => diff.filter(l => /^(missing|changed) /.test(l) && l.slice(9).startsWith(dir) && l.slice(9) !== LIST);
fail('published images must never change', lost('r/'));
if (!got.has(LIST)) fail('the list of published images is gone', [LIST]);
else {
  const { files, versions } = JSON.parse(readFileSync(join(dist, LIST), 'utf8'));
  const images = [...got.keys()].filter(f => f.startsWith('r/') && f !== LIST).map(f => f.slice(2));
  fail(`${LIST} must list every published image with its hash`, [
    ...images.filter(f => !Object.hasOwn(files, f)).map(f => `not listed  ${f}`),
    ...images.filter(f => Object.hasOwn(files, f) && files[f] !== got.get(`r/${f}`)).map(f => `wrong hash  ${f}`),
    ...Object.keys(files).filter(f => !got.has(`r/${f}`)).map(f => `no file     ${f}`),
    ...[...new Set(images.map(f => f.split('/')[0]))].filter(v => !Object.hasOwn(versions, v)).map(v => `no version  ${v}`),
  ]);
}
// The claim service changes only in a planned release. That pull request also updates the bundles' lines in v1.8.5.sha256.
fail('the claim API bundles changed', lost('api/'));
fail(`api/ must hold exactly ${API.join(', ')}`, [...got.keys()].filter(f => /^api\//i.test(f) && !API.some(a => f === `api/${a}`)));
