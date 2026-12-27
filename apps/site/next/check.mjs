// What must be true of the built pages before anything else is done with them. Runs at the end of `npm run build`.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { address, attrs, files } from '../checks/pages.mjs';
import { NEXT_PAGES } from './pages.mjs';

/** Exactly the listed pages. Next.js's own 404 pages don't count: the site has one. */
export function pageProblems(built, listed) {
  const made = built.filter((f) => f.endsWith('.html') && !/^\/(404|_not-found)(\.html$|\/)/.test(f)).map(address);
  return [
    ...made.filter((p) => !listed.includes(p)).map((p) => `${p}: built, but not in pages.mjs`),
    ...listed.filter((p) => !made.includes(p)).map((p) => `${p}: in pages.mjs, but not built`),
  ];
}

/** Every script, stylesheet and image a page names has to be a file of our own that exists. */
export function sourceProblems(html, hasFile) {
  return [...html.matchAll(/<(script|link|img)\b[^>]*>/gi)].flatMap(([tag, name]) => {
    const { src, href, rel = '' } = attrs(tag);
    const from = src ?? (/^(canonical|alternate)$/.test(rel) ? undefined : href);
    return from === undefined || (/^\/(?!\/)/.test(from) && hasFile(from.split(/[?#]/)[0])) ? [] : [`<${name.toLowerCase()}> loads ${from}, which isn't a file of this site`];
  });
}

/** Our own code never changes pages without a full load (components/link.tsx says why). */
export const linkProblems = (code) => [...code.matchAll(/next\/(?:link|form)\b|\buseRouter\b/g)].map(([found]) => `uses ${found}: a page has to load in full, so use components/link.tsx`);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const here = import.meta.dirname;
  const out = join(here, 'out');
  const site = join(here, '../public');
  const code = ['app', 'components', 'lib'].map((d) => join(here, d)).filter(existsSync)
    .flatMap((d) => readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => /\.[jt]sx?$/.test(e.name)).map((e) => join(e.parentPath, e.name)));
  const built = files(out);
  const problems = [
    ...pageProblems(built, NEXT_PAGES),
    ...NEXT_PAGES.filter((p) => built.includes(`${p}.html`)).flatMap((p) => sourceProblems(readFileSync(join(out, `${p}.html`), 'utf8'), (f) => existsSync(join(out, f)) || existsSync(join(site, f))).map((x) => `${p}: ${x}`)),
    ...code.flatMap((f) => linkProblems(readFileSync(f, 'utf8')).map((x) => `${relative(here, f)}: ${x}`)),
  ];
  for (const p of problems) console.error(`  ${p}`);
  console.log(problems.length ? `check: ${problems.length} problem(s)` : `check: ${NEXT_PAGES.length} page(s), no problems`);
  process.exitCode = problems.length ? 1 : 0;
}
