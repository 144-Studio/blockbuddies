// Puts the pages from next/ into the built site, each with a security policy of its own.
//
// While NEXT_LIVE in next/pages.mjs is on, build.mjs does this itself, into dist/. To check a join step by step:
//
//   node apps/site/build.mjs --changed --without-next
//   npm run build --prefix apps/site/next
//   node apps/site/join.mjs     from dist/ and next/out/ into apps/site/joined, a copy to check. dist/ isn't changed

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkAddresses } from './checks/addresses.mjs';
import { LISTED_FILES, ORIGIN, UNLISTED } from './checks/config.mjs';
import { address, files } from './checks/pages.mjs';
import { inlineParts, isNextScript, nearMisses, pagePolicy, policyProblems, ruleProblems, splitPolicy } from './checks/policy.mjs';
import { checkSeo } from './checks/seo.mjs';
import { NEXT_PAGES } from './next/pages.mjs';

const CSP = 'Content-Security-Policy';
const EVERYWHERE = '/((?!r/).*)'; // the rule with today's policy: every address outside r/
const HEADER_LIMIT = 32768; // the longest header value the host takes
const RULE_LIMIT = 2048; // the most redirects and header rules it takes

/** The one form these pages may have: the name field, once on each setup page. It has no address to send to. */
export const NAME_FORM = '<form class="bb-setup__name" data-bb-nameform role="search" aria-label="Whose buddy">';
export const formsOn = (path) => (path === '/setup' || path.startsWith('/setup/') ? [NAME_FORM] : []);

const isData = (text) => { try { return JSON.parse(text)['@context'] === 'https://schema.org'; } catch { return false; } };
/** Whether an inline script is of a kind these pages have: what Next.js writes, or structured data, which never runs. */
export const isInline = (text, hasFile) => isNextScript(text, hasFile) || isData(text);

/** The policies each address must be sent: a new page its own, an SVG in r/ today's, nothing else in r/ any, the rest `base`. */
export function expectedPolicy(base, rules, own) {
  const svg = rules.find((r) => r.source === '/r/(.*)\\.svg').headers.find((h) => h.key === CSP).value;
  return (path) => (own.has(path) ? [own.get(path)] : !path.startsWith('/r/') ? [base] : path.endsWith('.svg') ? [svg] : []);
}

const read = (dir, f) => readFileSync(join(dir, f), 'utf8');
const sums = (dir) => new Map(files(dir).map((f) => [f, createHash('sha256').update(readFileSync(join(dir, f))).digest('hex')]));

/** Joins `next` into a copy of `dist` at `out`, which may be `dist` itself. Returns the problems; any at all, and `out` isn't touched. */
export function joinPages(dist, next, out) {
  const work = `${out}.partial`;
  const before = sums(dist);
  const built = files(next);
  const pages = new Map(NEXT_PAGES.map((path) => [`${path}.html`, path]));
  // Next.js also writes its own 404 page, and data files for changing pages without a full load. The site has a 404
  // page, and these pages always load in full, so neither is served.
  const left = (f) => /^\/(404|_not-found)(\.|\/)/.test(f) || /^\/(?!_next\/).*\.txt$/.test(f);
  const added = built.filter((f) => f.startsWith('/_next/static/'));
  const first = [
    ...built.filter((f) => !pages.has(f) && !added.includes(f) && !left(f)).map((f) => `${f}: not a kind of file these pages need`),
    ...[...pages.keys()].filter((f) => !built.includes(f)).map((f) => `${f}: not built`),
    ...added.filter((f) => before.has(f)).map((f) => `${f}: would replace a file the site already serves`),
    ...NEXT_PAGES.filter((p) => [...before.keys()].filter((f) => address(f) === p).length !== 1).map((p) => `${p}: today's site doesn't have exactly one file for it`),
  ];
  if (first.length) return { problems: first };

  rmSync(work, { recursive: true, force: true });
  try {
    cpSync(dist, work, { recursive: true });
    // Today's file goes first: /setup is setup/index.html today and setup.html from Next.js, and only one may stay.
    const replaced = [...before.keys()].filter((f) => NEXT_PAGES.includes(address(f)) && f.endsWith('.html'));
    for (const f of replaced) rmSync(join(work, f));
    for (const f of [...pages.keys(), ...added]) {
      mkdirSync(dirname(join(work, f)), { recursive: true });
      cpSync(join(next, f), join(work, f));
    }
    const host = JSON.parse(read(work, 'vercel.json'));
    const base = host.headers.find((r) => r.source === EVERYWHERE)?.headers[0].value;
    const own = new Map([...pages].map(([f, path]) => [path, pagePolicy(base, read(work, f))]));
    writeFileSync(join(work, 'vercel.json'), `${JSON.stringify({ ...host, headers: splitPolicy(host.headers, CSP, EVERYWHERE, own) }, null, 2)}\n`);

    // From here on, only what was written counts.
    const written = JSON.parse(read(work, 'vercel.json'));
    const now = sums(work);
    const problems = [];
    const hasFile = (path) => now.has(path);
    const isSource = (src) => /^\/(_next\/static\/chunks|assets)\/[\w.-]+\.js$/.test(src) && hasFile(src);
    const sent = new Map(NEXT_PAGES.map((path) => [path, written.headers.filter((r) => r.source === path).flatMap((r) => r.headers)]));
    let longest = 0;
    for (const [f, path] of pages) {
      const [policy, ...more] = sent.get(path);
      if (policy?.key !== CSP || more.length) { problems.push(`${path}: needs one rule of its own, with its policy alone`); continue; }
      longest = Math.max(longest, policy.value.length);
      if (policy.value.length > HEADER_LIMIT) problems.push(`${path}: its policy is ${policy.value.length} characters, over the limit of ${HEADER_LIMIT}`);
      const html = read(work, f);
      problems.push(...policyProblems(html, policy.value, base, (text) => isInline(text, hasFile), isSource, formsOn(path)).map((p) => `${path}: ${p}`));
      const data = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
      const loose = inlineParts(html).scripts.filter((text) => isData(text) && !data.includes(text));
      if (loose.length) problems.push(`${path}: structured data in a script that isn't marked as data`);
    }
    // Every address the site serves, those that redirect, some that don't exist, and the near misses of each new page.
    const addresses = new Set([...now.keys(), ...[...now.keys()].map(address), ...(written.redirects ?? []).map((r) => r.source).filter((s) => !s.includes(':')), '/nowhere', '/nowhere/', ...NEXT_PAGES, ...NEXT_PAGES.flatMap(nearMisses)]);
    const values = new Map([...sent].map(([path, [policy]]) => [path, policy?.value]));
    problems.push(...ruleProblems(written.headers, CSP, expectedPolicy(base, host.headers, values), addresses));

    // Nothing but the 22 pages, their own files and the policy rules may differ from the site without them.
    const same = (c) => JSON.stringify({ ...c, headers: c.headers.filter((r) => !sent.has(r.source)).map((r) => (r.headers.some((h) => h.value === base) ? { headers: r.headers } : r)) });
    if (same(written) !== same(host)) problems.push('vercel.json: more than the policy rules changed');
    const rules = (written.redirects ?? []).length + written.headers.length;
    if (rules > RULE_LIMIT) problems.push(`vercel.json: ${rules} rules, over the limit of ${RULE_LIMIT}`);
    const mine = new Set([...pages.keys(), ...added, '/vercel.json']);
    problems.push(
      ...[...before].filter(([f, sum]) => !replaced.includes(f) && !mine.has(f) && now.get(f) !== sum).map(([f]) => `${f}: changed or missing`),
      ...[...now.keys()].filter((f) => !before.has(f) && !mine.has(f)).map((f) => `${f}: added`),
      ...[...now.keys()].filter((f) => f.endsWith('.html') && NEXT_PAGES.includes(address(f)) && !pages.has(f)).map((f) => `${f}: today's file is still there`),
      ...checkAddresses(work, JSON.parse(readFileSync(new URL('./checks/addresses.json', import.meta.url), 'utf8')), { origin: ORIGIN }),
      ...checkSeo(work, { origin: ORIGIN, unlisted: UNLISTED, listedFiles: LISTED_FILES }),
    );
    if (problems.length) return { problems };
    rmSync(out, { recursive: true, force: true });
    renameSync(work, out);
    return { problems, summary: `${pages.size} pages and ${added.length} files, longest policy ${longest} characters, ${rules} rules, ${addresses.size} addresses checked` };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Joins, says what happened, and gives whether it worked. */
export function report(dist, next, out) {
  const missing = [[dist, 'node apps/site/build.mjs --changed --without-next'], [next, 'npm run build --prefix apps/site/next']].filter(([dir]) => !existsSync(dir)).map(([dir, how]) => `${dir} isn't built. Run: ${how}`);
  const { problems, summary } = missing.length ? { problems: missing } : joinPages(dist, next, out);
  for (const p of problems.slice(0, 50)) console.error(`  ${p}`);
  console.log(problems.length ? `join: ${problems.length} problem(s)` : `join: ${summary}`);
  return problems.length === 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = (dir) => fileURLToPath(new URL(dir, import.meta.url));
  if (!report(at('./dist'), at('./next/out'), at('./joined'))) process.exitCode = 1;
}
