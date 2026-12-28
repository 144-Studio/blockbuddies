// Reading a built site: its files, its pages and their addresses, and the tags in a page's head.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
export const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#(?:39|x27);/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
export const attrs = (tag) => Object.fromEntries([...tag.matchAll(/\s([a-z:-]+)="([^"]*)"/gi)].map((m) => [m[1].toLowerCase(), decode(m[2])]));

/** Every file under `dir`, as an address: `/docs.html`. */
export function files(dir, at = '/') {
  return readdirSync(join(dir, at), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? files(dir, `${at}${e.name}/`) : [at + e.name])).sort(byName);
}

// The host drops `.html` and `/index` (cleanUrls), and serves api/name.mjs at /api/name.
export const address = (file) => file.replace(/^(\/api\/[^/]+)\.mjs$/, '$1').replace(/\.html$/, '').replace(/\/index$/, '') || '/';

/** Every page: address to HTML. The 404 page has no address of its own. */
export const pages = (dist) => new Map(files(dist).filter((f) => f.endsWith('.html') && f !== '/404.html')
  .map((f) => [address(f), readFileSync(join(dist, f), 'utf8')]));

export const idsIn = (html) => new Set([...html.matchAll(/<[a-z][^>]*?\sid="([^"]+)"/gi)].map((m) => decode(m[1])));

/** What search engines and link previews read. */
export function readTags(html) {
  const head = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(html)?.[1] ?? '';
  const meta = {};
  for (const m of [...head.matchAll(/<meta\b[^>]*>/gi)].map((x) => attrs(x[0]))) {
    const name = m.name ?? m.property;
    if (name) (meta[name] ??= []).push(m.content?.trim() ?? '');
  }
  return {
    lang: attrs(/<html\b[^>]*>/i.exec(html)?.[0] ?? '').lang ?? '',
    title: [...head.matchAll(/<title>([\s\S]*?)<\/title>/gi)].map((m) => decode(m[1]).trim()),
    canonical: [...head.matchAll(/<link\b[^>]*>/gi)].map((m) => attrs(m[0])).filter((l) => l.rel === 'canonical').map((l) => l.href),
    meta,
    data: [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)].map((m) => m[1]),
    h1: (html.match(/<h1[\s>]/gi) ?? []).length,
  };
}
