// Tests for join.mjs on the real builds: a page or file that isn't as expected stops the join, and changes nothing.
//   node apps/site/build.mjs --changed --without-next && npm run build --prefix apps/site/next     (first)
//   node --test apps/site/join.test.mjs
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { address, files } from './checks/pages.mjs';
import { NAME_FORM, joinPages } from './join.mjs';
import { NEXT_PAGES } from './next/pages.mjs';

const at = (dir) => fileURLToPath(new URL(dir, import.meta.url));
let dir;
before(() => { dir = mkdtempSync(join(tmpdir(), 'site-join-')); });
after(() => rmSync(dir, { recursive: true, force: true }));

/** Joins with the Next.js build changed by `change`, and gives the problems as one text. */
function joined(change = {}, site = at('./dist')) {
  const [next, out] = [join(dir, 'next'), join(dir, 'out')];
  rmSync(next, { recursive: true, force: true });
  cpSync(at('./next/out'), next, { recursive: true });
  for (const [f, to] of Object.entries(change)) {
    const file = join(next, f);
    if (to === null) { rmSync(file); continue; }
    const text = typeof to === 'function' ? to(readFileSync(file, 'utf8')) : to;
    if (typeof to === 'function') assert.notEqual(text, readFileSync(file, 'utf8'), `the change to ${f} changes something`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  const { problems } = joinPages(site, next, out);
  assert.equal(existsSync(out), problems.length === 0, 'a join with a problem writes nothing');
  assert.equal(existsSync(`${out}.partial`), false);
  return problems.join('\n');
}
const add = (text) => (html) => html.replace('</main>', `${text}</main>`);

test('without the documentation pages, the built site has no file for them', () => {
  const now = files(at('./dist'));
  assert.deepEqual(now.filter((f) => NEXT_PAGES.includes(address(f)) || f.startsWith('/_next/')), []);
});

test('stops when the site has a file of its own for one of the pages', () => {
  const site = join(dir, 'site');
  cpSync(at('./dist'), site, { recursive: true });
  writeFileSync(join(site, 'setup/index.html'), '<p>x</p>');
  assert.match(joined({}, site), /^\/setup\/index\.html: the site has a file of its own for \/setup, which next\/ builds$/);
  rmSync(site, { recursive: true });
});

test('the pages as built are joined, and only one file answers for /setup', () => {
  assert.equal(joined(), '');
  const now = files(join(dir, 'out'));
  assert.deepEqual([now.includes('/setup.html'), now.includes('/setup/index.html'), now.some((f) => /not-found|^\/setup\/.*\.txt$/.test(f))], [true, false, false]);
  rmSync(join(dir, 'out'), { recursive: true });
});

const cases = [
  ['a page that is missing', { 'docs.html': null }, /\/docs\.html: not built/],
  ['a page that is not listed', { 'extra.html': '<p>x</p>' }, /\/extra\.html: not a kind of file/],
  ['a file of another kind', { 'api/claim.mjs': 'x' }, /\/api\/claim\.mjs: not a kind of file/],
  ['a script it does not know', { 'docs.html': add('<script>alert(1)</script>') }, /\/docs: an inline script of an unknown kind/],
  ['a script from elsewhere', { 'docs.html': add('<script src="https://example.com/a.js"></script>') }, /\/docs: a script from/],
  ['an event attribute', { 'agents.html': add('<b onclick="x()">x</b>') }, /\/agents: <b> has the attribute onclick/],
  ['a form on /docs', { 'docs.html': add(`${NAME_FORM}</form>`) }, /\/docs: its forms are/],
  ['a second form on a setup page', { 'setup/slack.html': add(`${NAME_FORM}</form>`) }, /\/setup\/slack: its forms are/],
  ['a setup page without its form', { 'setup.html': (html) => html.replaceAll(NAME_FORM, '<div>') }, /\/setup: its forms are \[\]/],
  ['structured data that is not marked as data', { 'docs.html': add('<script>{"@context":"https://schema.org","x":1}</script>') }, /\/docs: structured data in a script that isn't marked/],
  ['a heading target that is gone', { 'docs.html': (html) => html.replaceAll('id="core"', 'id="kernel"') }, /\/docs#core: published before/],
];
for (const [what, change, expected] of cases) test(`stops at ${what}`, () => assert.match(joined(change), expected));
