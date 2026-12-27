'use client';
import { TOCItem, useItems } from 'fumadocs-core/toc';
import { useEffect, useRef, useState } from 'react';

/** This page's contents on a phone or tablet: a button that names the section being read, and opens the list. */
export function Contents() {
  const items = useItems();
  const [open, setOpen] = useState(false);
  const nav = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const section = items.find((item) => item.active)?.original.title;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    const onClick = (e: MouseEvent) => { if (!nav.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener('keydown', onKey);
    addEventListener('click', onClick);
    return () => { removeEventListener('keydown', onKey); removeEventListener('click', onClick); };
  }, [open]);

  return (
    <nav ref={nav} className="bb-contents" aria-label="On this page">
      <button ref={button} type="button" aria-expanded={open} aria-controls="bb-contents-list" onClick={() => setOpen(!open)}>
        <span>{section && !open ? <><span className="sr-only">On this page: </span>{section}</> : 'On this page'}</span>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
      </button>
      <ol id="bb-contents-list" hidden={!open}>
        {items.map(({ id, original }) => <li key={id}><TOCItem href={original.url} autoScroll={false} onClick={() => setOpen(false)}>{original.title}</TOCItem></li>)}
      </ol>
    </nav>
  );
}
