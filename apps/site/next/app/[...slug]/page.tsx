import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DocsPage } from 'fumadocs-ui/layouts/docs/page';
import { TOC, TOCProvider } from 'fumadocs-ui/layouts/docs/page/slots/toc';
import { Contents } from '@/components/contents';
import { loadPage, structuredData } from '@/lib/pages';
import { NEXT_PAGES } from '../../pages.mjs';

type Props = { params: Promise<{ slug: string[] }> };
const pageAt = async (params: Props['params']) => loadPage(`/${(await params).slug.join('/')}`) ?? notFound();

export const dynamicParams = false;
export const generateStaticParams = () => NEXT_PAGES.map((p) => ({ slug: p.split('/').filter(Boolean) }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { path, title, description, image } = await pageAt(params);
  return {
    title,
    description,
    alternates: { canonical: path, types: { 'text/plain': [{ url: '/llms.txt', title: 'llms.txt' }] } },
    openGraph: { type: 'website', siteName: 'Block Buddies', locale: 'en_US', url: path, title, description, images: [{ ...image, width: 1200, height: 630 }] },
    twitter: { card: 'summary_large_image', title, description, images: [{ url: image.url, alt: image.alt }] },
  };
}

export default async function Page({ params }: Props) {
  const { path, crumbs, toc, html, scripts } = await pageAt(params);
  return (
    <DocsPage full={!toc.length} toc={toc.map(([id, title]) => ({ title, url: `#${id}`, depth: 2 }))} tableOfContent={{ single: true }} slots={{ toc: { provider: TOCProvider, main: TOC, popover: Contents } }} breadcrumb={{ enabled: false }} footer={{ enabled: false }}>
      {/* The words are this repository's own HTML. React leaves them alone after this, so the page's script can draw in them. */}
      <div id="main" className={path.startsWith('/setup') ? 'bb-setup' : 'bb-doc'} dangerouslySetInnerHTML={{ __html: html }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData(crumbs)).replaceAll('<', '\\u003c') }} />
      {scripts.map((src) => <script key={src} type="module" src={src} />)}
    </DocsPage>
  );
}
