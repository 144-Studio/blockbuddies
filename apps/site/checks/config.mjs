// What the checks need to know about this site. The checks themselves take these as arguments.

export const ORIGIN = 'https://blockbuddies.io';

// Pages the sitemap leaves out on purpose, and the other addresses it lists.
export const UNLISTED = ['/buddy'];
export const LISTED_FILES = ['/llms.txt'];

// Files whose addresses are kept for good, besides every page. Left out: the host's settings, the files only our own
// pages load, and r/, which has its own list (r/PUBLISHED.json) and its own check in build.mjs.
export const KEEP = (p) => !/^\/(r|assets|vendor|data|_next)\/|^\/vercel\.json$/.test(p);

// Documentation pages: their search and link preview tags are saved whole, and any change has to be saved on purpose.
export const DOCS = (p) => /^\/(docs|agents|setup(\/[^/]+)?)$/.test(p);

// The buddy pages share one template, so the accessibility check opens a few of them, and every other page.
export const A11Y_PAGES = (p) => !p.startsWith('/b/') || ['/b/sheer-churro', '/b/gritty-sphinx', '/b/zingy-tarsier'].includes(p);

// Where axe-core is wrong about one element: the rule, the element and its pages. Everything else on those pages is still
// checked by the same rule, and an entry that no longer happens is reported. Fix real problems; don't list them here.
export const A11Y_EXCEPT = [
  // The label starts with the visible words, in order. axe-core runs the two caption lines together, without a space.
  { rule: 'label-content-name-mismatch', element: '.bb-print-sm', pages: ['/'] },
  // The caption says "celebrate", as the label does. axe-core reads the title inside the drawing, which is hidden.
  { rule: 'label-content-name-mismatch', element: 'button[aria-label="Play celebrate"]', pages: ['/buddy', '/b/sheer-churro', '/b/gritty-sphinx', '/b/zingy-tarsier'] },
];
