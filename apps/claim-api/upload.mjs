// What a deploy of the claim service may hold: the three built files, as approved, and its settings.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const sha256 = file => createHash('sha256').update(readFileSync(file)).digest('hex');

/** Every way the folder `dir` differs from the files in `list` (lines of `<sha256>  <file>`) plus `settings`. */
export function uploadProblems(dir, list, settings) {
  const want = new Map(list.trim().split('\n').map(l => [l.slice(66), l.slice(0, 64)]));
  want.set('vercel.json', sha256(settings));
  const got = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => !e.isDirectory())
    .map(e => join(e.parentPath, e.name).slice(join(dir, '/').length));
  return [
    ...[...want.keys()].filter(f => !got.includes(f)).map(f => `missing: ${f}`),
    ...got.filter(f => !want.has(f)).map(f => `not expected: ${f}`),
    ...got.filter(f => want.has(f) && want.get(f) !== sha256(join(dir, f))).map(f => `not the approved file: ${f}`),
  ];
}
