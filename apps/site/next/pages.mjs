// Whether the site serves these pages. Off: apps/site/build.mjs ignores this folder and serves the old ones, from public/.
export const NEXT_LIVE = true;

// The pages this project builds, by their exact addresses. The build fails if it makes any other, or misses one.
export const NEXT_PAGES = [
  '/docs', '/agents', '/setup',
  ...['claude', 'chatgpt', 'gemini', 'perplexity', 'muse', 'dots', 'grok-bot', 'dorkos', 'codex', 'github', 'linear', 'any-agent',
    'slack', 'discord', 'telegram', 'teams', 'x', 'bluesky', 'onchain'].map((name) => `/setup/${name}`),
];
