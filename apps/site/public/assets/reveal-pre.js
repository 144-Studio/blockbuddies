// v1.7: decides, before first paint, whether this portrait plays its reveal (a classic script in <head>, like theme.js).
// The first plain visit to a buddy in this tab plays it; a reload, back/forward or a second visit doesn't.
// Reduced motion gets a 150 ms crossfade instead. reveal.js clears the flag; if it never runs, CSS shows all at 2.5 s.
(function () {
  try {
    var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
    if (nav && nav.type !== 'navigate') return;
    var key = 'bb-rv:' + location.pathname + location.search;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
    document.documentElement.setAttribute('data-bb-reveal', matchMedia('(prefers-reduced-motion: reduce)').matches ? 'fade' : 'run');
  } catch (e) {}
})();
