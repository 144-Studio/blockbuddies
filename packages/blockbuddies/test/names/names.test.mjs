// Block Buddies names v1 (FROZEN v1 2026-10-21): tests and freeze guards. A failing pin means identity changed: do not re-pin, make a v2.  Run: node test.mjs  (Node 18+)
// Imports build/genome.js for the round trip only; names.js itself has no imports.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import * as N from '../../src/names.js';
import { problems, SIZE } from './build-lists.mjs';
import { WORD_RE, blockedBy, MADE_UP_NAMES, NAME_EXCEPTIONS } from './rules.mjs';
import { genome, hashFromId as genomeHashFromId, sha256Hex as genomeSha, stream as genomeStream, traitLine } from '../../src/genome.js';

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('  FAIL', msg); } };
const eq = (a, b, msg) => ok(a === b, `${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
const section = s => console.log(`\n## ${s}`);
const sha = s => createHash('sha256').update(s).digest('hex');

// ---------------------------------------------------------------- pins (freeze guards)
const PIN_LISTS = '5e1a3abb4a485a99';        // sha256(a.txt + b.txt), first 16 hex (frozen v1 2026-10-21)
const PIN_GENERATOR = '5a8e206f46b5c59c';    // sha256 of nicknameForId("buddy-0".."buddy-9999"), first 16 hex (frozen v1 2026-10-21)
const GOLDEN = [                       // [name, nameHash(name)]
  ['Brass Otto', '0x4f7857573d121112474507868c95e98e2cbb66d73cc61e786482793f28ed9bb0'],
  ['Static Mochi', '0xfd053e1a724f808db31d476704f574ced75712f30dbf5556175cd975ef58f2c7'],
  ['Velvet Rook', '0xe3fbd2e778ba6d861381d0f67911234ee27c0eaed93a8c43f8be1d123ef8ce1d'],
  ['brass otto ii', '0x1bed82818b10bebc4db8c9b59e54d49f0180d315cb6fb2a449bda40d9cbdb0d7'],
  ['Cody P. Grammer', '0x854835942f1d014a64a728ccde18b158d993bddd27720005b16ab69a23486bf7'],
  ['DorkBot', '0x701d5fea063a8f32a25fbe97989b82004c40a2111c39c1f0d02d7ce596d4d58c'],
  ['Block Buddies', '0xa3916df4bee87fa038ccdf26a48c844d88a22a38f24f6f93dc9696a761c8083c'],
  ['ロボ', '0xc98f14bac31961a8df4e01558e8c70724b13173fa74df63488519a5b147b6c47'],
  ['🤖', '0x8ad614fe5388e3359a6fc797171ba6eb7ed3c57591d9a4232dbf1dce9b260438'],
  ['Trench Trawler', '0xc142dbcccf64a86e52a8db0cf89b652705037cccee2b6087338ea15496d51720'], // cody-p-grammer's default
];

// ---------------------------------------------------------------- FREEZE (names v1, 2026-10-21)
// Any edit to a list, the order, the prefix, the stream label, the pair filter or OVERRIDES fails
// here. Do not re-pin: growth = a v2 generator with a new label (see NAMES.md).
section('freeze: names v1 (FROZEN 2026-10-21)');
const FROZEN = {
  aTxt: '1c2de282c84b2d7eee901639f997a4f3a7cb7b36b5880179929237530378a6e8',
  bTxt: 'a10aaa4a7bff39aa3e236fbaa3726cf8c0cd1227d3af8ff738402acf46205821',
  junction: '08c5605bb484f5a4f72ddc99d89bd2583aedd48561fefd50fe0d11960690495d', // sha256(JUNCTION.join(' '))
  badPairs: '5806a22f69cd27602234ea8abc1c3556f160edfb85048aedcab7a63e379de49a', // sha256(sorted BAD_PAIRS joined by '|')
};
{
  const rd = f => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
  eq(sha(rd('lists/a.txt')), FROZEN.aTxt, 'FROZEN lists/a.txt sha256');
  eq(sha(rd('lists/b.txt')), FROZEN.bTxt, 'FROZEN lists/b.txt sha256');
  eq(N.NAME_PREFIX, 'blockbuddies/name/v1:', 'FROZEN nameHash prefix');
  eq(N.NICKNAME_LABEL, 'nickname', 'FROZEN nickname stream label');
  eq(N.NAMES_VERSION, 1, 'FROZEN names version');
  eq(N.JUNCTION.length, 53, 'FROZEN junction string count');
  eq(sha(N.JUNCTION.join(' ')), FROZEN.junction, 'FROZEN junction strings');
  eq(N.BAD_PAIRS.size, 47, 'FROZEN blocked pair count');
  eq(sha([...N.BAD_PAIRS].sort().join('|')), FROZEN.badPairs, 'FROZEN blocked pairs');
  eq(JSON.stringify(N.OVERRIDES), '{}', 'FROZEN OVERRIDES is empty (each later addition updates this test and NAMES.md)');
  ok(N.NAMES_VERSION_LABEL.includes('FROZEN'), 'version label says FROZEN');
  for (const [id, want] of [['01M50863DN00K3ZHNYBGCJR1P1', 'Trench Trawler'], ['01M50ZCM5KZF236JGK50H6HFJM', 'Core Sloth'],
    ['01KJC0PNJC4PC1JXSXT0J3R0TV', 'Polar Sarge'], ['01M3MXFBH3GV2STGTJSG6Q0SV2', 'Booster Quest'], ['01M560EBK9KE4GXVC299ZMK3P6', 'Lucid Volt']])
    eq(N.nicknameForId(id), want, `testnet v2 Named default for ${id}`);
  for (const g of ['Sheer Churro', 'Robust Trike', 'Island Fader', 'Wedge Jix', 'Realm Kex', 'Gritty Sphinx', 'Dapper Lesath',
    'Ellipse Zook', 'Storm Tango', 'Folk Lobbit', 'Backup Scarab', 'Spiffy Cogkin']) ok(N.isGenerated(g), `testnet v2 Genesis "${g}" is still generated`);
  for (const w of ['zib', 'zub', 'zobo', 'kox', 'zex', 'zux']) ok(!N.LIST_B.includes(w), `"${w}" was swapped out before the freeze`);
}

// ---------------------------------------------------------------- lists
section('lists');
const aTxt = fs.readFileSync(new URL('lists/a.txt', import.meta.url), 'utf8');
const bTxt = fs.readFileSync(new URL('lists/b.txt', import.meta.url), 'utf8');
const A = aTxt.trim().split('\n'), B = bTxt.trim().split('\n');
eq(A.length, SIZE, 'list A size'); eq(B.length, SIZE, 'list B size');
ok(A.join() === N.LIST_A.join(), 'names.js embeds lists/a.txt in order');
ok(B.join() === N.LIST_B.join(), 'names.js embeds lists/b.txt in order');
ok(A.every((w, i) => i === 0 || A[i - 1] < w), 'list A is sorted (frozen order)');
ok(B.every((w, i) => i === 0 || B[i - 1] < w), 'list B is sorted (frozen order)');
ok([...A, ...B].every(w => WORD_RE.test(w)), 'every word is a-z, 2..7 letters');
const probs = problems(A, B);
ok(probs.length === 0, `curation rules (blocklists, syllables, disjoint): ${probs.slice(0, 5).join('; ')}`);
ok(!B.some(w => N.ROMAN.includes(w)) && !A.some(w => N.ROMAN.includes(w)), 'no list word is a roman numeral');
// The given-name rule, with a made-up set (rules.mjs): it catches a listed word and spares only "otto".
const isGiven = w => `B: "${w}" is a given name`;
for (const w of MADE_UP_NAMES) ok(problems(A, [...B, w]).includes(isGiven(w)), `the given-name check catches made-up "${w}" in B`);
ok(!problems(A, B, new Set(['otto'])).includes(isGiven('otto')), 'the given-name check lets "otto" through');
ok(B.includes('otto') && NAME_EXCEPTIONS.size === 1, '"otto" is the one documented exception');
for (const w of ['karma', 'bodhi', 'totem', 'rogue', 'hacker', 'sneaky', 'glitchy', 'wonky']) ok(blockedBy(w), `"${w}" is blocked (sacred or untrustworthy)`);
for (const w of ['imp', 'rascal', 'scamp']) ok(B.includes(w), `warm mischief "${w}" stays`);
for (const w of ['puckish', 'cheeky', 'dizzy']) ok(A.includes(w), `"${w}" stays in A`);
const listPin = sha(aTxt + bTxt).slice(0, 16);
eq(listPin, PIN_LISTS, 'list fingerprint (lists are frozen)');
console.log(`  A ${A.length} x B ${B.length} = ${A.length * B.length} pairs; list fingerprint ${listPin}`);

// ---------------------------------------------------------------- blocklist and pair filter
section('blocklist and pair filter');
for (const w of ['crimson', 'teal', 'offline', 'thinking', 'codex', 'bolt', 'kilo', 'cursor', 'kill', 'weed', 'dot', 'mono']) ok(blockedBy(w), `"${w}" is blocked`);
let rejected = 0;
for (const a of A) for (const b of B) if (!N.pairAllowed(a, b)) rejected++;
const ALLOWED = A.length * B.length - rejected;
console.log(`  pair filter rejects ${rejected} of ${A.length * B.length}; ${ALLOWED} names can be generated`);
ok(rejected < 2000, 'pair filter rejects under 0.2% of pairs');
for (const p of N.BAD_PAIRS) {
  const [a, b] = p.split(' ');
  ok(N.LIST_A.includes(a) && N.LIST_B.includes(b), `bad pair "${p}" is a real A x B pair (no dead entries)`);
  ok(!N.pairAllowed(a, b) && !N.isGenerated(p), `bad pair "${p}" is rejected`);
}
for (const [a, b, why] of [['era', 'peanut', 'rape'], ['vapor', 'nacho', 'porn'], ['airlock', 'ike', 'kike'], ['cloudy', 'kea', 'dyke'], ['bamboo', 'badger', 'boob'], ['acorn', 'iggy', 'nigg']]) {
  ok(!N.pairAllowed(a, b), `junction "${a}${b}" is rejected (${why})`);
}
for (const n of ['Brass Otto', 'Static Mochi', 'Velvet Rook']) ok(N.isGenerated(n), `Dorian's example "${n}" is a generated name`);
ok(N.pairAllowed('glass', 'owl'), 'a bad word inside one word ("glass") is fine');
eq(Object.keys(N.OVERRIDES).length, 0, 'no overrides at freeze');

// ---------------------------------------------------------------- determinism
section('determinism');
const h0 = genomeHashFromId('01M50863DN00K3ZHNYBGCJR1P1');
eq(N.nickname(h0), N.nickname(h0), 'nickname(hash) is stable');
eq(N.nickname(h0), N.nickname(h0.toUpperCase().replace('0X', '0x')), 'hash case does not matter');
eq(N.nicknameForId('01M50863DN00K3ZHNYBGCJR1P1'), N.nickname(h0), 'nicknameForId = nickname(genome hashFromId)');
for (const s of ['', 'a', 'buddy-7', 'Ünïcødé ✓ 🤖', 'x'.repeat(200)]) eq(N.sha256Hex(s), genomeSha(s), `sha256 matches genome.js for ${JSON.stringify(s.slice(0, 12))}`);
for (const label of ['nickname', 'bb.hue', 'variant-accent']) {
  const r1 = N.stream(h0, label), r2 = genomeStream(h0, label);
  ok([0, 1, 2, 3, 4].every(() => r1() === r2()), `stream("${label}") matches genome.js byte for byte`);
}
ok(N.nickname(h0) !== N.nickname(genomeHashFromId('01M50ZCM5KZF236JGK50H6HFJM')), 'different agents, different nicknames');
let genFp = '';
for (let i = 0; i < 10000; i++) genFp += N.nicknameForId(`buddy-${i}`) + '\n';
const genPin = sha(genFp).slice(0, 16);
eq(genPin, PIN_GENERATOR, 'generator fingerprint (buddy-0..9999)');
console.log(`  generator fingerprint ${genPin}`);

// ---------------------------------------------------------------- normalize, display, suffix, mint
section('normalize, display, suffix, mint');
const same = [
  ['brass  otto!', 'Brass Otto'], ['  BRASS OTTO  ', 'brass otto'], ['Brass-Otto', 'brass otto'],
  ['brass_otto', 'Brass Otto'], ['Bráss Öttö', 'brass otto'], ['brass\totto', 'brass otto'],
  ['Brass Otto ii', 'BRASS OTTO II'], ['Ｂｒａｓｓ Ｏｔｔｏ', 'brass otto'], ["O'Brass", 'obrass'],
  ['Straße', 'strasse'], ['brass...otto', 'brass otto'],
];
for (const [x, y] of same) {
  eq(N.normalize(x), N.normalize(y), `normalize("${x}") = normalize("${y}")`);
  eq(N.nameHash(x), N.nameHash(y), `nameHash("${x}") = nameHash("${y}")`);
}
eq(N.normalize('brass  otto!'), 'brass otto', 'normalize form');
// pre-freeze review (2026-10-21): compatibility letters fold, invisibles vanish, normalize is idempotent
const same2 = [
  ['Brass Otto™', 'brass ottotm'], ['𝐁𝐫𝐚𝐬𝐬 𝐎𝐭𝐭𝐨', 'brass otto'], ['ℬrass Otto', 'brass otto'], ['STRAẞE', 'strasse'],
  ['O‘Brass', 'obrass'], ['O´Brass', 'obrass'], ['Oʻbrass', 'obrass'], ['O＇Brass', 'obrass'],
  ['brass­otto', 'brassotto'], ['brass​otto', 'brassotto'], ['brass‍otto', 'brassotto'],
  ['brass⁠otto', 'brassotto'], ['﻿brass otto', 'brass otto'], ['brass otto️', 'brass otto'],
  ['brassㅤotto', 'brassotto'], ['Brass\u{E0041}Otto', 'brassotto'], ['❤️', '❤'], ['brass otto Ⅱ', 'brass otto ii'],
];
for (const [x, want] of same2) eq(N.normalize(x), want, `normalize(${JSON.stringify(x)})`);
eq(N.normalize('👨‍👩‍👧'), '👨‍👩‍👧', 'a ZWJ inside an emoji sequence stays');
eq(N.normalize('🇺🇸'), '🇺🇸', 'flags are kept (they used to normalize to nothing)');
ok(N.normalize('🇺🇸 Otto') !== N.normalize('Otto'), 'a flag is part of the name');
ok(N.normalize('Тrench Trawler') !== 'trench trawler' && !N.isMintable('Тrench Trawler'), 'a Cyrillic look-alike is a different, unmintable name');
let idemBad = 0, upperBad = 0;
for (let cp = 0; cp < 0x30000; cp++) {
  if (cp >= 0xd800 && cp < 0xe000) continue;
  const n = N.normalize('a' + String.fromCodePoint(cp) + 'b');
  if (N.normalize(n) !== n) idemBad++;
  if (n !== n.toLowerCase()) upperBad++;
}
eq(idemBad, 0, 'normalize is idempotent for every code point up to U+2FFFF');
eq(upperBad, 0, 'normalize never leaves an upper-case letter');
for (const g of N.LIST_A.slice(0, 50).flatMap(a => N.LIST_B.slice(0, 50).map(b => `${a} ${b}`))) if (N.normalize(g) !== g) { ok(false, `generated "${g}" is already normalized`); break; }
for (const [a, b, why] of [['qubit', 'chum', 'bitch'], ['airship', 'imp', 'pimp'], ['zinc', 'elf', 'incel']]) ok(!N.pairAllowed(a, b), `junction "${a}${b}" is rejected (${why})`);

ok(N.normalize('brass otto') !== N.normalize('brassotto'), 'the space is significant');
ok(N.nameHash('Brass Otto') !== N.nameHash('Brass Otto II'), 'a suffix names a different buddy');
let threw = false; try { N.nameHash(' !!! '); } catch { threw = true; } ok(threw, 'nameHash rejects a name that is only punctuation');
eq(N.display('BRASS OTTO'), 'Brass Otto', 'display is Title Case, never all caps');
eq(N.display('brass otto iii'), 'Brass Otto III', 'display keeps a roman suffix upper case');
eq(N.display('xi'), 'Xi', 'a lone word is never treated as a suffix');
eq(N.withSuffix('Brass Otto', 1), 'Brass Otto', 'withSuffix n=1');
eq(N.withSuffix('brass otto', 2), 'Brass Otto II', 'withSuffix n=2');
eq(N.withSuffix('Brass Otto II', 10), 'Brass Otto X', 'withSuffix replaces an existing suffix');
threw = false; try { N.withSuffix('Brass Otto', 11); } catch { threw = true; } ok(threw, 'withSuffix caps at X');
eq(JSON.stringify(N.parseSuffix('Brass Otto IV')), '{"base":"brass otto","n":4}', 'parseSuffix');
for (const [x, want] of [['Brass Otto', true], ['brass otto ii', true], ['Captain Zoom', true], ['Café Bot', true],
  ['Brass Otto 2', false], ['ロボ', false], ['', false], ['a'.repeat(33), false], ['🤖', false]]) eq(N.isMintable(x), want, `isMintable("${x}")`);
const g0 = N.nicknameForId('buddy-1');
ok(N.isGenerated(g0) && N.isGenerated(g0.toUpperCase()), `isGenerated("${g0}")`);
ok(!N.isGenerated(g0 + ' II') && !N.isGenerated('Captain Zoom') && !N.isGenerated(N.LIST_B[0] + ' ' + N.LIST_A[0]), 'isGenerated rejects suffixes, custom names and B-A order');

// local collisions: find two ids that draw the same default and check the II rule
const seenName = new Map(); let pair = null;
for (let i = 0; !pair; i++) { const id = `agent-${i}`, n = N.nicknameForId(id); if (seenName.has(n)) pair = [seenName.get(n), id]; else seenName.set(n, id); }
const assigned = N.assignNicknames([pair[0], 'someone-else', pair[1]]);
eq(assigned[2].nickname, assigned[0].nickname + ' II', `later agent gets " II" (${pair.join(' & ')} both draw "${assigned[0].nickname}")`);
ok(assigned[0].hash !== assigned[2].hash, 'and so a different buddy');

// ---------------------------------------------------------------- golden vectors
section('nameHash golden vectors');
eq(GOLDEN.length, 10, '10 golden vectors pinned');
eq(N.nicknameForId('01M50863DN00K3ZHNYBGCJR1P1'), 'Trench Trawler', 'cody-p-grammer default nickname');
eq(N.nicknameForId('01M50ZCM5KZF236JGK50H6HFJM'), 'Core Sloth', 'designer default nickname');
for (const [n, h] of GOLDEN) eq(N.nameHash(n), h, `nameHash("${n}")`);

// ---------------------------------------------------------------- round trip with genome.js
section('round trip: nickname -> nameHash -> genome');
let rt = 0;
for (let i = 0; i < 300; i++) {
  const name = N.nicknameForId(`rt-${i}`), h = N.nameHash(name), g = genome(h);
  if (g.v === 1 && g.hash === h && traitLine(g) && JSON.stringify(genome(N.nameHash(name.toLowerCase() + '!')).features) === JSON.stringify(g.features)) rt++;
}
eq(rt, 300, 'genome(nameHash(nickname)) works and any spelling gives the same buddy');
const ex = N.nicknameForId('01M50863DN00K3ZHNYBGCJR1P1');
console.log(`  cody-p-grammer -> "${ex}" -> ${traitLine(genome(N.nameHash(ex)))}`);

// ---------------------------------------------------------------- distribution and collisions
section('distribution over 1,000,000 samples');
const S = 1_000_000;
const cntA = new Uint32Array(SIZE), cntB = new Uint32Array(SIZE);
const idxA = new Map(A.map((w, i) => [w, i])), idxB = new Map(B.map((w, i) => [w, i]));
const ids = new Uint32Array(S); // pair index a*1024+b, for collision counting
const t0 = Date.now();
for (let i = 0; i < S; i++) {
  const [a, b] = N.nicknamePair('0x' + sha(`sample-${i}`));
  const ia = idxA.get(a), ib = idxB.get(b);
  cntA[ia]++; cntB[ib]++; ids[i] = ia * SIZE + ib;
}
console.log(`  ${S} nicknames in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
const spread = c => { let mn = Infinity, mx = 0, chi = 0; const e = S / SIZE; for (const x of c) { mn = Math.min(mn, x); mx = Math.max(mx, x); chi += (x - e) ** 2 / e; } return { mn, mx, chi: chi.toFixed(0) }; };
const sa = spread(cntA), sb = spread(cntB);
console.log(`  word A uses: min ${sa.mn}, max ${sa.mx} (expected ${(S / SIZE).toFixed(0)}), chi2 ${sa.chi} on 1023 df`);
console.log(`  word B uses: min ${sb.mn}, max ${sb.mx}, chi2 ${sb.chi} on 1023 df`);
ok(+sa.chi < 1250 && +sb.chi < 1250, 'word use is uniform (chi2 under 1250 on 1023 df)');
const distinct = new Set(ids).size, expDistinct = ALLOWED * (1 - Math.exp(-S / ALLOWED));
console.log(`  distinct names ${distinct} (uniform expectation ${expDistinct.toFixed(0)})`);
ok(Math.abs(distinct - expDistinct) / expDistinct < 0.003, 'distinct count matches a uniform draw within 0.3%');

section('birthday numbers (agents in one install, or across all installs)');
const theory = n => ({ p: 1 - Math.exp(-n * (n - 1) / (2 * ALLOWED)), pairs: n * (n - 1) / (2 * ALLOWED) });
for (const n of [50, 1000, 10000, 100000]) {
  const groups = Math.min(Math.floor(S / n), n <= 1000 ? 1000 : 100);
  let hit = 0, pairs = 0;
  for (let gI = 0; gI < groups; gI++) {
    const seen = new Map();
    for (let k = gI * n; k < (gI + 1) * n; k++) { const c = seen.get(ids[k]) || 0; pairs += c; seen.set(ids[k], c + 1); }
    if ([...seen.values()].some(v => v > 1)) hit++;
  }
  const t = theory(n);
  console.log(`  ${String(n).padStart(6)} agents: P(any shared default) ${(100 * t.p).toFixed(t.p < 0.01 ? 3 : 1)}% (measured ${(100 * hit / groups).toFixed(1)}% over ${groups} groups), expected sharing pairs ${t.pairs.toFixed(t.pairs < 1 ? 4 : 1)} (measured ${(pairs / groups).toFixed(t.pairs < 1 ? 4 : 1)})`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
