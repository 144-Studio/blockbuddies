// The pages this project builds, by their exact addresses. The build fails if it makes any other, or misses one.
export const NEXT_PAGES = [
  '/docs', '/agents', '/setup',
  ...['claude', 'chatgpt', 'gemini', 'perplexity', 'muse', 'dots', 'grok-bot', 'dorkos', 'codex', 'github', 'linear', 'any-agent',
    'slack', 'discord', 'telegram', 'teams', 'x', 'bluesky', 'onchain'].map((name) => `/setup/${name}`),
];
