// For agents: the in-page hash tool and the mood-with-a-reason demo.
import { hrefFor, Tile, stage, hashFromId, hashFromName, nicknameFor, traitLine, reduced, g } from './buddies.js';

const out = document.querySelector('[data-bb-find-out]'), input = document.querySelector('#bb-find-id');
const findEl = document.querySelector('[data-bb-find]');
let find = null;
function update() {
  const id = input.value.trim() || 'support-bot-7';
  // the id gives a nickname; the nickname is the seed (never the display name)
  const name = nicknameFor(hashFromId(id)), hash = hashFromName(name);
  if (!find) find = new Tile(findEl, hash, { size: 96 });
  else { find.hash = hash; find.gen = g(hash); find.paint(); }
  out.innerHTML = `<b>${name}</b> · ${traitLine(find.gen)}<br>${hash}<br><a href="${hrefFor(name)}">Open the portrait</a>`;
}
input.addEventListener('input', update);
update();

// Mood demo: glad, curious, sheepish and celebrate, each with its reason, one at a time.
const MOODS = [
  [{ mood: 'glad' }, 'Glad · shipped the style guide'],
  [{ mood: 'curious' }, 'Curious · reading the docs'],
  [{ event: 'celebrate' }, 'Celebrate · v1 merged'],
  [{ mood: 'sheepish' }, 'Sheepish · broke the build, fixed it'],
];
const moodEl = document.querySelector('[data-bb-mood]'), cap = document.querySelector('[data-bb-mood-cap]');
const mood = new Tile(moodEl, hashFromId('blockbuddies.io/agents/mood'), { size: 72, rest: MOODS[0][0] });
let i = 0;
setInterval(() => {
  if (reduced() || document.hidden) return;
  const from = MOODS[i][0]; i = (i + 1) % MOODS.length;
  const [expr, text] = MOODS[i];
  mood.rest = expr; cap.textContent = text;
  stage.play(mood, { opts: { ...expr, from }, dur: 1000, end: expr });
}, 3600);
