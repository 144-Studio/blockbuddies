// The site runs under a strict CSP (style-src 'self': no inline styles). The renderer and toy are
// vendored unchanged, and their output carries a few inline styles that ABX (on-chain, no stylesheet)
// needs. Here, and only here, those are mapped to classes in bb.css. CSSOM writes (el.style.x = …)
// aren't governed by style-src, so the print's per-buddy blink phase is set that way.
const ATTR = {
  'overflow:visible': '',                    // .bb-buddy svg, .bb-toy svg { overflow: visible }
  'mix-blend-mode:multiply': 'bb-r-mul',     // riso and newsprint overprint
  'isolation:isolate': 'bb-r-iso',
};
export const misses = (globalThis.__bbStyleMisses = []);                    // any style we don't know: stripped, recorded for the checks
const NOTE = /<div aria-hidden="true" style="[^"]*left:calc\(100% \+ 10px\)[^"]*">/g;   // toy: the note beside the buddy
const HELP = /<div aria-hidden="true" style="[^"]*top:calc\(100% \+ 8px\)[^"]*">/g;      // toy: the "?" key list

/** SVG/HTML from the renderer or toy → the same markup with no inline style. Returns { html, blink }. */
export function clean(html) {
  let blink = null;
  html = html.replace(/<style>([\s\S]*?)<\/style>/g, (m, css) => {
    const d = /animation:bbBlink ([\d.]+)s (-?[\d.]+)s/.exec(css);   // the print blink: its CSS is in bb.css
    if (d) blink = { delay: +d[2] }; else misses.push('style element');
    return '';
  });
  html = html.replace(NOTE, '<div aria-hidden="true" class="bb-toy__note">').replace(HELP, '<div aria-hidden="true" class="bb-toy__help">');
  html = html.replace(/<(\w+)([^>]*?) style="([^"]*)"/g, (m, tag, attrs, css) => {
    const cls = ATTR[css];
    if (cls === undefined) { misses.push(css); return `<${tag}${attrs}`; }
    if (!cls) return `<${tag}${attrs}`;
    return /\sclass="/.test(attrs) ? `<${tag}${attrs.replace(/\sclass="/, ` class="${cls} `)}` : `<${tag}${attrs} class="${cls}"`;
  });
  return { html, blink };
}

/** Write clean markup into el; the print's blink phase goes on through CSSOM. */
let nextScope = 0;
/** The renderer's ids are per buddy and size, so one buddy drawn twice at a size repeats them: scope them per element. */
function scope(el, h) {
  const k = (el.__bbScope ??= `-${(nextScope++).toString(36)}`);
  return h.replace(/\bid="([^"]+)"/g, `id="$1${k}"`).replace(/url\(#([^)]+)\)/g, `url(#$1${k})`).replace(/href="#([^"]+)"/g, `href="#$1${k}"`);
}
export function put(el, html) {
  let { html: h, blink } = clean(html);
  h = scope(el, h);
  setHTML.call(el, h);
  if (blink) el.querySelectorAll('.bb-blink, .bb-bf').forEach(n => { n.style.animationDelay = `${blink.delay}s`; });
}

/** toy.js writes el.innerHTML itself on every frame; give that one element a cleaning setter. */
const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML'), setHTML = desc.set;
export function guard(el) {
  if (el.__bbGuard) return el;
  Object.defineProperty(el, 'innerHTML', { configurable: true, get() { return desc.get.call(this); }, set(v) { put(this, v); } });
  el.__bbGuard = true;
  return el;
}
