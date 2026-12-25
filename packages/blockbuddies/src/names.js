// Block Buddies names v1 (FROZEN v1 2026-10-21, approved by Dorian).  License: MIT (see LICENSE). The Block Buddies name and marks are not licensed (TRADEMARKS.md).
// Frozen: the word lists, their order, the stream label and the pair filter are identity.
// Changing any of them renames agents and so changes their buddies. A bad pair found later
// goes in OVERRIDES (name -> replacement), never into a list or filter edit. See NAMES.md.
//
// One zero-dependency ES module (no imports, no Node-only or DOM APIs), like genome.js.
//
//   nickname(hash)            -> "Brass Otto"   default nickname from a 32-byte hash
//   nicknameForId(agentId)    -> nickname(sha256(agentId))
//   nameHash(name)            -> "0x" + sha256("blockbuddies/name/v1:" + normalize(name))
//   buddy = genome(nameHash(name))      the name IS the seed: same name, same buddy
//   normalize, display, isGenerated, isMintable, withSuffix, parseSuffix, assignNicknames

export const NAMES_VERSION = 1;
export const NAMES_VERSION_LABEL = 'names v1 (FROZEN 2026-10-21)';
export const NICKNAME_LABEL = 'nickname';           // frozen stream label
export const NAME_PREFIX = 'blockbuddies/name/v1:'; // frozen nameHash domain prefix
export const MAX_MINT_LENGTH = 32;                  // normalized characters (proposal, see NAMES.md)

/* ------------------------------------------------------------------ lists */
// Generated from lists/a.txt and lists/b.txt by build-lists.mjs. Order is frozen (v1, 2026-10-21).
const A_SRC = /*A*/'abyss acorn acute adept aeon aero aether agate agile airlock airship airy alcove alley alloy alpine alto amped anchor ancient angle angled anvil apex arc arcane arctic ardent argon arid array ascent ascii asphalt astral astute async atoll autumn axion axle axon backlit backup badge ballast balmy bamboo banjo banner basalt bass baud bauhaus bay bayou bazaar beacon beam beaming bebop bellows bevel bezier biplane birch bitmap bitpop bitrate bitty bitwise bleepy blippy blithe block blocky bloom blossom bluff bluster bokeh bold bonfire bongo bonny boost boosted booster boppy boron boson boulder bouncy boxy brainy branch brass brassy brave bravo brawny breeze breezy brick bridge brine briny brisk bristly brook brushed bubbly buffer build buoy buoyant burly burnish buzzy cable cache cached cadence calm candid candle canny canyon capsule carbon caret cargo cartoon cascade castle cavern cedar cello charged chasm cheeky cheery chi chic chill chilly chipper chirpy chisel chord chorus chrono chunky cinder cipher circle circuit cirrus clacky clasp classic classy clear clever clicky cliff clone closure cloud cloudy cluster coast coastal codec coded column comfy comic commit compact compass cone conga conic convoy core cork cosmic cosmos cotton cove coy cozy crag craggy crater creek crest crinkle crinkly crisp cron cruise crunchy cryo cube cubic cubist curly current curve curved cyber cyclone cymbal dada dandy dapper dappled daring dashing datum dawn dazzle deca decal deck deco deep deft deluxe deploy depot derby desert dew dewy digi diode disco dither dizzy dome doowop dreamy drift drizzle drum dual dub dubwise dune dusk eager earnest earthy eclipse eerie elder elfin ellipse ember emblem emboss engine eon epic epoch era etching ether exa fabled facet fae famed fancy fathom feisty femto ferro festive fiber fierce fiery fission fizzy fjord flair flame flappy flare fleet flicker flint flippy floaty fluffy fluid flurry flute fluted flux foam foamy focal fog folk folksy folky font forest forge forged fort forte fortune forward fossil foundry fractal free freight fresco fresh frizzy frost frosted frosty fuel fungi funk funky furnace furry fusion fuzz fuzzy gale gallant gamma gear geared geeky gentle geo geode geyser ghostly giant giddy giga gimbal girder glacial glacier glam glass glassy gleam gleamy gleeful glide glimmer glint glinty glitter glossy glow glowing glowy gluon glyph gnarly gneiss gong gorge gothic grainy grand granite graph grassy grep grid grime gritty groove grooved groovy grotto grove grunge gust gusty gutsy gyro hadron hail halcyon hale hangar harbor hardy harp harvest hatch haven haze heap hearty heavy helix helm hexa hifi hip hoist holo honest hoppy hover humble humid hydro hyper icy igloo ignite impish indie infra ingot inlay inline inset ion iron island isle jangly jaunty jazz jazzy jetpack jetset jetty jingle jingly jolly joule joyful jumbo keel keen kelp kernel keycap kiln kind kiosk kitsch knurled lab lagoon lambda lamp lanky lantern largo laser lathe lattice launch lava lavish leafy lens lepton lever lichen lidar liftoff limber linker liquid lithe lodge lofi lofty logic lone lounge loyal lucent lucid lucky lumen lunar lustre lute luxe lyric mach macro maglev magma mambo mammoth maple marble marbled marine markup marsh martian maser matte maxi maze meadow mecha mega mellow melty merge merry mesa meson metal meter metric metro mezzo mica micro midi mighty mill mini mirage mirror mist misty mixtape mobile mod modem modern module molten mondo monsoon moon moonlit morse motor mottled multi muon mural myth mythic nadir nano natty neat neato nectar nerdy neural neuron neutron nexus nickel nifty nightly nimble nimbus noble noon notched novel nubby oak oboe octal octane octave octet octo offbeat offset omen omni onward optic orb orbit outer outline outpost outrun oval ozone packet paper parsec parser payload peak pennant penta peppy petal phase photon pillar pine piped piston pixel placid planet plasma plateau plaza plinky plinth pluck plucky plumb plush pointer pointy polar polka pollen poly portal posh powered prairie presto primal primo prism prompt proton proxy psi psychic puckish pulley pulsar pumice punchy punk punky puzzle pyro quad quanta quantum quark quarry quartz quasar quasi qubit queue quick quill quirky rad radar radon rain rainbow rainy rally rapid rapids rare raster rave ravine realm rebar reef regal regex reggae remix render resin retro reverb rho rhombus rhyme rhythm riddle ridge ridged riff rift rigging rill ring ripcord ripple river rivet robust rocket rondo rotor round router roving royal rudder rugged rumba runtime rush rustic saga sail salsa samba sassy savvy scalar scale scaly scrappy scratch scroll sector seismic sensor serene serif server servo shader shale shard sharp sheen sheer shimmer shiny shoal shuffle shuttle silken silky silly sincere sine sitar sizzly ska skate sketch sky skydive skyhook skyline skylit skyward sleek sleet smart smooth snappy snazzy snow snowcap snowy snug soar socket soft solace solar solder solid solo sonar soul soulful spanner sparkle sparkly spectra sphere spiffy spiky spindle spinny spiral spire spline spooky spore sporty spotted spray spring springy spritz sprung spry squall stack stark starlit starry static station steady steel steely stellar stencil steppe stepped stoked stompy stony storied storm stormy stout strata stratus striped strobe strum stunt sturdy stylish suave subnet sudo sulfur summer summit sunbeam sunlit sunny sunrise sunset sunspot sunward super supple surf surreal swampy swank swanky sweet swell swift swing swirl swirly swish sylvan synapse synced syntax synth tabla tablet taiga tangent tangy tape tarmac tarn tartan tau techno techy teeny telex tempest tempo tenor tensile tensor tera terra tetra thaw thermal thermo theta thicket thread thrust thumpy thunder tidal tide tidy tilde timber tin tingly tiny toasty torch torque torus tough tousled tower tram transit treble trek tremor trench trio triple tropic true trusty tuba tuff tundra tuple turbine turbo twang twinkle twirly typhoon ultra umbra unit upbeat uplift uplink upload uptime uptown upward vale valley valor valve vapor varnish vast vault vector velvet venture vernal verse vertex vintage vinyl vista vocal vortex voxel voyage waltz wander watt wave wavy wedge weld welded whirly whisk whizzy whooshy whorl widget wiggly wild winch windy winter wire wiry wise wistful witty woodcut woven wrench wrinkly xeno xenon yodel yotta yurt zany zappy zealous zenith zephyr zesty zeta zetta zinc zine zingy zippy zircon zone zoomy'/*/A*/;
const B_SRC = /*B*/'ace acrux adder akita algol alnilam alnitak ampix anole ant antares antenna antlia apus aquila arcade aries atom atria auk aviator avior badger bagel balloon barge barista bassist battery beagle bean bear bearing beatbox beeko beep beeper bellhop beluga bezzo bibbo bigwig bilby bingo bios bip bipbop bippit biscuit bison bit bitkin bitlet bitling bitsy bixo bizzo bleeko bleep blimp blinkit blip blipix blipkin blipper blippet blippit blippo blipzo blix blixo blixy bloop blop blorix blorp boa boar boba bobble bobcat bobsled bocce boing bolero bolide bonbon bonix boombox boop bop bopkin boplet bopling bopper boppo bopster bosun bot botkin botling bowler boxo brio brix bubble buckle budgie builder bulb bulldog bumper burble busker button buzzer buzzo byte cactus cadet caelum caiman calf canoe canopus cap captain caracal caribou carrier catbird centaur cetus chamois champ chaser cheer cheetah chef chimera chiplet chirp chomp chuckle chum churro cicada civet clack clang clatter clerk click clicker clickit clicko climber clink clipper clutch coati cobb cobbler coder cog cogkin coglet cogling cogs cogsy coil coin combo condor console coracle corgi cornet corvus counter coupe courier cowbell crane cricket crooner cruiser crux cub curator cygnet cygnus dancer dango dart dash dasher dazzo deejay deer deimos deneb deputy device dexo dhow dib dibbo dice dimmer ding dinghy dingo diphda dipper dippit ditty diver dobbit dobbo doc donut doodad doodle dorado dove dozo dragon dream drone drummer dryad dubbo duende dugong dunk dynamo dynix eagle eaglet earbud earwig echidna egret elf elk emcee emu encore enif ensign envoy eris ermine europa fader falcon fennec ferret ferry fetcher finch finder fip fitter fizz fizzit fizzix fizzo flagger flex flexo flick flip flippit flobbo floop flyby flyer foal forager fornax fossa fox foxtrot fribbo frigate frolic fuse fuzzo gacrux galago galleon gannet gator gauge gazelle gearbox gears gecko geek gelato gem gibbon giggle gim giraffe glee glider glim glimix glimmy glimo glixo glorp gnocchi gnome gnu goalie goat gobbit gobo gondola gopher gosling grip grub grus guard gubble gumbo gumdrop guppy gusto guzzo hadar hamal hamster handset hap hare harrier hauler hawk headset helper herald hermit hiker hippo hob honcho honk hoop hoopoe hoot hop hopper hornet hound howl hubbub hum hyena hyrax ibex iguana imp io jackdaw jalopy jangle jazzix jazzo jerboa jest jester jetter jetto jex jexo jezzo jibbo jinko jinxo jix jobbit jobix jockey joiner jolt jox joypad jubbo jujube jukebox jumper jux juzzo kakapo katydid kaus kax kayak kazbo kazoo kea keeper kestrel kex keypad kez kezzo kib kibbet kibbo kicker kippit kite kitfox kitten kiwi klippit klix klixy klobbo knack koala kobbit kobbo kobix kochab kodiak koi kozzo kubbo kudu kuzzo lacerta ladybug latch lazzo lemming lemur leopard lepus lesath lido lineman lingo lion loader lobbit lobbo locust lookout luck lux macaron macaw maestro magnet magpie mako manatee mango manta mantis maraca margay markab marmot marshal marten mastiff mayfly mazzo mech medic meerkat megabot mekko memo menkar meow meteor mibbo mic mimas mimosa minibot mintaka mip mirzam miso mixer mizar mobbit mobo mochi model modo mojo mole moo moose moped moth motmot mouse mover mox moxo munch musca muskox mux muzzo myna naiad nanobot naos narwhal nebula nerd nereid newt nib nibbit nibble nibbles nibbo nibkin nimbo nix nixo node nomad noodle nori nougat nox noxo noxy nozzle nub nubbet nubbin nubbo nubix nubkin nubling nugget numbat nunki nux nuzzo oberon ocelot octans octopus ohm ohmie ohmix okapi oomph oort orbie orbiter orbix orbo orby orca oriole oryx osprey ostrich otto owl owlet ozzo pacer paddler pager pallas panda parrot patch patrol pavo pawn pax peanut pebble pelican penguin pex pezzo phobos pib pibbo piccolo pickle pictor pinball pinger pingo pip pipkin pippit pitpat pix pixie pixlet pixling pixo plibbo plink plinkit plippit plix plonix plonk plunk pobbit pobbo poet pogo poko polaris pollux pontoon pony poodle possum potoo pretzel pro procyon proto puck pudding puffin pug pun pup puppy purr pux pyxis pyxo quack quail quazzo qubo quest quetzal quib quibbet quibbit quibbo quibix quibo quint quip quippit quirk quix quixo quixy quizbo quizzo quobbit quobbo quobo quokka quorix raccoon racer raft rambler ramen ranger rascal rax razzo regulus remote rexo rhino ribbet ribbo rigger rippit rivets rix roadie roamer robbit robix robo roller rook rookie rover rowboat rower rox roxo rubo rumbo runner rux ruxo sabik sagitta sailor samoyed sampan sandbox sarge sax scamp scanner scarab scoot scooter scout screen scribe scutum seeker selkie sentry serval setter shaker shark shiba sippit sizzle sizzo skater skibbo skiff skimmer skink skipper skylark sled sledge slider sloth smiley snail snap snapper snibbo soapbox softie sorter soyuz spacer spangle spaniel spark sparkix sparks sparky sparrow speaker spec specs sphinx sphynx spibbo spica spinner splash spotter sprok sprout spur sputnik squawk squeak squib squid stacker staple steamer steward stoat stoker stork stylus sundial sundown surfer sushi sweeper swoop sylph tadpole tango tanuki tapir tarsier taster tater tazz tazzo tazzy techie terrier tethys tezzo thingy thuban tibbet tibbit tibble tibbo tick ticker tiger tiko timer timpani tinker tinkit tinsel tippit tiptop tix tixo tizzo toad tobbit tobbo tobix tobo tock tofu toggle token tokko toko tomte toolbox topper toucan toughie tracer tractor trawler trekker trike triode triton trobbo trogon trolley trucker truffle tubbo tubo tucana tuck tug tugboat turtle twibbo twiddle twin tycoon tyke umbriel umpire unicorn valet vela vent verve vex vexo vezzo vibbo vibo vix vizzo volans vole volt voltix vortix vostok vroom wafer waffle wagtail wallaby walrus warthog wattix welder wezen whatsit whimsy whippet whirr whoosh wibbo wildcat wing wingman wink wires wish wit wizard wobbit wobbo wombat wonk wonton woof woofer wuzzo wyvern xray yacht yak yeoman yibbo yip yoyo yuzu zabbo zabo zag zago zap zaplet zapling zapper zappit zappix zappo zapster zaptron zapzo zax zaxo zazzo zeal zebbo zebix zebra zekko zep zest zeto zezo zezzo zidbit ziddle ziddo zidget zidkin zidlet zifbit ziffix ziffle ziffo ziffy zifkin zig ziko zing zinger zingo zinkit zinko zip zipkin ziplet zipling zipper zippet zippit zipster zipzap zipzop zix zizzo zoddle zodo zoffo zogbo zoki zokko zonix zook zoop zoot zoppit zorb zorby zorix zosma zot zox zoxo zoxy zuffle zumbo zummit zupkin zuppo zut zuvo zuzo zydeco'/*/B*/;
export const LIST_A = Object.freeze(A_SRC.split(' '));
export const LIST_B = Object.freeze(B_SRC.split(' '));
const A_SET = new Set(LIST_A), B_SET = new Set(LIST_B);

/* ------------------------------------------------------------------ pair filter (frozen v1 2026-10-21) */
// 1. Junction: the two words written together (handles, URLs, "brassotto") must not form one
//    of these across the join. A substring inside one word is fine: every list word passed
//    the word blocklist on its own.
export const JUNCTION = Object.freeze(`
  ass arse anal anus butt cum cock cunt dick dildo fag fap fuck homo hoe jap jizz kike
  nazi nigg piss poop porn puss rape semen sex shit slut spic tit twat wank whore coon
  gook chink dyke kkk hitler meth weed crack dope nude boob panty puta culo caca
  bitch pimp incel
`.trim().split(/\s+/));
// 2. Explicit pairs: famous characters, brands, real nicknames and readings we reject.
export const BAD_PAIRS = Object.freeze(new Set([
  'mighty mouse',  // trademarked cartoon
  'grand wizard',  // Klan title
  'grand dragon',  // Klan title
  'lone ranger',   // trademarked character
  'desert fox',    // Rommel's nickname
  'iron guard',    // fascist movement
  'desert eagle',  // a pistol
  'snow leopard',  // macOS release
  'rocket raccoon', // Marvel character
  'fancy bear',    // state hacking group
  'cozy bear',     // state hacking group
  'iron tiger',    // state hacking group
  'gothic panda',  // state hacking group
  'deep panda',    // state hacking group
  // added in the pre-freeze edge-case review (2026-10-21, FREEZE-REVIEW.md)
  'moon cricket',  // racial slur
  'moon calf',     // "mooncalf": a fool
  'free loader',   // "freeloader"
  'quasi modo',    // "Quasimodo", and an insult
  'velvet kitten', // reads as a stage name
  'silky kitten',  // reads as a stage name
  'silken kitten', // reads as a stage name
  'iron chef',     // TV format, trademark
  'rainbow dash',  // My Little Pony character (Hasbro)
  'snow patrol',   // band
  'super cub',     // Honda Super Cub, Piper Super Cub
  'super hornet',  // F/A-18E/F fighter jet
  'sonar pro',     // Perplexity model
  'pixel pro',     // Google phone
  'deep seeker',   // reads as DeepSeek
  'deep coder',    // AI coding model
  'deep dream',    // Google DeepDream
  'static kitten', // state hacking group (CrowdStrike)
  'rocket kitten', // state hacking group
  'helix kitten',  // state hacking group
  'remix kitten',  // state hacking group
  'clever kitten', // state hacking group
  'ember bear',    // state hacking group
  'mythic leopard', // state hacking group
  'anchor panda',  // state hacking group
  'circuit panda', // state hacking group
  'noble numbat',  // Ubuntu 24.04 codename
  'natty narwhal', // Ubuntu 11.04 codename
  'disco dingo',   // Ubuntu 19.04 codename
  'focal fossa',   // Ubuntu 20.04 codename
  'plucky puffin', // Ubuntu 25.04 codename
  'breezy badger', // Ubuntu 5.10 codename
  'gutsy gibbon',  // Ubuntu 7.10 codename
]));

export function pairAllowed(a, b) {
  if (a === b) return false;
  if (BAD_PAIRS.has(`${a} ${b}`)) return false;
  const s = a + b, cut = a.length;
  for (const bad of JUNCTION) {
    for (let i = Math.max(0, cut - bad.length + 1); i < cut && i + bad.length <= s.length; i++) {
      if (i + bad.length > cut && s.startsWith(bad, i)) return false;
    }
  }
  return true;
}

// Bad pairs found after the freeze (none yet): normalized generated name -> replacement display name.
// An override renames the agents that drew it, and so changes their buddies: use sparingly.
export const OVERRIDES = Object.freeze({});

/* ------------------------------------------------------------------ sha256 (as genome.js) */

const K256 = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function utf8(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c >= 0xd800 && c < 0xdc00 && i + 1 < str.length) {
      const d = str.charCodeAt(i + 1);
      if (d >= 0xdc00 && d < 0xe000) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++; }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

/** sha256 of a string's UTF-8 bytes, as 64 lowercase hex chars. */
export function sha256Hex(str) {
  const bytes = utf8(String(str));
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const hi = Math.floor(bitLen / 0x100000000), lo = bitLen >>> 0;
  bytes.push(hi >>> 24, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255, lo >>> 24, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const W = new Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < bytes.length; off += 64) {
    for (let t = 0; t < 16; t++) {
      const j = off + t * 4;
      W[t] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) | 0;
    }
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(W[t - 15], 7) ^ rotr(W[t - 15], 18) ^ (W[t - 15] >>> 3);
      const s1 = rotr(W[t - 2], 17) ^ rotr(W[t - 2], 19) ^ (W[t - 2] >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K256[t] + W[t]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  return H.map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

/** The agent's hash, exactly as genome.js hashFromId: "0x" + sha256(agentId). */
export function hashFromId(id) { return '0x' + sha256Hex(id); }

/* ------------------------------------------------------------------ stream (as genome.js) */

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

function sfc32(a, b, c, d) {
  return function () {
    a |= 0; b |= 0; c |= 0; d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

function fmix32(h) {
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

const HASH_RE = /^0x[0-9a-f]{64}$/;
function normalizeHash(hash) {
  const h = String(hash).trim().toLowerCase();
  const x = h.startsWith('0x') ? h : '0x' + h;
  if (!HASH_RE.test(x)) throw new Error(`Block Buddies: expected a 32-byte hex hash (0x + 64 hex), got "${hash}"`);
  return x;
}

/** genome.js `stream`, byte for byte: 8 hash words mixed with FNV-1a(label), sfc32, 12 warm-up steps. */
export function stream(hash, label) {
  const hex = normalizeHash(hash).slice(2);
  const w = [];
  for (let i = 0; i < 8; i++) w.push(parseInt(hex.slice(i * 8, i * 8 + 8), 16) >>> 0);
  const L = fnv1a(label);
  const s = [0, 1, 2, 3].map(i => {
    const k = fmix32((L + Math.imul(i + 1, 0x9e3779b9)) >>> 0);
    const hi = ((w[i + 4] << 16) | (w[i + 4] >>> 16)) >>> 0;
    return fmix32((w[i] ^ hi ^ k) >>> 0);
  });
  const R = sfc32(s[0], s[1], s[2], s[3]);
  for (let i = 0; i < 12; i++) R();
  return R;
}

/* ------------------------------------------------------------------ names */

export const ROMAN = Object.freeze(['', 'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x']);
const SUFFIX = new Map(ROMAN.slice(2).map((r, i) => [r, i + 2])); // ii..x -> 2..10

// Apostrophes and look-alikes, deleted (O'Brass = O’Brass = O‘Brass = obrass). Removed before
// NFKD too, because ´ and similar marks would otherwise decompose into a space plus an accent.
const APOS = /['’‘‛ʼʻʽʹ`´′＇｀]/gu;
// A zero-width joiner survives only inside an emoji ZWJ sequence; anywhere else it is invisible.
const STRAY_ZWJ = /(?<![\p{Extended_Pictographic}\p{Emoji_Modifier}])‍|‍(?!\p{Extended_Pictographic})/gu;

/**
 * The canonical form of any name (names v1; spec in NAMES.md "normalize"):
 *  1. delete apostrophes;  2. NFKD;  3. delete default-ignorable code points (zero-width space
 *     and joiners, soft hyphen, BOM, variation selectors, Hangul fillers, tags), except a ZWJ
 *     inside an emoji sequence;  4. case-fold (lower, upper, lower: ß and ẞ give ss), after the
 *     compatibility decomposition so 𝐁𝐫𝐚𝐬𝐬, ℬrass and ™ fold too;  5. NFKD, drop U+0300-036F
 *     (Café = Cafe), NFC;  6. every run of characters that are not letters, digits, marks, emoji
 *     or flag letters becomes one space; trim.  normalize(normalize(x)) === normalize(x).
 * "brass  otto!" and "Brass-Otto" both give "brass otto". Other scripts, digits and emoji
 * survive, so any string still names a free buddy; isMintable() is stricter. For a-z input
 * only steps 1 and 6 can change anything.
 */
export function normalize(name) {
  return String(name ?? '')
    .replace(APOS, '')
    .normalize('NFKD')
    .replace(/\p{Default_Ignorable_Code_Point}/gu, c => (c === '‍' ? c : ''))
    .toLowerCase().toUpperCase().toLowerCase()
    .normalize('NFKD').replace(/[̀-ͯ]/g, '').normalize('NFC')
    .replace(APOS, '')
    .replace(STRAY_ZWJ, '')
    .replace(/[^\p{L}\p{N}\p{M}\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}‍]+/gu, ' ')
    .trim();
}

/** Title Case for display, never all caps. A trailing roman suffix shows as II..X. */
export function display(name) {
  const t = normalize(name).split(' ').filter(Boolean);
  return t.map((w, i) => (i > 0 && i === t.length - 1 && SUFFIX.has(w)) ? w.toUpperCase()
    : w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/** "0x" + 64 hex. The seed for genome(): pass it a nickname and you get that buddy. */
export function nameHash(name) {
  const n = normalize(name);
  if (!n) throw new Error('Block Buddies: a name needs at least one letter, digit or emoji');
  return '0x' + sha256Hex(NAME_PREFIX + n);
}

/** The generator's two words for a hash, before OVERRIDES. Draws again on a filtered pair. */
export function nicknamePair(hash) {
  const R = stream(hash, NICKNAME_LABEL);
  for (let i = 0; i < 64; i++) {
    const a = LIST_A[Math.floor(R() * LIST_A.length)];
    const b = LIST_B[Math.floor(R() * LIST_B.length)];
    if (pairAllowed(a, b)) return [a, b];
  }
  throw new Error('Block Buddies: nickname stream exhausted'); // unreachable in practice
}

/** Default nickname for a 32-byte hash, in display form ("Brass Otto"). */
export function nickname(hash) {
  const key = nicknamePair(hash).join(' ');
  return display(Object.prototype.hasOwnProperty.call(OVERRIDES, key) ? OVERRIDES[key] : key);
}

/** A DorkOS agent's default nickname. Its buddy is genome(nameHash(nicknameForId(id))). */
export function nicknameForId(id) { return nickname(hashFromId(id)); }

/** True if the name is one the generator can produce (two list words, an allowed pair). */
export function isGenerated(name) {
  const n = normalize(name);
  if (Object.values(OVERRIDES).some(v => normalize(v) === n)) return true;
  if (Object.prototype.hasOwnProperty.call(OVERRIDES, n)) return false;
  const p = n.split(' ');
  return p.length === 2 && A_SET.has(p[0]) && B_SET.has(p[1]) && pairAllowed(p[0], p[1]);
}

/**
 * Can this name be minted on-chain? Its normalized form must be lowercase a-z words with
 * single spaces (a roman suffix ii..x is just letters), 1..MAX_MINT_LENGTH characters.
 * One token per normalized name. Anything else still works as a free buddy via nameHash.
 */
export function isMintable(name) {
  const n = normalize(name);
  return n.length > 0 && n.length <= MAX_MINT_LENGTH && /^[a-z]+( [a-z]+)*$/.test(n);
}

/** Split a trailing roman suffix: "Brass Otto III" -> { base: "brass otto", n: 3 }. */
export function parseSuffix(name) {
  const t = normalize(name).split(' ').filter(Boolean);
  if (t.length > 1 && SUFFIX.has(t[t.length - 1])) return { base: t.slice(0, -1).join(' '), n: SUFFIX.get(t[t.length - 1]) };
  return { base: t.join(' '), n: 1 };
}

/** Local-only disambiguation: withSuffix("Brass Otto", 2) -> "Brass Otto II". n is 1..10. */
export function withSuffix(name, n) {
  if (!Number.isInteger(n) || n < 1 || n > 10) throw new RangeError('Block Buddies: suffix n must be an integer from 1 to 10');
  const { base } = parseSuffix(name);
  return display(n === 1 ? base : `${base} ${ROMAN[n]}`);
}

/**
 * Default nicknames for one install's agents, given in creation order. When two agents draw
 * the same default, the later one gets " II", then " III"... Local only: minting never renames.
 */
export function assignNicknames(idsInCreationOrder) {
  const seen = new Map();
  return idsInCreationOrder.map(id => {
    const base = nicknameForId(id), k = normalize(base), n = (seen.get(k) || 0) + 1;
    seen.set(k, n);
    const name = withSuffix(base, n);
    return { id, nickname: name, hash: nameHash(name) };
  });
}
