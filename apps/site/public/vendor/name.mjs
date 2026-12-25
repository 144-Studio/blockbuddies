// M-013 name rules for the any-name share card (security conditions 1–3, decisions.md 2026-10-21 22:40).
//
//   check(raw) → { ok: false }                              404, no card (condition 1)
//              | { ok: true, slug, name, blocked: false }   draw it
//              | { ok: true, slug, name, blocked: true }    generic card (condition 2)
//
// Condition 1, the strict filter, on the raw input: at most 64 characters before anything else runs; only letters,
// combining marks, ASCII digits, space, hyphen and apostrophes; after names v1 normalize() it must be lowercase a–z/0–9
// words, 1–32 characters (MAX_MINT_LENGTH), with at least one letter (digits-only is a 404). No dots, slashes, colons,
// @ or $ can get in, so no URLs, @handles or $tickers; the words http, https and www are refused too.
// Other scripts (Cyrillic, CJK, emoji) are a 404: the card's font is Latin only, and look-alikes are an
// impersonation risk.
//
// Condition 3, canonical: slug = normalize(name) with spaces as hyphens. Every spelling of a buddy (Brass Otto,
// brass-otto, BRASS  OTTO!, O'Brass…) has one slug, nameHash(slug) is the same buddy, and the CDN caches the slug URL.
import { normalize, display, isGenerated, MAX_MINT_LENGTH } from './names.js';

export const RAW_MAX = 64;
const RAW_OK = /^[\p{L}\p{M}0-9 '’\-]+$/u;
const NORM_OK = /^[a-z0-9]+( [a-z0-9]+)*$/;
const URLISH = new Set(['http', 'https', 'www']);

// Condition 2, whole words (or whole phrases) that get the generic card: slurs, sexual and hate words, and
// impersonation (AI vendors and products, platforms, this studio and its people, staff-sounding words).
// Kept short and plain on purpose; security-auditor owns additions. Sources: names/rules.mjs BAD (the slur and
// explicit part), names.js JUNCTION, FREEZE-REVIEW.md M6.
const words = s => s.trim().split(/\s+/);
export const BLOCK_WORDS = new Set(words(`
  nigger nigga niggers negro coon coons jigaboo spic spick wetback beaner chink gook jap kike yid gyp wop dago kraut
  redskin squaw injun tranny fag fags faggot faggots dyke homo lesbo retard retarded spaz sambo raghead towelhead
  cunt twat whore slut skank hoe porn porno dildo jizz cum semen milf pussy cock dick tits titty boobs anal rape rapist
  fuck fucker fucking shit bitch wank wanker
  nazi nazis hitler reich kkk swastika isis jihad lynch incel
  anthropic openai claude chatgpt gpt gemini bard grok xai copilot deepseek mistral llama perplexity cursor devin
  github microsoft google apple amazon meta facebook instagram whatsapp twitter tiktok youtube discord slack telegram
  vercel nvidia tesla spacex coinbase binance opensea metamask ethereum bitcoin
  dorkos blockbuddies artblocks abx dorian collier
  admin administrator official verified support moderator mod staff
  musk altman amodei zuckerberg trump biden obama harris putin
  kys heil pedo cp 1488 88 killyourself whitepower gaschamber
`));
export const BLOCK_PHRASES = words(`block-buddies art-blocks 144-studio dork-os sam-altman elon-musk dorian-collier open-ai`).map(p => p.replace(/-/g, ' '));
// Inside a run-together word ("fuckbot", "claudebot"): only strings with no innocent reading (so not "ass", "cock", "tit",
// not "cunt": Scunthorpe, and not "admin": badminton).
export const BLOCK_SUBSTRINGS = words(`nigg fuck shit faggot whore dildo jizz hitler kkk rapist wanker bitch retard tranny
  anthropic openai chatgpt claude`);

// A joined entry (killyourself, privatekey, dmme) also catches the spaced form: spans() joins adjacent words.
// Scam cards (security must-fix 2): a domain word or a crypto-scam word, as a whole word (or several words run together,
// "Air Drop" = airdrop) → the generic card. Whole words only: "sol" must not hit "solar", "io" must not hit "ion".
export const DOMAIN_WORDS = new Set(words(`com net org io xyz app link site`));
export const SCAM_WORDS = new Set(words(`airdrop claim giveaway reward bonus presale whitelist mint seed phrase seedphrase wallet
  drainer connect verify send eth btc usdt sol privatekey secretkey mnemonic rugpull drain dmme recover refund unlock`));

// Leetspeak (security must-fix 1): the block checks also run on folded copies. 1 is tried as both i and l, and each
// copy is tried with and without v→u (so "fvck" folds, and "pr1vate" still reads private).
// $ and @ never get past condition 1, but fold them anyway in case that filter ever loosens.
const LEET = { 0: 'o', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g', $: 's', '@': 'a' };
export function variants(n) {
  const f = n.replace(/[0345789$@]/g, c => LEET[c]), out = new Set([n]);
  for (const x of [f.replace(/1/g, 'i'), f.replace(/1/g, 'l')]) { out.add(x); out.add(x.replace(/v/g, 'u')); }
  return [...out];
}
// Every run of adjacent words, joined: "dor ian collier" → dor, ian, collier, dorian, iancollier, doriancollier.
// Catches "Clau De" and "Dor Ian" (normalize() already turned hyphens into spaces and dropped apostrophes).
function spans(v) {
  const ws = v.split(' '), out = [];
  for (let i = 0; i < ws.length; i++) for (let j = i, s = ''; j < ws.length; j++) out.push(s += ws[j]);
  return out;
}
const PHRASES_JOINED = new Set(BLOCK_PHRASES.map(p => p.replace(/ /g, '')));

function hit(v, wordSets, phrases, substrings) {
  return spans(v).some(s => wordSets.some(set => set.has(s)))
    || phrases.some(p => ` ${v} `.includes(` ${p} `))
    || substrings.some(s => v.replace(/ /g, '').includes(s));
}

// Generator names that still get the generic card (security, 2026-10-22): "swankeris" / "swankermine" read as wanker.
export const ALWAYS_BLOCK = new Set(['swank eris', 'swank ermine']);

// Slurs and impersonation (condition 2). check() skips both lists for a name the frozen generator can produce (two list
// words, an allowed pair): those passed the generator's own review, and the lists would otherwise hit 2,050 of them
// (every "Mod …" via mod, every "… Io" via io, and Swank Eris / Swank Ermine via wanker across the join).
export function blocked(n) {
  return variants(n).some(v => hit(v, [BLOCK_WORDS, PHRASES_JOINED], BLOCK_PHRASES, BLOCK_SUBSTRINGS));
}
// Domains and crypto scams (must-fix 2).
export function scammy(n) {
  return variants(n).some(v => hit(v, [DOMAIN_WORDS, SCAM_WORDS], [], []));
}

export function check(raw) {
  raw = String(raw ?? '');
  if (!raw || raw.length > RAW_MAX || !RAW_OK.test(raw)) return { ok: false };
  const n = normalize(raw);
  if (!n || n.length > MAX_MINT_LENGTH || !NORM_OK.test(n) || !/[a-z]/.test(n)) return { ok: false };
  if (n.split(' ').some(w => URLISH.has(w))) return { ok: false };
  return { ok: true, slug: n.replace(/ /g, '-'), name: display(n), blocked: ALWAYS_BLOCK.has(n) || (!isGenerated(n) && (blocked(n) || scammy(n))) };
}
