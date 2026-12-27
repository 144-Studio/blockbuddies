// Compares the built pages with today's, in public/: the words and markup character for character, the contents list, the
// header and footer, and what search engines read. While both versions exist, they must say the same thing.
//   npm run build && node compare.mjs
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOCS } from '../checks/config.mjs';
import { decode, pages, readTags } from '../checks/pages.mjs';
import { compareTags } from '../checks/seo.mjs';
import { NEXT_PAGES } from './pages.mjs';

const first = (html, pattern) => pattern.exec(html)?.[0] ?? '';
const plain = (text) => decode(text.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();

/** Every way a new page says something other than today's. */
export function differences(path, today, now) {
  const problems = [];
  const words = (/<article>([\s\S]*?)<\/article>/.exec(today) ?? /<main\b[^>]*>([\s\S]*?)<\/main>/.exec(today))?.[1].trim();
  if (!words) return [`${path}: today's page has no <article> or <main>`];
  if (now.split(words).length !== 2) problems.push(`${path}: the words or markup aren't today's`);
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
  const now = (p) => { const file = join(import.meta.dirname, 'out', `${p}.html`); return existsSync(file) ? readFileSync(file, 'utf8') : ''; };
  const today = new Map([...pages(join(import.meta.dirname, '../public'))].filter(([p]) => DOCS(p)));
  const problems = [
    ...[...today.keys()].filter((p) => !NEXT_PAGES.includes(p)).map((p) => `${p}: not in pages.mjs`),
    ...NEXT_PAGES.flatMap((p) => differences(p, today.get(p) ?? '', now(p))),
  ];
  for (const p of problems) console.error(`  ${p}`);
  console.log(problems.length ? `compare: ${problems.length} difference(s)` : `compare: ${NEXT_PAGES.length} page(s) say the same as today's`);
  process.exitCode = problems.length ? 1 : 0;
}
