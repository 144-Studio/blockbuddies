import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { Provider } from '@/components/provider';
import { CloseMenu, NoTitle, PhoneBar, SiteHeader } from '@/components/shell';
import { footer, headerFor, ORIGIN, pageTree } from '@/lib/pages';
import { NEXT_PAGES } from '../pages.mjs';
import './global.css';

export const metadata: Metadata = {
  metadataBase: new URL(ORIGIN),
  manifest: '/site.webmanifest',
  icons: {
    icon: [
      { url: '/assets/favicon.svg', type: 'image/svg+xml' },
      { url: '/favicon.ico', sizes: '16x16 32x32 48x48' },
      { url: '/favicon-48.png', sizes: '48x48', type: 'image/png' },
      { url: '/favicon-96.png', sizes: '96x96', type: 'image/png' },
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: '/apple-touch-icon.png',
  },
};
export const viewport: Viewport = {
  viewportFit: 'cover',
  themeColor: [{ media: '(prefers-color-scheme: light)', color: '#f4f3f1' }, { media: '(prefers-color-scheme: dark)', color: '#171614' }],
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    // The theme script sets data-scheme before React starts.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script src="/assets/theme.js" />
        <script type="module" src="/assets/site.js" />
      </head>
      <body>
        <a className="bb-skip" href="#main">Skip to content</a>
        <Provider>
          <SiteHeader headers={Object.fromEntries(['', ...NEXT_PAGES].map((p) => [p, headerFor(p)]))} />
          <DocsLayout tree={pageTree()} slots={{ navTitle: NoTitle, header: PhoneBar }} sidebar={{ collapsible: false, banner: <CloseMenu /> }} themeSwitch={{ enabled: false }}>
            {children}
          </DocsLayout>
        </Provider>
        <div className="contents" dangerouslySetInnerHTML={{ __html: footer }} />
      </body>
    </html>
  );
}
