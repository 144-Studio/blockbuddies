// Toy mode (bb-toy, vendored unchanged). A single buddy at 48px or more is a toy you can play with;
// lists and the wall are look-only (eyes follow while you point at one). Under reduced motion the toy
// snaps every reaction to its held pose (toy.js does this itself, and follows the setting live).
// toy.js paints its element on every frame: guard() keeps that markup CSP-clean (see csp.js).
import { createToy } from '../vendor/toy.js';
import { scheme } from './site.js';
import { guard } from './csp.js';
import { track } from './gaze.js';

/** A single buddy as a toy. Re-mounts on theme change. Returns { toy, destroy }. */
export function single(el, gen, { size, name = '', life = false } = {}) {
  guard(el);
  const h = { toy: null };
  const make = () => { h.toy?.destroy(); h.toy = createToy(el, gen, { size, scheme: scheme(), name, life }); };
  const onScheme = () => make();
  document.addEventListener('bb:scheme', onScheme);
  make();
  h.destroy = () => { document.removeEventListener('bb:scheme', onScheme); h.toy?.destroy(); h.toy = null; };
  return h;
}

/**
 * The print with a toy over its tile (as on the testnet live view). The print stays underneath;
 * the toy fades in when someone engages and back out once it has rested ~4s after they leave.
 * While it's up, the print's own tile is hidden (no ghost double).
 */
export function overPrint(host, gen, name) {
  const poster = gen.derived.art.mount === 'poster-margin';
  const box = poster ? { x: 14, y: 10, s: 72 } : { x: 0, y: 0, s: 100 };
  const frame = document.createElement('div'); frame.className = 'bb-print__toy';
  Object.assign(frame.style, { left: box.x + '%', top: box.y + '%', width: box.s + '%', height: box.s + '%' });   // CSSOM
  const el = document.createElement('div'); frame.append(el); host.append(frame);
  let h = null, shown = 'idle', away = 0, inside = false;
  const up = v => { frame.classList.toggle('is-on', v); host.classList.toggle('is-toy', v); };
  const make = () => {
    h?.destroy();
    h = single(el, gen, { size: Math.max(48, Math.round(host.clientWidth * box.s / 100)), name, life: true });
    if (!h.toy.mounted) { frame.remove(); return; }   // headless or tiny: the print alone
    el.classList.add('bb-fed');
    // the life sim (1.7.3) drives it: whenever it shows something, the toy is up over the print
    h.toy.on('expression', x => { shown = x; if (x !== 'idle') { up(true); if (!inside) off(); } });
    h.toy.on('reaction', () => { if (!frame.classList.contains('is-on')) { up(true); if (!inside) off(); } });
  };
  const on = () => { inside = true; clearTimeout(away); up(true); };
  const off = () => {
    inside = false; clearTimeout(away);
    const rest = () => { if (inside) return; if (shown === 'idle') up(false); else away = setTimeout(rest, 1000); };
    away = setTimeout(rest, 4000);
  };
  make();
  // v1.3.2: it looks at the pointer anywhere on the page, at full strength; while it looks, the toy is up
  track({ el, toy: () => h?.toy, full: true, look: v => { if (v) { clearTimeout(away); up(true); } else if (!inside) off(); } });
  const fed = feed(frame, { el: () => (h?.toy?.mounted ? el : null), tap: (x, y) => { on(); fed.boop(x, y); off(); } });
  frame.addEventListener('touchstart', on, { passive: true }); frame.addEventListener('touchend', off);
  frame.addEventListener('pointerenter', on); frame.addEventListener('pointerdown', on); frame.addEventListener('focusin', on);
  frame.addEventListener('pointerleave', off); frame.addEventListener('focusout', off);
  let rz = 0; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(make, 150); });
  return {
    frame,
    get toy() { return h?.toy; },
    /** Show a state or mood (or 'idle'). The toy tweens there itself; the print hides under it meanwhile. */
    setMode(x) {
      if (!h?.toy?.mounted) return;
      h.toy.setMode(x);   // 1.7.3: through the renderer's own transitions; 'auto' hands back to the life sim
      if (x !== 'idle' && x !== 'auto') { up(true); if (!inside) off(); }
    },
  };
}

/** A full toy on a list tile, mounted while someone is on it. The caller destroys it. */
export function toyOn(el, gen, { size, name = '' }) {
  guard(el);
  return createToy(el, gen, { size, scheme: scheme(), name });
}

/**
 * Feed a toy from a steady hit surface. toy.js repaints its element on every frame, so the node a finger
 * lands on is soon detached and the browser keeps sending that touch to it. Here the surface (the wall's
 * link, the print's frame) takes the real events; the toy's own element has pointer-events: none
 * (.bb-fed) and gets mouse-like events from us. Mouse: passed straight through. Touch: a swipe scrolls
 * the page; hold still for HOLD_MS, then drag, and it plays; a quick tap is a boop (or the link's click).
 * `el()` returns the toy's current element (or null when no toy is up); `wake()` mounts one if needed.
 */
const HOLD_MS = 260, SLOP = 6;
export function feed(surface, { el, wake = () => true, tap = null, release = () => {} }) {
  const send = (type, x, y, buttons = 0) => { const t = el(); if (t) t.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerType: 'mouse', pointerId: 7, isPrimary: true, button: 0, buttons, bubbles: true })); };
  const st = { held: false, timer: 0, t0: null, mouseDown: false };
  surface.addEventListener('pointerenter', e => { if (!e.isTrusted) return; if (e.pointerType === 'mouse' && wake()) send('pointermove', e.clientX, e.clientY); });
  surface.addEventListener('pointermove', e => { if (!e.isTrusted) return; if (e.pointerType === 'mouse') send('pointermove', e.clientX, e.clientY, st.mouseDown ? 1 : 0); });
  surface.addEventListener('pointerleave', e => { if (!e.isTrusted) return; if (e.pointerType === 'mouse' && !st.mouseDown) { send('pointerleave', e.clientX, e.clientY); release(); } });
  surface.addEventListener('pointerdown', e => { if (!e.isTrusted) return;
    if (e.pointerType !== 'mouse' || e.button > 0) return;
    if (!wake()) return;
    st.mouseDown = true; try { surface.setPointerCapture(e.pointerId); } catch {}
    send('pointerdown', e.clientX, e.clientY, 1);
  });
  const up = e => { if (!e.isTrusted) return; if (e.pointerType !== 'mouse' || !st.mouseDown) return; st.mouseDown = false; send('pointerup', e.clientX, e.clientY); if (!surface.matches(':hover')) { send('pointerleave', e.clientX, e.clientY); release(); } };
  surface.addEventListener('pointerup', up); surface.addEventListener('pointercancel', up);
  // touch
  surface.addEventListener('touchstart', e => {
    const p = e.touches[0]; st.t0 = { x: p.clientX, y: p.clientY, at: performance.now() }; st.held = false;
    clearTimeout(st.timer);
    st.timer = setTimeout(() => { if (!st.t0 || !wake()) return; st.held = true; send('pointerdown', st.t0.x, st.t0.y, 1); }, HOLD_MS);
  }, { passive: true });
  surface.addEventListener('touchmove', e => {
    const p = e.touches[0];
    if (st.held) { e.preventDefault(); send('pointermove', p.clientX, p.clientY, 1); return; }
    if (st.t0 && Math.hypot(p.clientX - st.t0.x, p.clientY - st.t0.y) > SLOP) { clearTimeout(st.timer); st.t0 = null; }   // it's a scroll
  }, { passive: false });
  const end = e => {
    clearTimeout(st.timer);
    const p = e.changedTouches[0];
    if (st.held) { send('pointerup', p.clientX, p.clientY); send('pointerleave', p.clientX, p.clientY); release(1500); }
    else if (st.t0 && e.type === 'touchend' && tap) tap(p.clientX, p.clientY);
    st.t0 = null;
  };
  surface.addEventListener('touchend', end); surface.addEventListener('touchcancel', end);
  surface.addEventListener('contextmenu', e => { if (st.held) e.preventDefault(); });
  return { get held() { return st.held; }, boop: (x, y) => { if (wake()) { send('pointerdown', x, y, 1); send('pointerup', x, y); } } };
}
