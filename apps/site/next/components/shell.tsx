'use client';
import { SidebarTrigger, useSidebar } from 'fumadocs-ui/layouts/docs/slots/sidebar';
import { usePathname } from 'next/navigation';

/**
 * The site's own header or footer, with the link to this page marked as the current one. React sets it once and leaves it
 * alone, because site.js puts the wordmark and theme button to work.
 */
export function SitePart({ html }: { html: string }) {
  const path = usePathname();
  // In the footer, only the setup links are marked: the header already marks the others.
  const marks = html.startsWith('<header') || path.startsWith('/setup');
  return <div className="contents" dangerouslySetInnerHTML={{ __html: !marks ? html : html.replace(new RegExp(`<a href="${path}"[^>]*`), '$& aria-current="page"') }} />;
}

/** Fumadocs puts a site title in its sidebar and phone bar. The header above already has one. */
export const NoTitle = () => null;

/** The phone's bar, in place of Fumadocs' own: a menu button that says what it is. */
export const PhoneBar = () => (
  <div id="nd-subnav" className="[grid-area:header] sticky top-(--fd-docs-row-1) z-30 flex items-center h-(--fd-header-height) md:hidden max-md:layout:[--fd-header-height:--spacing(12)]">
    <SidebarTrigger aria-label={undefined} className="flex items-center gap-2">
      <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false"><path d="M3 5.5h14M3 10h14M3 14.5h14" stroke="currentColor" strokeWidth="1.5" /></svg>
      All docs
    </SidebarTrigger>
  </div>
);

/** Closes the phone's menu, in place of Fumadocs' own button, which shows a sidebar and says "Close Sidebar". */
export function CloseMenu() {
  if (useSidebar().mode !== 'drawer') return null;
  return (
    <SidebarTrigger aria-label="Close menu" className="bb-close">
      <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false"><path d="m5 5 10 10M15 5 5 15" stroke="currentColor" strokeWidth="1.5" /></svg>
    </SidebarTrigger>
  );
}
