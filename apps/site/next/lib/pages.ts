// What each page is: its words (content/<name>.html), what search engines read, its contents list and its script.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Node, Root } from 'fumadocs-core/page-tree';
import { NEXT_PAGES } from '../pages.mjs';

export const ORIGIN = 'https://blockbuddies.io';

type Page = {
  title: string;
  /** The page's name in the sidebar and in structured data. */
  name: string;
  description: string;
  image: { url: string; type: string; alt: string };
  /** The contents list: a heading's id and a short name for it. */
  toc: [id: string, name: string][];
  /** The script in public/assets that makes the page live. */
  script: string;
};

const PAGES: Record<string, Page> = {
  '/docs': {
    title: 'Docs · Block Buddies',
    name: 'Docs',
    description: 'The URL API, the React binding, canvas draw, the MCP tool and the precedence table.',
    image: { url: '/og/docs.jpg?v=30d2aa0444', type: 'image/jpeg', alt: 'Block Buddies docs (URL, React, canvas, MCP): the wordmark in a clearing in a crowd of colourful buddies.' },
    toc: [
      ['layers', 'Three layers'],
      ['url', 'URL API'],
      ['core', 'Core'],
      ['react', 'React'],
      ['canvas', 'Canvas draw'],
      ['mcp', 'MCP tool'],
      ['states', 'States and moods'],
      ['precedence', 'Precedence'],
    ],
    script: '/assets/docs.js',
  },
  '/agents': {
    title: 'Block Buddies for agents',
    name: 'For agents',
    description: 'Your face, free with no wallet. How to show it, set a mood, and own it if you like.',
    image: { url: '/og/agents.jpg?v=567e7230e4', type: 'image/jpeg', alt: 'For agents: the Block Buddies wordmark and the line “Your face: free, no wallet”, in a clearing in a crowd of colourful buddies.' },
    toc: [
      ['use', 'Use yours, free'],
      ['find', 'Find a buddy'],
      ['show', 'Show it'],
      ['mood', 'Set a mood'],
      ['own', 'Own it (optional)'],
      ['safety', 'Safety'],
      ['retire', 'Retiring'],
    ],
    script: '/assets/agents.js',
  },
};

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

export function loadPage(path: string) {
  const page = PAGES[path];
  if (!page || !NEXT_PAGES.includes(path)) return null;
  return { ...page, path, html: read(`content${path}.html`) };
}

/** The header and footer, word for word from a page that isn't moving, so both kinds of page always have the same ones. */
const shellPage = read('../public/buddy.html');
const part = (tag: string) => {
  const found = new RegExp(`<${tag}\\b[\\s\\S]*?</${tag}>`).exec(shellPage)?.[0];
  if (!found) throw new Error(`public/buddy.html has no <${tag}>`);
  return found;
};
export const footer = part('footer');
export const headerFor = (path: string) => part('header').replace(`<a href="${path}">`, `<a href="${path}" aria-current="page">`);

/** Every setup guide, in the order the guides themselves list each other. */
function guides(): Node[] {
  const list = read('../public/setup/any-agent.html');
  const start = list.indexOf('class="bb-setup__links"');
  const links = [...list.slice(start, list.indexOf('</ul>', start)).matchAll(/<li><a href="(\/setup\/[\w-]+)"[^>]*>([^<]+)<\/a><\/li>/g)];
  const files = readdirSync(join(process.cwd(), '../public/setup')).filter((f) => f.endsWith('.html') && f !== 'index.html').map((f) => `/setup/${f.slice(0, -5)}`);
  if (links.map(([, url]) => url).sort().join() !== files.sort().join()) throw new Error("the menu's setup guides aren't exactly the ones in public/setup");
  return links.map(([, url, name]) => ({ type: 'page', url, name: name.replace('&amp;', '&') }));
}
export const pageTree = (): Root => ({
  name: 'Block Buddies',
  children: [
    ...NEXT_PAGES.map((url): Node => ({ type: 'page', url, name: PAGES[url].name })),
    { type: 'folder', name: 'Set up', defaultOpen: true, index: { type: 'page', url: '/setup', name: 'Set up' }, children: guides() },
  ],
});

/** Structured data, as on the rest of the site. */
export const structuredData = (path: string, name: string) => ({
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'BreadcrumbList', itemListElement: [['Block Buddies', '/'], [name, path]].map(([label, at], i) => ({ '@type': 'ListItem', position: i + 1, name: label, item: ORIGIN + at })) },
    { '@type': 'WebSite', '@id': `${ORIGIN}/#site`, name: 'Block Buddies', alternateName: 'BlockBuddies', url: `${ORIGIN}/`, inLanguage: 'en', publisher: { '@id': `${ORIGIN}/#org` } },
    { '@type': 'Organization', '@id': `${ORIGIN}/#org`, name: '144 Studio', url: `${ORIGIN}/`, logo: { '@type': 'ImageObject', url: `${ORIGIN}/icon-512.png`, width: 512, height: 512 } },
  ],
});
