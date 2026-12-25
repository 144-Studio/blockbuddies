// avatar.json (the Avatar Spec manifest) vs the files it describes. Run: node test/avatar.test.mjs
// A failing hash means a shipped file changed: re-hash it in avatar.json in the same commit.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { RENDERER_VERSION } from '../src/render.js';
import { NAME_PREFIX, NICKNAME_LABEL } from '../src/names.js';

const root = new URL('../', import.meta.url);
const read = p => readFileSync(new URL(p, root));
const manifest = JSON.parse(read('avatar.json')), pkg = JSON.parse(read('package.json'));

let failed = 0, passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

test('every integrity hash matches its file', () => {
  for (const [p, want] of Object.entries(manifest.integrity)) {
    const got = `sha384-${createHash('sha384').update(read(p)).digest('base64')}`;
    assert(got === want, `${p}: file is ${got}, avatar.json says ${want}`);
  }
});
test('integrity covers every src/ file and TRADEMARKS.md', () => {
  for (const p of [...readdirSync(new URL('src/', root)).map(f => `src/${f}`), 'TRADEMARKS.md']) assert(manifest.integrity[p], `${p} has no hash`);
});
test('avatar.json ships, and its versions, prefix and label match the package', () => {
  assert(pkg.files.includes('avatar.json') && pkg.exports['./avatar.json'] === './avatar.json', 'avatar.json is not in files and exports');
  assert(manifest.upstream.version.startsWith(`blockbuddies ${pkg.version} `), `upstream.version is ${manifest.upstream.version}`);
  assert(manifest.$comment.includes(RENDERER_VERSION), `$comment does not name ${RENDERER_VERSION}`);
  assert(manifest.seed.prefix === NAME_PREFIX && manifest.seed.defaultName.label === NICKNAME_LABEL, 'seed prefix or label differs from src/names.js');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
