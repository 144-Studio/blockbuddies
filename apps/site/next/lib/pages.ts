// What each page is. content/pages.json has the details (title, description, contents list, scripts), and content/<address>.html the words.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Node, Root } from 'fumadocs-core/page-tree';
import details from '../content/pages.json';
import { NEXT_PAGES } from '../pages.mjs';

export const ORIGIN = 'https://blockbuddies.io';

type Page = {
  /** The page's name in the menu. */
  name: string;
  title: string;
  description: string;
  image: { url: string; type: string; alt: string };
  /** Where the page sits, for search engines: names and addresses, from the home page down. */
  crumbs: string[][];
  /** The scripts in public/assets that make the page live. */
  scripts: string[];
  /** The contents list: a heading's id and a short name for it. Empty: the page has none. */
  toc: string[][];
};
const PAGES: Record<string, Page> = details;

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

export function loadPage(path: string) {
  return NEXT_PAGES.includes(path) ? { ...PAGES[path], path, html: read(`content${path}.html`) } : null;
}

/** The header and footer, word for word from a page that isn't moving, so both kinds of page always have the same ones. */
const shellPage = read('../public/buddy.html');
const part = (tag: string) => {
  const found = new RegExp(`<${tag}\\b[\\s\\S]*?</${tag}>`).exec(shellPage)?.[0];
  if (!found) throw new Error(`public/buddy.html has no <${tag}>`);
  return found;
};
export const header = part('header');
export const footer = part('footer');

/** The menu: every page, with the setup guides under "Set up", in the order of pages.mjs. */
const item = (url: string) => ({ type: 'page' as const, url, name: PAGES[url].name });
const isGuide = (path: string) => path.startsWith('/setup/');
export const pageTree = (): Root => ({
  name: 'Block Buddies',
  children: NEXT_PAGES.filter((p) => !isGuide(p)).map((p): Node => p === '/setup'
    ? { type: 'folder', name: PAGES[p].name, defaultOpen: true, index: item(p), children: NEXT_PAGES.filter(isGuide).map(item) }
    : item(p)),
});

/** Structured data, as on the rest of the site. */
export const structuredData = (crumbs: string[][]) => ({
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'BreadcrumbList', itemListElement: crumbs.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: ORIGIN + path })) },
    { '@type': 'WebSite', '@id': `${ORIGIN}/#site`, name: 'Block Buddies', alternateName: 'BlockBuddies', url: `${ORIGIN}/`, inLanguage: 'en', publisher: { '@id': `${ORIGIN}/#org` } },
    { '@type': 'Organization', '@id': `${ORIGIN}/#org`, name: '144 Studio', url: `${ORIGIN}/`, logo: { '@type': 'ImageObject', url: `${ORIGIN}/icon-512.png`, width: 512, height: 512 } },
  ],
});
