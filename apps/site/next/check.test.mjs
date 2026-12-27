import test from 'node:test';
import assert from 'node:assert/strict';
import { linkProblems, pageProblems, sourceProblems } from './check.mjs';

test('the built pages are exactly the listed ones', () => {
  assert.deepEqual(pageProblems(['/docs.html', '/docs.txt', '/404.html', '/_not-found.html', '/_not-found/x.html'], ['/docs']), []);
  assert.match(pageProblems(['/docs.html', '/extra.html'], ['/docs'])[0], /^\/extra: built, but not/);
  assert.match(pageProblems([], ['/docs'])[0], /^\/docs: in pages\.mjs, but not built/);
});

test('a page loads only files the site has', () => {
  const has = (f) => f === '/a.js';
  assert.deepEqual(sourceProblems('<script src="/a.js?v=1"></script><script>1</script><link rel="canonical" href="https://blockbuddies.io/docs">', has), []);
  for (const bad of ['<script src="/b.js">', '<script src="https://example.com/a.js">', '<img src="//example.com/a.js">', '<link rel="stylesheet" href="/b.css">']) assert.equal(sourceProblems(bad, has).length, 1, bad);
});

test('our own code never uses a link that skips the page load', () => {
  assert.deepEqual(linkProblems("import { PageLink } from '@/components/link'"), []);
  for (const bad of ["import Link from 'next/link'", "import Form from 'next/form'", 'const r = useRouter()']) assert.equal(linkProblems(bad).length, 1, bad);
});
