import type { ComponentProps } from 'react';

/**
 * Every link is a plain one, so every page loads in full. Next.js can change pages without a reload, and the browser
 * would then keep the first page's security policy on the next page, which could be one where people connect a wallet.
 * Fumadocs uses this component for its own links too.
 */
export function PageLink({ prefetch: _, ref, ...rest }: ComponentProps<'a'> & { prefetch?: boolean }) {
  return <a ref={(a) => { keepName(a); if (typeof ref === 'function') return ref(a); if (ref) ref.current = a; }} {...rest} />;
}

/**
 * On a setup guide, setup.js adds ?name=<the reader's buddy> to every link to another guide. The phone's menu isn't in the
 * page until it opens, so its links take what the footer's have by then.
 */
function keepName(link: HTMLAnchorElement | null) {
  const query = document.querySelector<HTMLAnchorElement>('.bb-foot a[href^="/setup/"]')?.search;
  // Written as an attribute, so the address stays relative: that's how setup.js finds these links again.
  if (query && link?.getAttribute('href')?.startsWith('/setup/')) link.setAttribute('href', link.pathname + query);
}
