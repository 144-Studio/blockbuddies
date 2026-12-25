// blockbuddies/names vs the live site. Run: node test/names/site.test.mjs   (zero dependencies)
// GOLDEN was computed on 2026-11-03 with blockbuddies.io/vendor/{names,genome,render}.js (the site's
// own copies): agent id -> nicknameForId -> nameHash -> genome -> traitLine and the 36px SVG.
// PUBLISHED checks nameHash(name) == hash for every /r/1.9.0 avatar tree the site serves.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import * as N from '../../src/names.js';
import { genome, traitLine } from '../../src/genome.js';
import { render } from '../../src/render.js';

const GOLDEN = {
 "NAMES_VERSION": 1,
 "rows": [
  {
   "id": "support-bot-7",
   "name": "Heavy Kakapo",
   "hash": "0xa4ba1050a1ff5d102175009377ac45f5c3a39b4322b879f99a5719a2f577cdb1",
   "traits": "Mono · Citron",
   "svg36": "5dc3c9af1569d81b"
  },
  {
   "id": "agent-0",
   "name": "Wrinkly Tezzo",
   "hash": "0xbb9c21de9f81454b63c71237e87de57c297bd78b3c8cd865d34cfa2e6954bdc9",
   "traits": "Duo · Cobalt",
   "svg36": "9e0cb2076c48c089"
  },
  {
   "id": "agent-1",
   "name": "Keel Numbat",
   "hash": "0x876a9f2109c2e4d6dd1da5d359385965eaf926ea0574124690c57f24e5e50bb1",
   "traits": "Night · Cerulean",
   "svg36": "66bef965c01eedd9"
  },
  {
   "id": "agent-42",
   "name": "Bloom Fizzo",
   "hash": "0xef254cce32b5375bfe48c954f58d72708c5ad79181b993dc778bf866359cac1c",
   "traits": "Mono · Citron",
   "svg36": "042aa37fe4e9693f"
  },
  {
   "id": "cody-p-grammer",
   "name": "Axle Skimmer",
   "hash": "0xf4a249125c55638f3c94b393a6bd6699f3d036f077bc4785ba0209c270a2af9a",
   "traits": "Night · Moss",
   "svg36": "bd0c64576731ea0b"
  },
  {
   "id": "claude-code",
   "name": "Thread Kobbit",
   "hash": "0x26d069a9a4673771bcd1938299601e0cb482706865592b8036e7c1260c2653fe",
   "traits": "Duo · Moss",
   "svg36": "673d5627b5bd36e7"
  },
  {
   "id": "codex",
   "name": "Angled Bleeko",
   "hash": "0x47befa41a0973fc3ae3f8a591ba299a4863ab7fa685b120bc82d18e57725594d",
   "traits": "Duo · Slate",
   "svg36": "e26a0200b9078458"
  },
  {
   "id": "cursor",
   "name": "Aether Kodiak",
   "hash": "0x0b205fd70ad7c93800953583d6e51ea4cae30517dbfbf7125fd2f9e0ab49d963",
   "traits": "Duo · Ochre",
   "svg36": "99165cd09c96982a"
  },
  {
   "id": "research-bot",
   "name": "Stormy Mizar",
   "hash": "0x13368c66768a5c2a184e3ca7f67679022a0d61971528be8220cd078cc7af1a92",
   "traits": "Night · Citron",
   "svg36": "0c37a41860e668f0"
  },
  {
   "id": "growth",
   "name": "Mobile Grus",
   "hash": "0x9153feeabcef103c059c6fd51cb1304c6f75b6698bc190233c67c68b1650cd04",
   "traits": "Duo · Clay",
   "svg36": "e0a2af16a84348c2"
  },
  {
   "id": "my-agent",
   "name": "Sunset Rexo",
   "hash": "0xfd24c0e4e743ff0a330c2000d2fa7c9e4b2a18b3796e632c0224028191db2428",
   "traits": "Night · Moss",
   "svg36": "25851b5741717912"
  },
  {
   "id": "01ARZ3NDEKTSV4RRFFQ69G5FAV",
   "name": "Plinth Chamois",
   "hash": "0xdbde1ce74bfe58996de2845118c5034b339ddd04bda60dd111c4c79f98f53bb9",
   "traits": "Duo · Jade",
   "svg36": "c889a6abaeafb841"
  },
  {
   "id": "01HZX9Q2B7M4K8D3C6V5N1P0RT",
   "name": "Taiga Nuzzo",
   "hash": "0xabb19c5db4bee53f6ebb3b0ef7fe526d0685c0445987ed819ac134ab49bd0c8d",
   "traits": "Poster · Rose",
   "svg36": "f44b9bb627bf8a17"
  },
  {
   "id": "ümlaut-agent",
   "name": "Feisty Spotter",
   "hash": "0x3f51ea9a5fb00103cb448676d54026de540f5a94f29435a4dd8582fda98c15da",
   "traits": "Duo · Slate",
   "svg36": "bd295c11a85698f4"
  },
  {
   "id": "agent with spaces",
   "name": "Lucid Boombox",
   "hash": "0xc41192e6442025ff1e051ad3174e8b26f7baa2f3457547808b90ec837216fe37",
   "traits": "Duo · Moss",
   "svg36": "fead2b03ded72e48"
  },
  {
   "id": "",
   "name": "Steel Headset",
   "hash": "0x0fba2bc61d49bd6a9310df574ac2a39fe7c70c5b296e1580713bdd9b2ca7a0fe",
   "traits": "Duo · Teal",
   "svg36": "c12a8b24fb6b4cea"
  }
 ],
 "assigned": [
  {
   "id": "a",
   "nickname": "Rapids Dango",
   "hash": "0xea7d7a8bd8ed7382644c67d921564caf2c8377e7b2ddda21df1060e71bc732e6"
  },
  {
   "id": "b",
   "nickname": "Lumen Zipling",
   "hash": "0x5241a0f397ac0a83bef47fdfcefe806b1895f3dfdda8cf2c42328511792511b9"
  },
  {
   "id": "c",
   "nickname": "Penta Zoxo",
   "hash": "0x26070a1be7505c360afa93e1f87e8790c392a1d3b34b2b4394530fdf3a409b96"
  },
  {
   "id": "support-bot-7",
   "nickname": "Heavy Kakapo",
   "hash": "0xa4ba1050a1ff5d102175009377ac45f5c3a39b4322b879f99a5719a2f577cdb1"
  },
  {
   "id": "support-bot-7x",
   "nickname": "Petal Pyxo",
   "hash": "0x9868228649e91d0a4a360ad8b3957cf5cac68d5d997279370d7c288c8c51680b"
  }
 ]
};

let failed = 0, passed = 0;
function test(name, fn) {
  try { const note = fn(); passed++; console.log(`ok   ${name}${note ? `  (${note})` : ''}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
const sha = s => createHash('sha256').update(s).digest('hex').slice(0, 16);

test('the promised exports exist (DorkOS contract)', () => {
  const want = ['nicknameForId', 'nameHash', 'assignNicknames', 'normalize', 'display', 'isGenerated', 'parseSuffix', 'withSuffix', 'NAMES_VERSION', 'NAME_PREFIX'];
  for (const k of want) assert(k in N, `missing export ${k}`);
  assert(N.NAMES_VERSION === GOLDEN.NAMES_VERSION && N.NAME_PREFIX === 'blockbuddies/name/v1:', 'names version or prefix moved');
  return `${want.length} exports`;
});

test(`genome(nameHash(nicknameForId(id))) matches the site for ${GOLDEN.rows.length} sample ids (name, hash, traits, 36px SVG)`, () => {
  for (const r of GOLDEN.rows) {
    const name = N.nicknameForId(r.id), hash = N.nameHash(name), g = genome(hash);
    assert(name === r.name, `${JSON.stringify(r.id)}: name ${name} != site ${r.name}`);
    assert(hash === r.hash, `${JSON.stringify(r.id)}: hash ${hash} != site ${r.hash}`);
    assert(traitLine(g) === r.traits, `${JSON.stringify(r.id)}: traits ${traitLine(g)} != site ${r.traits}`);
    assert(sha(render(g, { size: 36 })) === r.svg36, `${JSON.stringify(r.id)}: 36px SVG moved`);
  }
});

test('assignNicknames matches the site (order and duplicates)', () => {
  const got = N.assignNicknames(['a', 'b', 'c', 'support-bot-7', 'support-bot-7x']);
  assert(JSON.stringify(got) === JSON.stringify(GOLDEN.assigned), `got ${JSON.stringify(got)}`);
});

test('nameHash(name) == hash for every published /r/1.9.0 avatar (blockbuddies.io index.json)', () => {
  const D = new URL('../published/r/1.9.0/av/', import.meta.url);
  let n = 0;
  for (const h of readdirSync(D)) {
    const idx = JSON.parse(readFileSync(new URL(`${h}/index.json`, D), 'utf8'));
    assert(idx.hash === h, `${h}: index hash mismatch`);
    assert(N.nameHash(idx.name) === h, `${idx.name}: nameHash ${N.nameHash(idx.name)} != published ${h}`);
    n++;
  }
  return `${n} published names`;
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
