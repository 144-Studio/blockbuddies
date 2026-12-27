import type { ComponentProps } from 'react';

/**
 * Every link is a plain one, so every page loads in full. Next.js can change pages without a reload, and the browser
 * would then keep the first page's security policy on the next page, which could be one where people connect a wallet.
 * Fumadocs uses this component for its own links too.
 */
export function PageLink({ prefetch: _, ...rest }: ComponentProps<'a'> & { prefetch?: boolean }) {
  return <a {...rest} />;
}
