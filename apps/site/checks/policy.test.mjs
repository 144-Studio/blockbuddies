// Tests for the page policies. Run: node --test apps/site/checks/policy.test.mjs
// From the Avatar Spec project (site/policy.test.mjs, commit e287c4f4), under the Apache License 2.0: see
// LICENSE-avatar-spec.txt. Changed here: the forms, the structured data and the address rules are this site's.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { NEXT_PAGES } from '../next/pages.mjs';
import { NAME_FORM, expectedPolicy, formsOn, isInline } from '../join.mjs';
import { inlineParts, isNextScript, nearMisses, pagePolicy, policyProblems, ruleProblems, sourcePattern, splitPolicy, unreadable } from './policy.mjs';

const NAME = 'Content-Security-Policy', AT = '/((?!r/).*)';
const SITE_RULES = JSON.parse(readFileSync(new URL('../public/vercel.json', import.meta.url), 'utf8')).headers;
const BASE = SITE_RULES.find((r) => r.source === AT).headers[0].value;
const hash = (s) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;
const FIRST = '(self.__next_f=self.__next_f||[]).push([0])';
const DATA = 'self.__next_f.push([1,"\\u003cp\\u003e onclick=\\"x\\" "])';
const STYLE = '.a>b{color:red}';
const page = (extra = '') => `<!doctype html><html><head><style data-href="a>b">${STYLE}</style><script src="/a.js" async=""></script></head><body><p style="color:red" title="a > b">one=1</p><!--$-->${extra}<script>${FIRST}</script><script id="_R_">${DATA}</script></body></html>`;
const problems = (html, policy = pagePolicy(BASE, html), forms = []) => policyProblems(html, policy, BASE, isNextScript, (src) => src === '/a.js', forms);

test('a page gets the site policy plus a hash for each inline script and style block', () => {
  assert.equal(pagePolicy(BASE, page()), BASE
    .replace("script-src 'self'", `script-src 'self' ${hash(FIRST)} ${hash(DATA)}`)
    .replace("style-src 'self'", `style-src 'self' ${hash(STYLE)}; style-src-attr 'unsafe-inline'`));
  assert.deepEqual(problems(page()), []);
  assert.deepEqual(inlineParts(page()).scripts, [FIRST, DATA]);
});

test('a script or style block without its hash, and a hash without its script, are reported', () => {
  const policy = pagePolicy(BASE, page());
  assert.match(problems(page().replace('[0]', '[0] '), policy).join(), /script with no matching hash.*which nothing on the page uses.*unknown kind/s);
  assert.match(problems(page().replace('red}', 'blue}'), policy).join(), /style block with no matching hash/);
  assert.match(problems(page(), policy.replace("script-src 'self'", `script-src 'self' ${hash('gone')}`)).join(), /which nothing on the page uses/);
});

test('a policy may not be looser than its hashes', () => {
  const policy = pagePolicy(BASE, page());
  for (const [from, to] of [["script-src 'self'", "script-src 'self' 'unsafe-inline'"], ["style-src 'self'", "style-src 'self' 'unsafe-inline'"], ["script-src 'self'", "script-src 'self' https://example.com"], ["connect-src 'self'", 'connect-src *'], ["; frame-ancestors 'none'", '']]) {
    assert.ok(policy.includes(from), from);
    assert.notDeepEqual(problems(page(), policy.replace(from, to)), [], to);
  }
  assert.notDeepEqual(problems(page(), `${policy}; script-src *`), []);
  assert.throws(() => pagePolicy(BASE.replace("script-src 'self'", 'script-src *'), page()), /script-src/);
});

test('markup that could run or lead elsewhere is reported', () => {
  for (const extra of ['<img src="/x" onerror="x()">', "<img src=/x OnError='x()'>", '<b title="a > b" onclick=x()>', '<svg/onload=x()>', '<base href="https://example.com/">', '<meta http-equiv="refresh" content="0">', '<iframe src="/x"></iframe>', '<object data="/x"></object>', '<!-- <b> -->', '<script>alert(1)</script>', '<script type="module">x</script>', '<script>']) {
    assert.notDeepEqual(problems(page(extra)), [], extra);
  }
  for (const extra of ['<p>on = 1, onclick="x()"</p>'.replaceAll('"', '&quot;'), '<a href="/on=1">on</a>', '<p title="x onclick=1">y</p>', '<!-- --><!--/$-->']) assert.deepEqual(problems(page(extra)), [], extra);
});

test('markup that can be read two ways is refused', () => {
  const refused = ['<p title=a"b><meta http-equiv=refresh content="0;url=/x" y="></p>', '<style></style/>', '</style/>', '<title>"</title><p title="><b onclick=x()>">', '<textarea>"</textarea>', '<textarea><!--</textarea>',
    '<script "src">x</script>', "<p title='a'>b</p>", '<p title=a>b</p>', '<p "a">b</p>', '<p title = "a">b</p>', '<p title="a"id="b">c</p>', '<svg><style><img></style></svg>', '<noscript>a</noscript>', '<template>a</template>', '<plaintext>',
    '<xmp>a</xmp>', '<!-- > -->', '<!-->', '<!--a--!>', '<!-- a', '<![CDATA[a]]>', '<!ENTITY a>', '<?a?>', '</ p>', '</p a>', '<p', '<p title="a', '<', '< p>', '<svg/onload=x()>'];
  for (const extra of refused.filter((x) => !x.startsWith('<title>'))) {
    assert.notEqual(unreadable(page(extra)), null, extra);
    assert.match(problems(page(extra)).join('\n'), /can't read exactly/, extra);
  }
  // A quote inside a title is only text, and what follows it is still read as a browser reads it.
  assert.equal(unreadable(page('<title>"</title>')), null);
  assert.match(problems(page('<title>"</title><b onclick="x()">c</b><p title="d">e</p>')).join(), /attribute onclick/);
  assert.match(problems(page('<title>"</title><meta http-equiv="refresh" content="0">')).join(), /http-equiv/);
  for (const extra of ['<br/>', '<input disabled="" checked/>', '<svg viewBox="0 0 1 1"><path d="M0 0"/></svg>', '<as-avatar src="/x/"></as-avatar>', '<p title="it\'s > <b>">a > b</p>', '<!--/$-->', '<P CLASS="a">b</P>', '<title data-a="b">c</title>']) assert.deepEqual(problems(page(extra)), [], extra);
});

test('a longer tag name is not a script or a style, so what follows it is still checked', () => {
  for (const name of ['script-x', 'style-x', 'scripts', 'SCRIPT-X']) {
    for (const [extra, problem] of [['<meta http-equiv="refresh" content="0">', /http-equiv/], ['<form action="/x"></form>', /its forms are/], ['<b onclick="x()">c</b>', /attribute onclick/], ['<script>alert(1)</script>', /unknown kind/]]) {
      assert.match(problems(page(`<${name} src="/a.js">${extra}`)).join(), problem, `${name} ${extra}`);
    }
  }
  assert.deepEqual(inlineParts('<script-x>a</script><style-x>b</style>'), { scripts: [], styles: [], rest: '<script-x>a</script><style-x>b</style>' });
});

test('a page loads only the script files it may, and has no form it is not listed with', () => {
  for (const extra of ['<script src="/b.js"></script>', '<script src="https://example.com/a.js"></script>', '<script src="//example.com/a.js"></script>', '<script src=""></script>', '<script src></script>', '<script src="/a.js?x"></script>',
    '<script src="/a.js" src="/b.js"></script>', '<script src="/b.js" src="/a.js"></script>', `<svg><script href="/b.js">${FIRST}</script></svg>`]) assert.match(problems(page(extra)).join(), /isn't one these pages load/, extra);
  assert.deepEqual(problems(page('<script src="/a.js" defer=""></script>')), []);
  assert.match(problems(page('<p title="a" title="b">c</p>')).join(), /attribute twice/);
  assert.match(problems(page('<form action="/x"></form>')).join(), /its forms are/);
});

test('only the scripts Next.js writes are known, and only when their data is plain JSON', () => {
  const chunks = '(globalThis["TURBOPACK"] || (globalThis["TURBOPACK"] = [])).push({"otherChunks":["static/chunks/a1.js"],"runtimeModuleIds":[7]});\n';
  for (const ok of [FIRST, DATA, chunks]) assert.equal(isNextScript(ok), true, ok);
  for (const no of ['', 'alert(1)', `${FIRST};alert(1)`, 'self.__next_f.push([1,alert(1)])', 'self.__next_f.push([1,"a"]);alert([1])', 'self.__next_f.push([1,"a"],[alert(1)])', "self.__next_f.push([1,'a'])", 'self.__next_f.push([2,"a"])', 'self.__next_f.push([1,"a",3])',
    chunks.replace('static/chunks/a1.js', 'https://example.com/a.js'), chunks.replace('static/chunks/a1.js', 'static/chunks/../a.js'), chunks.replace('[7]', '[alert(1)]'), chunks.replace('{', '{"x":1,')]) assert.equal(isNextScript(no), false, no);
  for (const f of ['7', 'null', '["static/chunks/a1.js"]', '{}']) assert.equal(isNextScript(chunks.replace('"static/chunks/a1.js"', f)), false, f);
  assert.equal(isNextScript(chunks, (path) => path === '/_next/static/chunks/a1.js'), true);
  assert.equal(isNextScript(chunks, () => false), false);
});

test('a page has exactly the forms it is listed with', () => {
  const form = `${NAME_FORM}<input></form>`, all = pagePolicy(BASE, page(form));
  assert.deepEqual(problems(page(form), all, [NAME_FORM]), []);
  assert.match(problems(page(), pagePolicy(BASE, page()), [NAME_FORM]).join(), /its forms are \[\], not/);
  for (const other of [`${form}${form}`, form.replace('>', ' action="/x">'), form.replace('role="search" ', ''), form.replace('<form', '<FORM'), form.replace('<form ', '<form  '), `${form}<form></form>`, '<form></form>']) assert.match(problems(page(other), undefined, [NAME_FORM]).join(), /its forms are/, other);
  assert.match(problems(page(form)).join(), /its forms are .*, not \[\]/);
  assert.deepEqual(NEXT_PAGES.filter((p) => formsOn(p).length === 0), ['/docs', '/agents']);
  assert.equal(NEXT_PAGES.filter((p) => formsOn(p).join() === NAME_FORM).length, 20);
});

test('structured data is known only as plain JSON for schema.org', () => {
  assert.equal(isInline('{"@context":"https://schema.org","@type":"WebPage"}'), true);
  assert.equal(isInline(FIRST), true);
  for (const no of ['{"a":1}', '[]', 'null', 'alert(1)', '{"@context":"https://schema.org"};alert(1)', '{"@context":"https://example.com"}']) assert.equal(isInline(no), false, no);
});

const OWN = new Map(NEXT_PAGES.map((path) => [path, `policy of ${path}`]));
const SPLIT = splitPolicy(SITE_RULES, NAME, AT, OWN);
const OTHERS = ['/', '/index', '/buddy', '/404', '/nowhere/', '/b/sheer-churro', '/api/claim', '/api/link', '/assets/link.js', '/setup/claude.md', '/setup/link.md', '/vercel.json', '/_next/static/chunks/a.js', '/r', '/r/', '/r/PUBLISHED.json', '/r/1.8.1/av/0x0/tile.svg', '/r/docs', '/r/setup/claude', '/rx', ...NEXT_PAGES.flatMap(nearMisses)];
const expected = expectedPolicy(BASE, SITE_RULES, OWN);
const check = (rules, addresses = [...NEXT_PAGES, ...OTHERS]) => ruleProblems(rules, NAME, expected, addresses);
const skip = SPLIT.find((r) => r.source.startsWith('/((?!'));
const withSkip = (source) => SPLIT.map((r) => (r === skip ? { ...r, source } : r));

test('every address gets one policy: a page its own, r/ as today, all others the site policy', () => {
  assert.deepEqual(check(SPLIT), []);
  assert.equal(SPLIT.length, SITE_RULES.length + 22);
  assert.match(skip.source, /^\/\(\(\?!r\/\|\(\?:docs\|agents\|setup\|.*\)\$\)\.\*\)$/);
  assert.deepEqual(skip.headers, [{ key: NAME, value: BASE }]);
  for (const [i, r] of SITE_RULES.entries()) if (r.source !== AT) assert.deepEqual(SPLIT[i], r);
  assert.deepEqual([expected('/r/a.png'), expected('/r/a.svg').length, expected('/docs'), expected('/docs/')], [[], 1, ['policy of /docs'], [BASE]]);
});

test('the six other headers for every address still reach the pages', () => {
  const all = SPLIT.filter((r) => r.source === '/(.*)');
  assert.equal(all.length, 1);
  assert.deepEqual(all[0].headers.map((h) => h.key), ['X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy', 'X-Frame-Options', 'Strict-Transport-Security', 'Cross-Origin-Opener-Policy']);
  for (const { key, value } of all[0].headers) assert.deepEqual(ruleProblems(SPLIT, key, () => [value], NEXT_PAGES), [], key);
});

test('a broken skip list is reported', () => {
  const broken = {
    'a page left out': skip.source.replace('docs|', ''),
    'an address too many': skip.source.replace('docs|', 'docs|buddy|'),
    'no end': skip.source.replace(')$)', '))'),
    'r/ not left out': skip.source.replace('r/|', ''),
    'no list': '/(.*)',
    'nothing left': '/((?!).*)',
  };
  for (const [what, source] of Object.entries(broken)) {
    assert.notEqual(source, skip.source, what);
    assert.notDeepEqual(check(withSkip(source)), [], what);
  }
  assert.match(check(withSkip(broken['no end']), ['/docs/x']).join(), /\/docs\/x: matches 0 rules/);
  assert.match(check(withSkip(broken['a page left out'])).join(), /\/docs: matches 2 rules/);
  assert.match(check(SPLIT.filter((r) => r.source !== '/agents')).join(), /\/agents: matches 0 rules/);
  assert.match(check(SPLIT.map((r) => (r.source === '/agents' ? { ...r, headers: [{ key: NAME.toLowerCase(), value: 'x' }] } : r))).join(), /\/agents: gets a/);
});

test('only plain addresses and sources that can be read are taken', () => {
  for (const path of ['/a(b)/', '/a:b/', '/a|b/', '/a*', 'a/', '/a b/']) assert.throws(() => splitPolicy(SITE_RULES, NAME, AT, new Map([[path, 'x']])), /not a plain address/, path);
  assert.throws(() => splitPolicy([...SITE_RULES, SITE_RULES.find((r) => r.source === AT)], NAME, AT, OWN), /expected one rule/);
  assert.throws(() => splitPolicy(SITE_RULES.filter((r) => r.source !== AT), NAME, AT, OWN), /expected one rule/);
  assert.throws(() => splitPolicy(SITE_RULES, NAME, '/(.*)', OWN), /expected one rule/);
  for (const source of ['/:path', '/a*', '/(a', '/(a)?', '/{a}', '/a)']) assert.throws(() => sourcePattern(source), new RegExp('bracket|read'), source);
  assert.ok(sourcePattern('/(.*)\\.mjs').test('/a/b.mjs') && !sourcePattern('/(.*)\\.mjs').test('/a/bxmjs'));
});
