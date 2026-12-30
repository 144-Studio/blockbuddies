// The addresses the site has published, and the check that none of them stops working.
//
//   node apps/site/checks/addresses.mjs                    check apps/site/dist
//   node apps/site/checks/addresses.mjs update             add what the build serves to the list; nothing is dropped
//   node apps/site/checks/addresses.mjs live <origin>      check the list against a running site
//   node apps/site/checks/addresses.mjs compare <a> <b>    list every file that differs between two builds
//
// addresses.json holds pages with their link targets, files, and redirects as a real request and where it goes. To
// retire an address on purpose, delete its line by hand.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { address, attrs, byName, decode, files, idsIn, pages } from './pages.mjs';

const sorted = (entries) => Object.fromEntries([...entries].sort(([a], [b]) => byName(a, b)));
const host = (dist) => (existsSync(join(dist, 'vercel.json')) ? JSON.parse(readFileSync(join(dist, 'vercel.json'), 'utf8')) : {});
const rules = (dist) => host(dist).redirects ?? [];
/** The addresses the site passes on to the claim service. service.mjs checks where they go. */
const passedOn = (dist) => (host(dist).rewrites ?? []).map((r) => r.source);

/** Where `rules` send a request, or null. The first match wins, as on the host. Knows the rules this site uses: a fixed
 *  path or `/:path*`, with at most one `has` on the host or on a query value. Anything else throws. */
export function redirect(rules, url, origin) {
  const u = new URL(url, origin);
  for (const r of rules) {
    const any = r.source === '/:path*';
    if (!any && /[:*(]/.test(r.source)) throw new Error(`redirects: this check can't read ${r.source}`);
    if ((r.has ?? []).length > 1 || r.missing) throw new Error(`redirects: this check can't read the conditions on ${r.source}`);
    if (!any && r.source !== u.pathname) continue;
    const [has] = r.has ?? [];
    if (has?.type === 'host' && has.value !== u.hostname) continue;
    if (has?.type === 'query' && !u.searchParams.getAll(has.key).some((v) => new RegExp(`^(?:${has.value})$`).test(v))) continue;
    if (has && !['host', 'query'].includes(has.type)) throw new Error(`redirects: this check can't read a ${has.type} condition`);
    return r.destination.replace(':path*', u.pathname.slice(1));
  }
  return null;
}

/** A request that a rule answers: the plainest value its pattern accepts. */
function example(r) {
  const path = r.source === '/:path*' ? '/docs' : r.source;
  const [has] = r.has ?? [];
  if (!has) return path;
  if (has.type === 'host') return `https://${has.value}${path}`;
  const value = has.value.replace(/^\^|\$$/g, '').replace(/\\s\*/g, '').replace(/\(\?: [^)]*\)/g, ' ').replace(/\[([a-z])[A-Z]\]/g, '$1');
  return `${path}?${new URLSearchParams({ [has.key]: value })}`;
}

/** What a build serves. `pages` maps each page to the link targets readers may have saved: every heading with an id,
 *  and any id that a link on the site points at. */
export function collect(dist, { origin, keep = () => true }) {
  const html = pages(dist);
  const targets = new Map([...html].map(([p, text]) => [p, new Set([...text.matchAll(/<h[1-6]\b[^>]*?\sid="([^"]+)"/gi)].map((m) => decode(m[1])))]));
  for (const [p, text] of html) {
    for (const [tag] of text.matchAll(/<a\b[^>]*>/gi)) {
      const { href = '' } = attrs(tag);
      if (!href.includes('#') || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)) continue;
      const [path, id] = [href.split('#')[0].split('?')[0], decodeURIComponent(href.split('#')[1])];
      const to = path ? posix.resolve(posix.dirname(p), path) : p;
      if (html.has(to) && idsIn(html.get(to)).has(id)) targets.get(to).add(id);
    }
  }
  const list = rules(dist);
  const redirects = list.map((r) => {
    const from = example(r);
    const to = redirect(list, from, origin);
    if (to === null) throw new Error(`redirects: no example request for ${JSON.stringify(r.has ?? r.source)}`);
    return [from, to];
  });
  return {
    pages: sorted([...targets].map(([p, ids]) => [p, [...ids].sort(byName)])),
    files: [...files(dist).filter((f) => !f.endsWith('.html') && keep(f)).map(address), ...passedOn(dist)].sort(byName),
    redirects: sorted(redirects),
  };
}

/** Every listed address the build no longer serves. A page may become a redirect if its link targets move with it. */
export function checkAddresses(dist, list, { origin }) {
  const problems = [];
  const html = pages(dist);
  const served = new Set([...files(dist).map(address), ...passedOn(dist)]);
  const now = rules(dist);
  for (const [p, ids] of Object.entries(list.pages)) {
    const to = redirect(now, p, origin) ?? p;
    if (!html.has(to)) { problems.push(`${p}: published before, and no longer served`); continue; }
    const have = idsIn(html.get(to));
    for (const id of ids) if (!have.has(id)) problems.push(`${p}#${id}: published before, and no longer on the page`);
  }
  for (const p of list.files) if (!served.has(redirect(now, p, origin) ?? p)) problems.push(`${p}: published before, and no longer served`);
  for (const [from, to] of Object.entries(list.redirects)) {
    const got = redirect(now, from, origin);
    if (got !== to) problems.push(`${from}: went to ${to} before, and now goes ${got ? `to ${got}` : 'nowhere'}`);
    else if (!served.has(new URL(to, origin).pathname)) problems.push(`${from}: goes to ${to}, which isn't served`);
  }
  return problems;
}

/** The list with everything `found` adds. Nothing already listed is dropped, and no redirect is changed. */
export function merge(list, found) {
  const all = { ...list.pages };
  for (const [p, ids] of Object.entries(found.pages)) all[p] = [...new Set([...(all[p] ?? []), ...ids])].sort(byName);
  return {
    pages: sorted(Object.entries(all)),
    files: [...new Set([...list.files, ...found.files])].sort(byName),
    redirects: sorted(Object.entries({ ...found.redirects, ...list.redirects })),
  };
}

export const count = (list) => Object.keys(list.pages).length + Object.values(list.pages).flat().length + list.files.length + Object.keys(list.redirects).length;

/** Files that are only in one build, or differ between the two. */
export function compareBuilds(a, b) {
  const sums = (dir) => new Map(files(dir).map((f) => [f, createHash('sha256').update(readFileSync(join(dir, f))).digest('hex')]));
  const [x, y] = [sums(a), sums(b)];
  return {
    removed: [...x.keys()].filter((p) => !y.has(p)),
    added: [...y.keys()].filter((p) => !x.has(p)),
    changed: [...x.keys()].filter((p) => y.has(p) && x.get(p) !== y.get(p)),
    same: [...x.keys()].filter((p) => x.get(p) === y.get(p)).length,
  };
}

/** Every listed address a running site doesn't answer as listed. */
export async function checkLive(origin, list, { fetch: get = fetch, parallel = 8 } = {}) {
  const problems = [];
  const at = (p) => new URL(p, origin).href;
  const jobs = [
    ...Object.entries(list.pages).map(([p, ids]) => [p, async () => {
      const res = await get(at(p), { redirect: 'manual' });
      if (res.status !== 200) return problems.push(`${p}: ${res.status}`);
      const have = idsIn(await res.text());
      for (const id of ids) if (!have.has(id)) problems.push(`${p}#${id}: not on the page`);
    }]),
    ...list.files.map((p) => [p, async () => {
      const res = await get(at(p), { method: 'HEAD', redirect: 'manual' });
      // the claim service answers only the requests it knows, so any answer of its own will do
      if (p.startsWith('/api/') ? [404, 500, 502, 503, 504].includes(res.status) : res.status !== 200) problems.push(`${p}: ${res.status}`);
    }]),
    ...Object.entries(list.redirects).map(([from, to]) => [from, async () => {
      const res = await get(at(from), { redirect: 'manual' });
      const got = res.headers.get('location');
      const [u, want] = [got && new URL(got, at(from)), new URL(to, origin)];
      if (res.status !== 308 || !u || u.host !== want.host || u.pathname !== want.pathname) problems.push(`${from}: ${res.status} ${got ?? ''}, not a permanent redirect to ${to}`);
    }]),
  ];
  await Promise.all(Array.from({ length: parallel }, async () => {
    while (jobs.length) {
      const [p, job] = jobs.shift();
      await job().catch((e) => problems.push(`${p}: request failed: ${e.message}`));
    }
  }));
  return problems.sort(byName);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { KEEP, ORIGIN } = await import('./config.mjs');
  const LIST = fileURLToPath(new URL('./addresses.json', import.meta.url));
  const dist = fileURLToPath(new URL('../dist/', import.meta.url));
  const [command, ...args] = process.argv.slice(2);
  const list = existsSync(LIST) ? JSON.parse(readFileSync(LIST, 'utf8')) : { pages: {}, files: [], redirects: {} };
  const report = (problems, ok) => {
    for (const p of problems) console.error(`  ${p}`);
    console.log(problems.length ? `addresses: ${problems.length} problem(s)` : `addresses: ${ok}`);
    process.exitCode = problems.length ? 1 : 0;
  };
  if (!command) {
    report(checkAddresses(dist, list, { origin: ORIGIN }), `all ${count(list)} still work`);
    const fresh = count(merge(list, collect(dist, { origin: ORIGIN, keep: KEEP }))) - count(list);
    if (fresh) console.log(`addresses: ${fresh} new, not in the list yet; add them with: node apps/site/checks/addresses.mjs update`);
  } else if (command === 'update') {
    const after = merge(list, collect(dist, { origin: ORIGIN, keep: KEEP }));
    writeFileSync(LIST, `${JSON.stringify(after, null, 1)}\n`);
    console.log(`addresses: ${count(after)} listed, ${count(after) - count(list)} new`);
  } else if (command === 'live' && args[0]) {
    report(await checkLive(args[0], list), `all ${count(list)} answer at ${args[0]}`);
  } else if (command === 'compare' && args[1]) {
    const { same, ...rest } = compareBuilds(args[0], args[1]);
    for (const [word, paths] of Object.entries(rest)) for (const p of paths) console.log(`  ${word} ${p}`);
    console.log(`compare: ${same} the same, ${rest.changed.length} changed, ${rest.added.length} added, ${rest.removed.length} removed`);
    process.exitCode = rest.removed.length || rest.added.length || rest.changed.length ? 1 : 0;
  } else {
    console.error('usage: node apps/site/checks/addresses.mjs [update | live <origin> | compare <build> <build>]');
    process.exitCode = 2;
  }
}
