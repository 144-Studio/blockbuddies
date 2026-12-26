// Checks what search engines and link previews read: titles, descriptions, canonical and social tags, the sitemap.
//
//   node apps/site/checks/seo.mjs           check apps/site/dist
//   node apps/site/checks/seo.mjs update    save the documentation pages' tags, after a change you meant to make
//
// docs-tags.json holds the documentation pages' tags as they are now, so an accidental change fails.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode, pages, readTags } from './pages.mjs';

/** The saved form of every page `docs` accepts. */
export const docsTags = (dist, docs) => Object.fromEntries([...pages(dist)].filter(([p]) => docs(p)).map(([p, html]) => {
  const { h1, ...tags } = readTags(html);
  return [p, { ...tags, data: tags.data.map((d) => JSON.parse(d)) }];
}));

export function checkSeo(dist, { origin, unlisted = [], listedFiles = [] }) {
  const problems = [];
  const titles = new Map();
  const all = pages(dist);
  const text = (p) => (existsSync(join(dist, p)) ? readFileSync(join(dist, p), 'utf8') : '');
  for (const [path, html] of all) {
    const { lang, title, canonical, meta, data, h1 } = readTags(html);
    const say = (t) => problems.push(`${path}: ${t}`);
    const url = origin + path;
    if (!lang) say('no lang on <html>');
    if (title.length !== 1 || !title[0]) say('needs exactly one <title>');
    else if (titles.has(title[0])) say(`same <title> as ${titles.get(title[0])}`);
    else titles.set(title[0], path);
    if (h1 !== 1) say(`${h1} <h1> headings, not one`);
    if (canonical.length !== 1 || canonical[0] !== url) say(`canonical link is not ${url}`);
    for (const name of ['description', 'og:title', 'og:description', 'og:type', 'og:site_name', 'og:image:alt', 'twitter:card']) {
      if (meta[name]?.length !== 1 || !meta[name][0]) say(`needs exactly one ${name}`);
    }
    if (meta['og:url']?.length !== 1 || meta['og:url'][0] !== url) say(`og:url is not ${url}`);
    for (const name of ['og:image', 'twitter:image']) {
      const image = meta[name]?.[0]?.split('?')[0];
      if (!image?.startsWith(`${origin}/`) || !existsSync(join(dist, image.slice(origin.length)))) say(`${name} is not a file this site serves`);
    }
    if (/noindex/i.test(meta.robots?.join() ?? '')) say('asks search engines not to list it');
    for (const d of data) try { JSON.parse(d); } catch { say('structured data is not valid JSON'); }
  }
  if (!/noindex/i.test(readTags(text('404.html')).meta.robots?.join() ?? '')) problems.push('404.html: should ask search engines not to list it');
  const listed = [...text('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => decode(m[1]));
  const wanted = [...[...all.keys()].filter((p) => !unlisted.includes(p)), ...listedFiles].map((p) => origin + p);
  for (const u of wanted) if (!listed.includes(u)) problems.push(`sitemap.xml: ${u} is missing`);
  for (const u of listed) if (!wanted.includes(u)) problems.push(`sitemap.xml: ${u} should not be there`);
  if (!text('robots.txt').includes(`Sitemap: ${origin}/sitemap.xml`)) problems.push('robots.txt: does not name the sitemap');
  return problems;
}

/** Every tag that differs from the saved ones. */
export function compareTags(saved, now) {
  const problems = [];
  const flat = ({ meta, ...rest }) => ({ ...rest, ...meta });
  for (const p of new Set([...Object.keys(saved), ...Object.keys(now)])) {
    if (!now[p]) { problems.push(`${p}: tags are saved, but the page is gone`); continue; }
    if (!saved[p]) { problems.push(`${p}: tags are not saved yet`); continue; }
    const [a, b] = [flat(saved[p]), flat(now[p])];
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) problems.push(`${p}: ${k} changed`);
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { DOCS, LISTED_FILES, ORIGIN, UNLISTED } = await import('./config.mjs');
  const SAVED = fileURLToPath(new URL('./docs-tags.json', import.meta.url));
  const dist = fileURLToPath(new URL('../dist/', import.meta.url));
  const now = docsTags(dist, DOCS);
  if (process.argv[2] === 'update') {
    writeFileSync(SAVED, `${JSON.stringify(now, null, 1)}\n`);
    console.log(`seo: saved the tags of ${Object.keys(now).length} pages`);
  } else {
    const problems = [...checkSeo(dist, { origin: ORIGIN, unlisted: UNLISTED, listedFiles: LISTED_FILES }), ...compareTags(JSON.parse(readFileSync(SAVED, 'utf8')), now)];
    for (const p of problems) console.error(`  ${p}`);
    console.log(problems.length ? `seo: ${problems.length} problem(s). If you meant to change a documentation page's tags: node apps/site/checks/seo.mjs update` : 'seo: no problems');
    process.exitCode = problems.length ? 1 : 0;
  }
}
