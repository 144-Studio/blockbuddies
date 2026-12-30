// The site sends its three /api/ addresses to the claim service, which is deployed on its own from apps/claim-api.

export const SERVICE = 'https://claims.blockbuddies.io';
export const ROUTES = ['/api/claim', '/api/link', '/api/name'];

const REWRITES = ROUTES.map((source) => ({ source, destination: SERVICE + source }));
// The service sets how long an answer may be kept. Without this, the site's own host would keep a copy as well.
const NOT_KEPT = { source: '/api/(.*)', headers: [{ key: 'x-vercel-enable-rewrite-caching', value: '0' }] };
const SETTINGS = ['cleanUrls', 'trailingSlash', 'headers', 'redirects', 'rewrites'];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Whether a built site sends exactly those addresses there, and nothing anywhere else. `host` is its vercel.json, `files` its files. */
export function serviceProblems(host, files) {
  const caching = (host.headers ?? []).filter((r) => r.headers.some((h) => /rewrite-caching/i.test(h.key)));
  return [
    ...(same(host.rewrites, REWRITES) ? [] : [`vercel.json: the rewrites must be exactly ${ROUTES.join(', ')}, each to the same address at ${SERVICE}`]),
    ...(same(caching, [NOT_KEPT]) ? [] : ['vercel.json: answers from the claim service must not be kept by the site as well']),
    ...Object.keys(host).filter((k) => !SETTINGS.includes(k)).map((k) => `vercel.json: ${k} isn't a setting this site uses`),
    ...files.filter((f) => /^\/api(\/|$)/i.test(f)).map((f) => `${f}: the claim service isn't part of the site`),
  ];
}
