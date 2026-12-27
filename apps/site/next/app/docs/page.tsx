import type { Metadata } from 'next';
import { DocsBody, DocsPage } from 'fumadocs-ui/layouts/docs/page';

export const metadata: Metadata = { title: 'Docs · Block Buddies', alternates: { canonical: '/docs' } };

// A stand-in that proves the build. Step 3 of docs/site-migration.md puts today's words here.
export default function Page() {
  return (
    <DocsPage>
      <DocsBody>
        <h1>Docs</h1>
        <p>The documentation is moving here. This page isn't published yet.</p>
      </DocsBody>
    </DocsPage>
  );
}
