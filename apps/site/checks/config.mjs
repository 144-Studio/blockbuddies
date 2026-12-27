// What the checks need to know about this site. The checks themselves take these as arguments.

export const ORIGIN = 'https://blockbuddies.io';

// Pages the sitemap leaves out on purpose, and the other addresses it lists.
export const UNLISTED = ['/buddy'];
export const LISTED_FILES = ['/llms.txt'];

// Files whose addresses are kept for good, besides every page. Left out: the host's settings, the files only our own
// pages load, and r/, which has its own list (r/PUBLISHED.json) and its own check in build.mjs.
export const KEEP = (p) => !/^\/(r|assets|vendor|data)\/|^\/vercel\.json$/.test(p);

// Documentation pages: their search and link preview tags are saved whole, and any change has to be saved on purpose.
export const DOCS = (p) => /^\/(docs|agents|setup(\/[^/]+)?)$/.test(p);

// The buddy pages share one template, so the accessibility check opens a few of them, and every other page.
export const A11Y_PAGES = (p) => !p.startsWith('/b/') || ['/b/sheer-churro', '/b/gritty-sphinx', '/b/zingy-tarsier'].includes(p);

// Accessibility problems the site already has, by axe-core rule and page. The check reports anything else, and any
// entry here that no longer happens. Fix one and delete it; don't add to the list.
export const A11Y_KNOWN = {
  // A print button's spoken name leaves out some of its visible text.
  'label-content-name-mismatch': ['/', '/buddy', '/b/sheer-churro', '/b/gritty-sphinx', '/b/zingy-tarsier'],
  // A code block wider than the page scrolls, but not from the keyboard.
  'scrollable-region-focusable': ['/agents'],
};
