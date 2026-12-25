// Block Buddies names: builds and checks the frozen word lists.
//   node build-lists.mjs     check lists/a.txt and lists/b.txt and re-embed them in names.js
// The lists were curated by hand from about 1,150 candidates each, filtered by rules.mjs,
// trimmed to 1,024 by dropping the most obscure words, then sorted.
// After the freeze (names v1, FROZEN 2026-10-21) the .txt files are the source of truth and never
// change: a bad pair found later goes in OVERRIDES in names.js, never a list edit.
import fs from 'node:fs';
import { WORD_RE, syllables, SYLLABLE_3, blockedBy, MADE_UP_NAMES, NAME_EXCEPTIONS } from './rules.mjs';

const here = new URL('.', import.meta.url);
const read = f => fs.readFileSync(new URL(f, here), 'utf8');
const words = t => t.split(/\s+/).filter(Boolean);
export const SIZE = 1024;

// `names` is the set of given names list B must avoid. The default is a made-up test set (rules.mjs).
export function problems(A, B, names = MADE_UP_NAMES) {
  const out = [];
  const check = (L, name, maxSyl) => {
    if (new Set(L).size !== L.length) out.push(`${name}: duplicates`);
    for (const w of L) {
      if (!WORD_RE.test(w)) out.push(`${name}: "${w}" fails length/charset`);
      const b = blockedBy(w); if (b) out.push(`${name}: "${w}" is blocked (${b})`);
      if (syllables(w) > maxSyl || (maxSyl === 2 && SYLLABLE_3.has(w))) out.push(`${name}: "${w}" has too many syllables`);
    }
  };
  check(A, 'A', 2); check(B, 'B', 3);
  const sb = new Set(B);
  for (const w of A) if (sb.has(w)) out.push(`"${w}" is in both lists`);
  for (const w of B) if (names.has(w) && !NAME_EXCEPTIONS.has(w)) out.push(`B: "${w}" is a given name`);
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const A = words(read('lists/a.txt')), B = words(read('lists/b.txt'));
  const p = problems(A, B);
  if (p.length) { console.error(p.join('\n')); process.exit(1); }
  if (A.length !== SIZE || B.length !== SIZE) { console.error('wrong size'); process.exit(1); }
  const src = read('names.js');
  const embed = (s, tag, L) => s.replace(new RegExp(`(/\\*${tag}\\*/')[a-z ]*('/\\*/${tag}\\*/)`), `$1${L.join(' ')}$2`);
  const next = embed(embed(src, 'A', A), 'B', B);
  if (next !== src) { fs.writeFileSync(new URL('names.js', here), next); console.log('embedded lists in names.js'); }
  console.log(`ok: A ${A.length}, B ${B.length}, ${A.length * B.length} pairs before the pair filter`);
}
