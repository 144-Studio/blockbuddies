'use client';
import type { ReactNode } from 'react';
import { RootProvider } from 'fumadocs-ui/provider/next';
import { PageLink } from './link';

/** Fumadocs' settings. The site has its own theme switch (assets/theme.js), and there is no search yet. */
export function Provider({ children }: { children: ReactNode }) {
  return <RootProvider components={{ Link: PageLink }} theme={{ enabled: false }} search={{ enabled: false }}>{children}</RootProvider>;
}
