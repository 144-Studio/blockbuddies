import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { differences } from './compare.mjs';

const today = readFileSync(join(import.meta.dirname, '../public/docs.html'), 'utf8');
const swap = (from, to) => { assert.ok(today.includes(from), from); return today.replaceAll(from, to); };

test('the same page has no differences', () => assert.deepEqual(differences('/docs', today, today), []));

test('a changed word, header, footer, contents list or search tag is found', () => {
  assert.match(differences('/docs', today, swap('Three layers', 'Four layers')).join(), /words or markup/);
  assert.match(differences('/docs', today, swap('</header>', '<b>x</b></header>')).join(), /header isn't today's/);
  assert.match(differences('/docs', today, swap('</footer>', '<b>x</b></footer>')).join(), /footer isn't today's/);
  assert.match(differences('/docs', today, swap('href="#mcp"', 'href="#other"')).join(), /contents list has no "MCP tool"/);
  assert.notDeepEqual(differences('/docs', today, swap('<title>', '<title>New ')), []);
});

test('a setup page, whose words are in <main>, is compared too', () => {
  const setup = readFileSync(join(import.meta.dirname, '../public/setup/x.html'), 'utf8');
  assert.deepEqual(differences('/setup/x', setup, setup), []);
  assert.match(differences('/setup/x', setup, setup.replace('Limits</h2>', 'Limit</h2>')).join(), /words or markup/);
});

test('a page that was not built is a difference', () => assert.notDeepEqual(differences('/docs', today, ''), []));
