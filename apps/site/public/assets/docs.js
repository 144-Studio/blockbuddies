// Docs: the running canvas demo (the renderer's own draw()), the states table and the precedence line.
import { draw, PRECEDENCE } from '../vendor/render.js';
import { Tile, g, hashFromId, hashFromName, nicknameFor, reduced, RENDERER, EXPRESSIONS, speakStill } from './buddies.js';
import { scheme } from './site.js';

document.querySelectorAll('[data-renderer]').forEach(el => { el.textContent = RENDERER; });
document.querySelector('[data-bb-precedence]').textContent = PRECEDENCE.join('  >  ');

// States table: one 28px buddy per row, held in its pose (list size: no loops).
const sample = hashFromId('blockbuddies.io/docs');
for (const tr of document.querySelectorAll('[data-bb-states] tbody tr')) {
  const x = EXPRESSIONS.find(e => e.key === tr.dataset.x);
  const span = document.createElement('span');
  tr.firstElementChild.append(span);
  new Tile(span, sample, { size: 28, list: true, rest: x.expr, label: x.key });
}

// Canvas demo: draw(ctx, g, { size, state, t, hover }) every frame while on screen.
const cv = document.querySelector('[data-bb-canvas]'), ctx = cv.getContext('2d');
const gen = g(hashFromName(nicknameFor(hashFromId('support-bot-7')))); // name path, same buddy as the home page
let state = 'thinking', set = performance.now(), from = null, on = false, raf = 0;
const states = ['thinking', 'working', 'speaking', 'needs-you', 'idle'];
const group = document.querySelector('[data-bb-canvas-states]');
for (const s of states) {
  const b = Object.assign(document.createElement('button'), { type: 'button', className: 'bb-copy', textContent: s });
  b.setAttribute('aria-pressed', String(s === state));
  b.addEventListener('click', () => {
    from = { state }; state = s; set = performance.now();
    group.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x.textContent === s)));
    if (reduced()) paint(0);
  });
  group.append(b);
}
function paint(t) {
  ctx.clearRect(0, 0, 240, 240);
  // reduced motion: speaking holds one half-open shape (1.10 mouths)
  draw(ctx, gen, { size: 240, state, t, from, hover: true, scheme: scheme(), motion: reduced() ? 'still' : 'full', ...(reduced() && state === 'speaking' ? speakStill(gen, 240, true) : {}) });
}
function loop(now) { raf = 0; if (!on || reduced()) return; paint(now - set); raf = requestAnimationFrame(loop); }
new IntersectionObserver(([e]) => { on = e.isIntersecting; if (on && !raf) raf = requestAnimationFrame(loop); }).observe(cv);
paint(0);
