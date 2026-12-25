// Release guard (security conditions): no install-time scripts, zero runtime dependencies,
// and the shipped files are only src/ + avatar.json + docs. Run in CI and before `npm pack`.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// The import check uses Node's module parser (vm.SourceTextModule), which needs a flag.
// Re-run this file with it, so `npm run check` stays a plain `node scripts/check-package.mjs`.
if (!vm.SourceTextModule) {
  const r = spawnSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', fileURLToPath(import.meta.url)], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const bad = [];

const LIFECYCLE = ['preinstall', 'install', 'postinstall', 'prepare', 'preprepare', 'postprepare', 'prepublish', 'prepack', 'postpack', 'preuninstall', 'uninstall', 'postuninstall'];
for (const s of Object.keys(pkg.scripts || {})) if (LIFECYCLE.includes(s)) bad.push(`lifecycle script "${s}" is not allowed`);
for (const f of ['dependencies', 'peerDependencies', 'optionalDependencies', 'bundleDependencies', 'bundledDependencies']) {
  const d = pkg[f];
  if (d && (Array.isArray(d) ? d.length : Object.keys(d).length)) bad.push(`${f} must be empty (zero runtime deps)`);
}
if (pkg.gypfile) bad.push('gypfile is not allowed');
if (pkg.sideEffects !== false) bad.push('sideEffects must be false');
if (pkg.type !== 'module') bad.push('type must be "module"');

// What npm would ship: only src/*.js plus avatar.json, package.json, README, LICENSE, TRADEMARKS.md.
const out = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { encoding: 'utf8', cwd: new URL('..', import.meta.url) }));
const files = out[0].files.map(f => f.path);
const allowed = p => /^src\/[a-z-]+\.js$/.test(p) || ['avatar.json', 'package.json', 'README.md', 'LICENSE', 'TRADEMARKS.md'].includes(p);
for (const p of files) if (!allowed(p)) bad.push(`unexpected file in the package: ${p}`);
if (files.some(p => p.includes('binding.gyp'))) bad.push('binding.gyp would trigger an implicit install script');

// No source file may import anything but its siblings (zero deps, no Node built-ins).
// Static imports come from Node's own module parser (every form: multi-line, bare, export-from),
// so there's no regex to fool. import(), require() and import.meta are matched in the raw source,
// comments included, so those fail closed.
for (const p of files.filter(p => p.startsWith('src/'))) {
  const src = readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const mod = new vm.SourceTextModule(src, { identifier: p });
  const specs = mod.moduleRequests ? mod.moduleRequests.map(r => r.specifier) : mod.dependencySpecifiers;
  for (const sp of specs) if (!/^\.\/[a-z-]+\.js$/.test(sp)) bad.push(`${p} imports "${sp}"`);
  if (/\bimport\s*\(/.test(src)) bad.push(`${p} has a dynamic import`);
  if (/\brequire\s*\(/.test(src)) bad.push(`${p} calls require()`);
  if (/\bimport\.meta\b/.test(src)) bad.push(`${p} uses import.meta`);
}

if (bad.length) { console.error(bad.map(b => `FAIL ${b}`).join('\n')); process.exit(1); }
console.log(`ok   ${files.length} files, no install scripts, zero runtime deps, src imports siblings only`);
