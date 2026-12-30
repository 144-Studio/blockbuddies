// The claim service's upload folder. Run after `node bundle.mjs`:  node --test apps/claim-api/upload.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { uploadProblems } from './upload.mjs';

const at = p => fileURLToPath(new URL(p, import.meta.url));
const LIST = readFileSync(at('approved.sha256'), 'utf8');
const json = p => JSON.parse(readFileSync(at(p), 'utf8'));

test('the folder holds the three approved files and the settings, and nothing else', () => {
  assert.deepEqual(LIST.trim().split('\n').map(l => l.slice(66)), ['api/claim.mjs', 'api/link.mjs', 'api/name.mjs']);
  assert.deepEqual(uploadProblems(at('.deploy'), LIST, at('vercel.json')), []);
});

test('a file that is changed, missing or extra is reported', t => {
  const dir = mkdtempSync(join(tmpdir(), 'claim-upload-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const after = change => {
    rmSync(dir, { recursive: true, force: true });
    cpSync(at('.deploy'), dir, { recursive: true });
    change();
    return uploadProblems(dir, LIST, at('vercel.json'));
  };
  assert.deepEqual(after(() => writeFileSync(join(dir, 'api/claim.mjs'), 'x')), ['not the approved file: api/claim.mjs']);
  assert.deepEqual(after(() => writeFileSync(join(dir, 'vercel.json'), '{}')), ['not the approved file: vercel.json']);
  assert.deepEqual(after(() => rmSync(join(dir, 'api/link.mjs'))), ['missing: api/link.mjs']);
  assert.deepEqual(after(() => writeFileSync(join(dir, 'package.json'), '{}')), ['not expected: package.json']);
  assert.deepEqual(after(() => writeFileSync(join(dir, 'api/.env'), '')), ['not expected: api/.env']);
});

test('answers carry the same headers as the site, and each route has its limits', () => {
  const { headers, functions, ...rest } = json('vercel.json');
  const site = json('../site/public/vercel.json').headers;
  const of = source => site.find(r => r.source === source).headers;
  assert.deepEqual(headers, [{ source: '/(.*)', headers: [...of('/(.*)'), ...of('/((?!r/).*)')] }]);
  assert.deepEqual(functions, Object.fromEntries([['name', 10], ['claim', 60], ['link', 60]].map(([f, s]) => [`api/${f}.mjs`, { maxDuration: s, memory: 1024 }])));
  assert.deepEqual(rest, { cleanUrls: true, trailingSlash: false });
});
