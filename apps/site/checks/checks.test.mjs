// Tests for the site checks: each one must fail when its problem is there. Run: node --test apps/site/checks/checks.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkAddresses, checkLive, collect, compareBuilds, count, merge, redirect } from './addresses.mjs';
import { checkSeo, compareTags, docsTags } from './seo.mjs';
import { ROUTES, SERVICE, serviceProblems } from './service.mjs';

const O = 'https://x.test';
const RULES = [
  { source: '/:path*', has: [{ type: 'host', value: 'www.x.test' }], destination: `${O}/:path*` },
  { source: '/buddy', has: [{ type: 'query', key: 'name', value: '^\\s*[hH][iI](?: |\\+|%20|-)[yY][oO]\\s*$' }], destination: '/b/hi-yo' },
  { source: '/old', destination: '/docs' },
];
const PASSED_ON = [{ source: '/api/name', destination: 'https://service.x.test/api/name' }];
const html = (path, title, body = '') => `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="About"><link rel="canonical" href="${O}${path}">
<meta property="og:type" content="website"><meta property="og:site_name" content="X"><meta property="og:title" content="${title}"><meta property="og:description" content="About">
<meta property="og:url" content="${O}${path}"><meta property="og:image" content="${O}/card.png?v=1"><meta property="og:image:alt" content="A card"><meta name="twitter:card" content="summary"><meta name="twitter:image" content="${O}/card.png?v=1">
<script type="application/ld+json">{"name":"${title}"}</script></head><body><h1>${title}</h1>${body}</body></html>`;
const SITE = {
  'index.html': html('/', 'Home', '<a href="/docs#aside">Aside</a><a class="x" href="setup/slack?name=hi#files">Files</a><a href="https://y.test/#far">Far</a>'),
  'docs.html': html('/docs', 'Docs', '<h2 id="core">Core</h2><h2 class="x" id="a&amp;b">A</h2><p id="aside">Aside</p><div id="internal"></div>'),
  'setup/index.html': html('/setup', 'Setup', '<a href="#top">Top</a><p id="top"></p>'),
  'setup/slack.html': html('/setup/slack', 'Slack', '<p id="files">Files</p>'),
  'setup/slack.md': '# Slack',
  'b/hi-yo.html': html('/b/hi-yo', 'Hi Yo'),
  '404.html': '<html lang="en"><head><title>Not found</title><meta name="robots" content="noindex"></head></html>',
  'assets/app.js': '1',
  'card.png': 'x',
  'sitemap.xml': `<urlset>${['/', '/docs', '/setup', '/setup/slack', '/b/hi-yo', '/setup/slack.md'].map((p) => `<url><loc>${O}${p}</loc></url>`).join('')}</urlset>`,
  'robots.txt': `Sitemap: ${O}/sitemap.xml\n`,
  'vercel.json': JSON.stringify({ redirects: RULES, rewrites: PASSED_ON }),
};
const opts = { origin: O, keep: (p) => !/^\/assets\/|^\/vercel\.json$/.test(p) };

function lay(t, change = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'site-checks-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [p, text] of Object.entries({ ...SITE, ...change })) {
    if (text === null) continue;
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
  return dir;
}

test('collects pages, saved link targets, files and redirects', (t) => {
  assert.deepEqual(collect(lay(t), opts), {
    pages: { '/': [], '/b/hi-yo': [], '/docs': ['a&b', 'aside', 'core'], '/setup': ['top'], '/setup/slack': ['files'] },
    files: ['/api/name', '/card.png', '/robots.txt', '/setup/slack.md', '/sitemap.xml'],
    redirects: { '/buddy?name=hi+yo': '/b/hi-yo', '/old': '/docs', 'https://www.x.test/docs': `${O}/docs` },
  });
});

test('redirects follow the rules the way the host does', () => {
  const go = (url) => redirect(RULES, url, O);
  assert.equal(go('/buddy?name=HI-yo'), '/b/hi-yo');
  assert.equal(go('/buddy?name=hi%20yo%20'), '/b/hi-yo');
  assert.equal(go('/buddy?name=hi+yoyo'), null);
  assert.equal(go('/buddy'), null);
  assert.equal(go('https://www.x.test/setup/slack'), `${O}/setup/slack`);
  assert.equal(go('/docs'), null);
  assert.throws(() => redirect([{ source: '/a/(.*)', destination: '/' }], '/a/b', O), /can't read/);
  assert.throws(() => redirect([{ source: '/a', has: [{ type: 'cookie', key: 'x' }], destination: '/' }], '/a', O), /can't read/);
});

test('an unchanged build, and one that only adds, pass', (t) => {
  const list = collect(lay(t), opts);
  assert.deepEqual(checkAddresses(lay(t), list, opts), []);
  assert.deepEqual(checkAddresses(lay(t, { 'new.html': html('/new', 'New') }), list, opts), []);
});

test('a lost page, link target, file or redirect fails', (t) => {
  const list = collect(lay(t), opts);
  const lost = (change) => checkAddresses(lay(t, change), list, opts).map((p) => p.split(': ')[0]);
  const routes = (redirects, rewrites = PASSED_ON) => ({ 'vercel.json': JSON.stringify({ redirects, rewrites }) });
  assert.deepEqual(lost({ 'setup/slack.html': null }), ['/setup/slack']);
  assert.deepEqual(lost({ 'docs.html': SITE['docs.html'].replace('id="core"', 'id="cores"') }), ['/docs#core']);
  assert.deepEqual(lost({ 'setup/slack.md': null }), ['/setup/slack.md']);
  assert.deepEqual(lost(routes(RULES, [])), ['/api/name']);
  assert.deepEqual(lost(routes(RULES.slice(0, 2))), ['/old']);
  assert.deepEqual(lost(routes([...RULES.slice(0, 2), { source: '/old', destination: '/setup' }])), ['/old']);
  assert.deepEqual(lost({ 'b/hi-yo.html': null }), ['/b/hi-yo', '/buddy?name=hi+yo']);
});

test('a page may move behind a redirect if its link targets move with it', (t) => {
  const list = collect(lay(t), opts);
  const moved = (body) => ({ 'setup/slack.html': null, 'guides/slack.html': html('/guides/slack', 'Slack', body), 'vercel.json': JSON.stringify({ redirects: [...RULES, { source: '/setup/slack', destination: '/guides/slack' }], rewrites: PASSED_ON }) });
  assert.deepEqual(checkAddresses(lay(t, moved('<p id="files"></p>')), list, opts), []);
  assert.equal(checkAddresses(lay(t, moved('')), list, opts).length, 1);
});

test('merging adds, and never drops or changes', () => {
  const a = { pages: { '/': ['x'] }, files: ['/a'], redirects: { '/o': '/' } };
  const both = merge(a, { pages: { '/': ['y'], '/b': [] }, files: ['/b'], redirects: { '/o': '/b' } });
  assert.deepEqual(both, { pages: { '/': ['x', 'y'], '/b': [] }, files: ['/a', '/b'], redirects: { '/o': '/' } });
  assert.equal(count(both) - count(a), 3);
});

test('compares two builds file by file', (t) => {
  const { same, ...rest } = compareBuilds(lay(t), lay(t, { 'assets/app.js': '2', 'setup/slack.md': null, 'more.txt': 'x' }));
  assert.deepEqual(rest, { removed: ['/setup/slack.md'], added: ['/more.txt'], changed: ['/assets/app.js'] });
  assert.equal(same, Object.keys(SITE).length - 2);
});

test('checks a running site, and reports a request that fails', async () => {
  const list = { pages: { '/': ['home', 'gone'], '/down': [], '/moved': [] }, files: ['/a.json', '/b.json', '/api/name', '/api/gone'], redirects: { '/old': '/', '/bad': '/', '/soft': '/' } };
  const to = (status, location) => new Response(null, { status, headers: { location } });
  const answers = { '/': () => new Response('<h1 id="home">Home</h1>'), '/a.json': () => new Response('{}'), '/api/name': () => new Response('', { status: 405 }), '/old': () => to(308, '/'), '/soft': () => to(307, '/'), '/moved': () => to(308, '/'), '/down': () => { throw new Error('refused'); } };
  const fetch = async (url) => (answers[new URL(url).pathname] ?? (() => new Response('', { status: 404 })))();
  assert.deepEqual((await checkLive(O, list, { fetch })).map((p) => p.split(': ').slice(0, 2).join(': ')), [
    '/#gone: not on the page', '/api/gone: 404', '/b.json: 404', '/bad: 404 , not a permanent redirect to /', '/down: request failed', '/moved: 308', '/soft: 307 /, not a permanent redirect to /']);
});

test('only the three claim service addresses are passed on, only to the service', () => {
  const rewrites = ROUTES.map((source) => ({ source, destination: SERVICE + source }));
  const headers = [{ source: '/(.*)', headers: [{ key: 'X-A', value: '1' }] }, { source: '/api/(.*)', headers: [{ key: 'x-vercel-enable-rewrite-caching', value: '0' }] }];
  const problems = (change = {}, files = ['/index.html', '/apis.html']) => serviceProblems({ cleanUrls: true, headers, redirects: [], rewrites, ...change }, files).join('\n');
  assert.equal(problems(), '');
  const one = (change) => [{ ...rewrites[0], ...change }, ...rewrites.slice(1)];
  for (const wrong of [undefined, [], rewrites.slice(1), [...rewrites, { source: '/x', destination: 'https://x.test' }], one({ destination: 'https://x.test/api/claim' }), one({ destination: `${SERVICE}/api/link` }), one({ source: '/api/:path*' }), one({ has: [{ type: 'host', value: 'x.test' }] })]) assert.match(problems({ rewrites: wrong }), /the rewrites must be exactly/);
  for (const wrong of [undefined, headers.slice(0, 1), [...headers, headers[1]], [headers[0], { ...headers[1], headers: [{ key: 'x-vercel-enable-rewrite-caching', value: '1' }] }]]) assert.match(problems({ headers: wrong }), /must not be kept/);
  assert.match(problems({ functions: {} }), /functions isn't a setting/);
  assert.match(problems({ routes: [] }), /routes isn't a setting/);
  assert.match(problems({}, ['/api/claim.mjs']), /\/api\/claim\.mjs: the claim service isn't part/);
});

const seo = (t, change) => checkSeo(lay(t, change), { origin: O, listedFiles: ['/setup/slack.md'] });

test('a complete site has no search or link preview problems', (t) => assert.deepEqual(seo(t), []));

test('each missing or wrong tag is reported', (t) => {
  const broken = (from, to) => { assert.ok(SITE['docs.html'].includes(from)); return seo(t, { 'docs.html': SITE['docs.html'].replace(from, to) }).join('\n'); };
  assert.match(broken(' lang="en"', ''), /no lang/);
  assert.match(broken('<title>Docs</title>', ''), /<title>/);
  assert.match(broken('<title>Docs<', '<title>Home<'), /same <title>/);
  assert.match(broken('<h1>', '<h1>One</h1><h1>'), /2 <h1>/);
  assert.match(broken(`rel="canonical" href="${O}/docs"`, `rel="canonical" href="${O}/docs/"`), /canonical/);
  assert.match(broken('<meta name="description" content="About">', ''), /description/);
  assert.match(broken(`og:url" content="${O}/docs"`, `og:url" content="${O}/"`), /og:url/);
  assert.match(broken('og:image" content="https://x.test/card.png', 'og:image" content="https://x.test/none.png'), /og:image is not a file/);
  assert.match(broken('</head>', '<meta name="robots" content="noindex"></head>'), /not to list/);
  assert.match(broken('{"name":"Docs"}', '{"name":}'), /structured data/);
});

test('the sitemap lists every page and nothing else, robots.txt names it, and the 404 page stays out', (t) => {
  assert.match(seo(t, { 'new.html': html('/new', 'New') }).join(), /new is missing/);
  assert.match(seo(t, { 'b/hi-yo.html': null }).join(), /hi-yo should not be there/);
  assert.match(seo(t, { 'robots.txt': null }).join(), /robots/);
  assert.match(seo(t, { '404.html': SITE['404.html'].replace('noindex', 'all') }).join(), /404/);
});

test('a changed tag on a documentation page is reported', (t) => {
  const docs = (p) => /^\/(docs|setup)/.test(p);
  const saved = docsTags(lay(t), docs);
  const now = (change) => compareTags(saved, docsTags(lay(t, change), docs));
  assert.deepEqual(Object.keys(saved), ['/docs', '/setup', '/setup/slack']);
  assert.deepEqual(now(), []);
  assert.deepEqual(now({ 'index.html': html('/', 'Another home') }), []);
  assert.deepEqual(now({ 'docs.html': SITE['docs.html'].replace('content="A card"', 'content="B"') }), ['/docs: og:image:alt changed']);
  assert.deepEqual(now({ 'docs.html': SITE['docs.html'].replace('{"name":"Docs"}', '{"name":"D"}') }), ['/docs: data changed']);
  assert.deepEqual(now({ 'setup/slack.html': null }), ['/setup/slack: tags are saved, but the page is gone']);
  assert.deepEqual(now({ 'setup/x.html': html('/setup/x', 'X') }), ['/setup/x: tags are not saved yet']);
});
