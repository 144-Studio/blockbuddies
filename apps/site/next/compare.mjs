// Compares the built pages with today's, in public/: the words and markup character for character, the contents list, the
// header and footer, and what search engines read. While both versions exist, they must say the same thing.
//   npm run build && node compare.mjs
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode, readTags } from '../checks/pages.mjs';
import { compareTags } from '../checks/seo.mjs';
import { NEXT_PAGES } from './pages.mjs';

const first = (html, pattern) => pattern.exec(html)?.[0] ?? '';
const plain = (text) => decode(text.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();

/** Every way a new page says something other than today's. */
export function differences(path, today, now) {
  const problems = [];
  const article = /<article>([\s\S]*?)<\/article>/.exec(today)?.[1].trim();
  if (!article) return [`${path}: today's page has no <article>`];
  if (now.split(article).length !== 2) problems.push(`${path}: the words or markup aren't today's`);
  for (const tag of ['header', 'footer']) {
    const part = first(today, new RegExp(`<${tag}\\b[\\s\\S]*?</${tag}>`));
    if (!part || !now.includes(part)) problems.push(`${path}: the ${tag} isn't today's`);
  }
  for (const [, id, name] of first(today, /<nav class="bb-toc"[\s\S]*?<\/nav>/).matchAll(/<a href="#([\w-]+)">([\s\S]*?)<\/a>/g)) {
    const links = [...now.matchAll(new RegExp(`<a\\b[^>]*href="#${id}"[^>]*>([\\s\\S]*?)</a>`, 'g'))].map((m) => plain(m[1]));
    if (!links.includes(plain(name))) problems.push(`${path}: the contents list has no "${plain(name)}"`);
  }
  const tags = (html) => { const { h1, ...rest } = readTags(html); return { [path]: { ...rest, data: rest.data.map((d) => JSON.parse(d)) } }; };
  return [...problems, ...compareTags(tags(today), tags(now))];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const read = (...at) => { const file = join(import.meta.dirname, ...at); return existsSync(file) ? readFileSync(file, 'utf8') : ''; };
  const problems = NEXT_PAGES.flatMap((p) => differences(p, read('../public', `${p}.html`), read('out', `${p}.html`)));
  for (const p of problems) console.error(`  ${p}`);
  console.log(problems.length ? `compare: ${problems.length} difference(s)` : `compare: ${NEXT_PAGES.length} page(s) say the same as today's`);
  process.exitCode = problems.length ? 1 : 0;
}
