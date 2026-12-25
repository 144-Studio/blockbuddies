// Block Buddies names: curation rules for the word lists (build and test only; names.js
// never imports this). A word that appears in any set below can never be in lists/a.txt
// or lists/b.txt. The runtime pair filter (junction check, bad pairs) lives in names.js.

const set = s => new Set(s.trim().split(/\s+/));

// Length and charset: lowercase a-z only, 2 to 7 letters.
export const WORD_RE = /^[a-z]{2,7}$/;

/**
 * Syllables, by a plain heuristic: vowel groups (y counts after the first letter), minus a
 * silent final e (not after a consonant + l), minus a silent -ed (not after t or d).
 * It can undercount (radio, layered); curation drops those by hand. It must never be
 * the reason a word passes, so the test also checks the hand list in SYLLABLE_3.
 */
export function syllables(w) {
  const g = w.replace(/^y/, 'x').match(/[aeiouy]+/g) || [];
  let n = g.length;
  if (n > 1 && /[^aeiouy]e$/.test(w) && !/[^aeiouy]le$/.test(w)) n--;
  if (n > 1 && /[^aeiouytd]ed$/.test(w)) n--;
  return Math.max(1, n);
}

// Three-syllable words the heuristic undercounts. List A must contain none of these.
export const SYLLABLE_3 = set(`
  radio audio video stereo ionic iota piano rodeo patio cameo folio ratio radial axial
  boreal mosaic acrylic ceramic enamel adobe helium radium gallium silicon atomic analog
  dynamo pagoda kinetic linear radius rubbery beveled layered medium
`);

// No colour words, in either list (designer, 2026-10-17): "Crimson Otto" that comes out blue
// reads as a bug. Includes the twelve genome hue names and colour-first materials and gems.
export const COLOURS = set(`
  red orange yellow green blue indigo violet purple pink brown black white grey gray
  crimson scarlet ruby rose rosy coral salmon peach apricot amber honey mustard lemon citron
  lime olive sage mint minty moss mossy jade teal aqua cyan azure cobalt navy lilac lavender
  plum mauve magenta fuchsia blush cherry berry maroon claret rust rusty copper bronze gold
  golden gilded gilt silver ochre umber sepia khaki tan beige cream creamy ivory pearl pearly
  chalk ash ashen smoke smoky slate sable ebony cocoa mocha taupe tawny russet auburn ginger
  hazel cerise saffron ruddy pastel neon vivid bright pale dark inky sandy dusky cerulean
  vermilion clay emerald sapphire topaz garnet onyx opal turquoise burgundy cinnamon caramel
  butter buttery vanilla charcoal graphite orchid poppy canary matcha ube platinum pewter
  tinted faded jet sooty soot rouge noir blanc verde azul lime citrine aubergine wine
  toffee custard damson sorrel fawn coffee latte chestnut walnut
`);

// Genome trait values and DorkOS state words: a name must never read as a trait or a state.
export const TRAIT_AND_STATE = set(`
  mono duo poster night disc arch quarter leaf triangle half square dot pill close medium wide
  center left right up plate cutout clean riso warm cool newsprint signal full bleed
  idle thinking working speaking needs needy error offline online glad curious sheepish
  celebrate celebrating closed dazed mouth parted seam turned slid sliding crooked tilt
  asleep sleepy awake busy ready paused stopped failed done running quiet muted mute
  happy sad angry tired bored live active away blink blinking
`);

// Brands, products, AI assistants, coding agents, models and robots, famous characters,
// DorkOS product words. Dorian's examples Otto, Pip, Juno, Rook, Mochi, Cog and Byte are kept
// on purpose; Bolt and Kilo were cut in the taste pass (AI coding tools).
export const BRANDS = set(`
  atlas codex sonnet haiku opus fable claude gemini mistral llama grok copilot cursor devin
  jules roo amp goose zed warp nova comet titan echo alexa siri cortana bixby kindle tinder
  chrome tesla sonic matrix delta omega prime oracle zoom slack discord gizmo sprite pixar
  disney lego jeep rolex nikon canon jaguar puma lynx corsair diesel otis hertz rolo ritz
  zara swoosh vox jax plinko yahtzee tetris pocky marmite thermos casper bailey harley ryder
  shelby tommy kenzo yves wahoo firefly pika phoenix palm windsurf replit relay mesh loop
  canvas pulse dorkos dork blintz pong clank ratchet slinky skippy goofy dopey grumpy bashful
  nemo elmo bert ernie kermit simba olaf zelda dora minnie mickey pluto wally waldo odie taz
  yogi smokey woody buzz rocky fido benji lassie garfield snoopy barbie ken toto pepe
  fanta sprite pepsi coke oreo nutella skype zippo fimo kobo beko speedy gadget stitch
  apple amazon google meta xbox nintendo sega atari intel cisco dell sony ikea uber lyft
  bolt kilo cline devin replit cody aider tabnine phind kiro trae lovable junie genie cosine
  leo lumo otter gemma alpaca vicuna whisper neo magic cortex ada kimi qwen mira cleo moxie
  pepper digit astro optimus cozmo jibo aibo lindy tabby
 
`);

// Sexual, drug, violent, insulting, ableist or slur words, plus vulgar words in other
// languages that a short invented name could collide with. Whole-word blocklist.
export const BAD = set(`
  ass arse anal anus butt booty bum boob boobs tit tits titty nipple dick cock cocky prick
  knob dong wang willy willie peter johnson pecker shaft rod pole wood woody hung stiff
  hard horny randy kinky frisky naughty saucy steamy sultry sexy sex nude naked strip bare
  moist wet juicy thick tight loose firm spunk spunky jizz cum semen sperm puss pussy
  muff beaver kitty snatch box gash slit twat cunt bush taco melon jugs rack hooter
  cherry bang bonk shag hump screw nail lick suck blow swallow sucker bj dildo
  porn porno slut whore hoe ho tramp skank pimp hooker bimbo milf thong bra panty
  weed pot dope stoned baked high lit blazed blaze toke spliff joint blunt bong
  kush hash hashed crack crank meth speed molly ecstasy acid lsd shroom trippy tripping
  smack junk junkie heroin coke coca opium opioid pill pills fix score scored plug dealer
  lean drank tweak tweaker rails snort snorting narc
  gun guns pistol rifle shotgun ammo bullet bullets bomb bombs nuke nuclear grenade
  kill killer killa murder slay slayer slaughter stab stabby shank knife blade sword dagger
  axe sabre saber gore gory bloody blood dead death die dying corpse skull reaper
  sniper assassin butcher hunter hunt shoot shooter shot blast blaster war warrior
  terror terrorist bandit thug gangster mafia mob raider viper venom poison toxic
  dumb dumbo stupid idiot moron cretin retard retarded spaz psycho crazy insane loony
  lunatic nutty nuts nut batty dotty dense dim dimwit dork dweeb loser lame fat fatty
  chubby obese ugly freak weirdo creep creepy twerp jerk sucker sleaze slob pig rat weasel
  shrew snake worm slug louse donkey jackass goober dummy dunce clown fool foolish
  gay homo fag faggot dyke lesbo tranny queer nigger nigga negro coon jigaboo spic spick
  wetback beaner chink gook jap nip kike yid gypsy gyp paddy mick wop dago guido kraut
  redskin squaw injun savage cracker honky hillbilly redneck yankee oriental chief
  nazi hitler reich kkk swastika jihad isis slave slaver master lynch noose
  sissy pansy fairy
  puta puto pito pija pico culo caca kaka pipi popo pene pinga polla verga teta titi
  chocho cono merde merda cazzo figa fica baka kuso chinpo manko unko bite con pute
  salope nique fotze arsch scheisse kurwa pizda chuj huj hui blyat suka cyka jebi kurac
  pula muie zizi pupu kuku cuca fanny bollock bollocks bugger tosser wanker wank minge
  crap shit poop poo pee piss turd fart burp barf puke vomit snot booger
  devil demon satan hell damn god jesus christ allah buddha
`);

// Sacred or religious terms (designer, 2026-10-17), in either list.
export const SACRED = set(`
  bodhi karma juju totem kismet rune sigil relic magus seer pilgrim deacon spirit mystic genie
  kitsune tengu baku bunyip golem zen chakra mantra guru lama monk nun abbot friar shrine temple
  chapel psalm hymn halo angel saint prophet oracle shaman voodoo hoodoo
`);

// Words that make an agent sound untrustworthy or broken (designer, 2026-10-17). Warm
// mischief stays: imp, rascal, scamp, puckish, cheeky.
export const UNTRUSTY = set(`
  sneaky furtive sly cagey wily covert cloaked masked stealth stealthy secret hidden feral
  untamed errant astray wayward murky glitchy clunky creaky wonky warped rakish roguish kooky
  wacky rowdy squeaky clanky tinny rough dusty foggy hazy jumpy wobbly choppy edgy brash spacey
  hollow fringe raw beta debug twisty crafty slick swagger veiled shady shifty
  rogue hacker decoy gremlin glitch jinx kludge copycat mimic dodger buggy mutt drifter rumor
  sputter fizzle wobble wobbler tumble hiccup blooper tracker watcher jammer smarty enigma
  goblin boggart pooka kobold kelpie wisp ghost shadow bandit spy trickster
`);

// No real people's given names in list B, from any culture (designer, 2026-10-17). The frozen
// lists were checked against a large first-name list when they were curated. That list isn't in this
// repository, so the tests only prove that the check works, with the words below. "otto" is the one
// documented exception (the house example, which reads as "auto").
export const NAME_EXCEPTIONS = new Set(['otto']);
// MADE UP for the tests: invented words, not taken from any list of names.
export const MADE_UP_NAMES = set('brindlo quaffin tozzimer velquash wumbrel zindapo');

// Overlap rule: lists A and B are disjoint so "Bolt Bolt" can never happen.
export const ALL_BLOCKED = [COLOURS, TRAIT_AND_STATE, BRANDS, BAD, SACRED, UNTRUSTY];
export function blockedBy(w) {
  if (COLOURS.has(w)) return 'colour';
  if (TRAIT_AND_STATE.has(w)) return 'trait/state';
  if (BRANDS.has(w)) return 'brand';
  if (BAD.has(w)) return 'bad';
  if (SACRED.has(w)) return 'sacred';
  if (UNTRUSTY.has(w)) return 'untrustworthy';
  return null;
}
