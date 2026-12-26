// Builds the site into apps/site/dist: the static files in public/ plus the claim API bundles from ../claim-api.
//   npm ci --ignore-scripts --prefix apps/claim-api     (once)
//   node apps/site/build.mjs                            build, then compare every file with v1.8.4.sha256
//   node apps/site/build.mjs --changed                  build after an intended change: list differences, and fail only if a published
//                                                       image in r/ changed or went missing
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
for (const f of ['claim.mjs', 'link.mjs', 'name.mjs']) cpSync(join(api, '.deploy/api', f), join(dist, 'api', f));

const walk = (dir, rel = '') => readdirSync(join(dir, rel), { withFileTypes: true })
  .flatMap(e => e.isDirectory() ? walk(dir, `${rel}${e.name}/`) : [rel + e.name]);
const want = new Map(readFileSync(join(here, 'v1.8.4.sha256'), 'utf8').trim().split('\n').map(l => [l.slice(66), l.slice(0, 64)]));
const got = new Map(walk(dist).map(f => [f, createHash('sha256').update(readFileSync(join(dist, f))).digest('hex')]));
const diff = [
  ...[...want].filter(([f]) => !got.has(f)).map(([f]) => `missing  ${f}`),
  ...[...got].filter(([f]) => !want.has(f)).map(([f]) => `added    ${f}`),
  ...[...got].filter(([f, h]) => want.has(f) && want.get(f) !== h).map(([f]) => `changed  ${f}`),
];
console.log(diff.length ? diff.join('\n') : `${got.size} files, all identical to v1.8.4`);
if (diff.length && !process.argv.includes('--changed')) process.exit(1);
// r/ is permanent. PUBLISHED.json is its list, which grows.
const broken = diff.filter(l => /^(missing|changed) +r\//.test(l) && !l.endsWith(' r/PUBLISHED.json'));
if (broken.length) { console.error(`published images must never change:\n${broken.join('\n')}`); process.exit(1); }
