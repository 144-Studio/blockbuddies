// Runs axe-core on the pages of a built site, in light and dark, under the site's own response headers.
//
//   npm ci --ignore-scripts --prefix apps/site/checks     (once)
//   node apps/site/checks/a11y.mjs                        check apps/site/dist
//   node apps/site/checks/a11y.mjs joined                 check apps/site/joined (join.mjs)
//
// It drives the Chrome already on the machine and downloads nothing. Set CHROME to use another Chromium.

import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { address, files, pages } from './pages.mjs';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.webp': 'image/webp', '.gif': 'image/gif', '.woff2': 'font/woff2' };
const RULES = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

/** Serve `dist` on this machine only, at the addresses and with the headers the host uses. The claim service isn't run.
 *  `drop` names headers to leave out, to test a page without them. */
export async function serve(dist, { drop = [] } = {}) {
  const rules = existsSync(join(dist, 'vercel.json')) ? JSON.parse(readFileSync(join(dist, 'vercel.json'), 'utf8')).headers ?? [] : [];
  const at = new Map(files(dist).filter((f) => !f.startsWith('/api/')).map((f) => [address(f), f]));
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = at.get(path) ?? '/404.html';
    res.statusCode = at.has(path) ? 200 : 404;
    res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
    for (const r of rules) if (new RegExp(`^${r.source}$`, 'i').test(path)) for (const h of r.headers) if (h.key !== 'Strict-Transport-Security' && !drop.includes(h.key)) res.setHeader(h.key, h.value);
    res.end(readFileSync(join(dist, file)));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

/** Every problem axe-core finds, every error a page reports, and how many page runs it took. `except` lists
 *  single elements a rule is wrong about, by page: those are not reported, and an entry that no longer happens is. */
export async function checkA11y(dist, { only = () => true, except = [], parallel = 4, launch = {} } = {}) {
  const { chromium } = await import('playwright-core');
  const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
  // A browser that is missing or will not start fails the check. Playwright leaves Chrome's sandbox off unless asked.
  const browser = await chromium.launch({ ...launch, chromiumSandbox: true });
  const site = await serve(dist);
  const problems = [];
  const seen = new Set();
  const jobs = [...[...pages(dist).keys()].filter(only), '/no-such-page'].flatMap((path) => ['light', 'dark'].map((scheme) => ({ path, scheme })));
  const runs = jobs.length;
  try {
    await Promise.all(Array.from({ length: parallel }, async () => {
      while (jobs.length) {
        const { path, scheme } = jobs.shift();
        // Reduced motion, so a fade half way through is not measured as low contrast.
        const context = await browser.newContext({ colorScheme: scheme, reducedMotion: 'reduce' });
        const page = await context.newPage();
        page.on('pageerror', (e) => problems.push(`${path} (${scheme}): script error: ${e.message}`));
        page.on('console', (m) => { if (/content security policy/i.test(m.text())) problems.push(`${path} (${scheme}): blocked by the site's own policy: ${m.text()}`); });
        await page.goto(site.origin + path, { waitUntil: 'networkidle' });
        await page.evaluate(axe);
        const { violations } = await page.evaluate((runOnly) => globalThis.axe.run(document, { runOnly, resultTypes: ['violations'] }), RULES);
        for (const v of violations) {
          const found = v.nodes.map((n) => n.target.flat().join(' ')).filter((element) => {
            const listed = except.some((x) => x.rule === v.id && x.element === element && x.pages.includes(path));
            if (listed) seen.add(`${v.id} ${element} ${path}`);
            return !listed;
          });
          if (found.length) problems.push(`${path} (${scheme}): ${v.id}: ${v.help} [${found.slice(0, 3).join(' | ')}${found.length > 3 ? ` and ${found.length - 3} more` : ''}]`);
        }
        await context.close();
      }
    }));
  } finally {
    await browser.close();
    site.close();
  }
  for (const { rule, element, pages: paths } of except) for (const p of paths) if (!seen.has(`${rule} ${element} ${p}`)) problems.push(`${p}: ${rule} no longer happens on ${element}; take it off the list of exceptions`);
  return { problems: problems.sort(), runs };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { A11Y_EXCEPT, A11Y_PAGES } = await import('./config.mjs');
  const launch = process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' };
  const { problems, runs } = await checkA11y(fileURLToPath(new URL(process.argv[2] === 'joined' ? '../joined/' : '../dist/', import.meta.url)), { only: A11Y_PAGES, except: A11Y_EXCEPT, launch });
  for (const p of problems) console.error(`  ${p}`);
  console.log(problems.length ? `a11y: ${problems.length} problem(s) in ${runs} runs` : `a11y: no problems in ${runs} runs`);
  process.exitCode = problems.length ? 1 : 0;
}
