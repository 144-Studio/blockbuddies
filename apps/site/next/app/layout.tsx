import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { Provider } from '@/components/provider';
import './global.css';

export const metadata: Metadata = { metadataBase: new URL('https://blockbuddies.io') };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    // The theme script sets data-scheme before React starts.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script src="/assets/theme.js" />
      </head>
      <body>
        <Provider>
          <DocsLayout tree={{ name: 'Block Buddies', children: [{ type: 'page', name: 'Docs', url: '/docs' }] }} nav={{ title: 'Block Buddies', url: '/' }} themeSwitch={{ enabled: false }}>
            {children}
          </DocsLayout>
        </Provider>
      </body>
    </html>
  );
}
