# 1. Move the site to Next.js and Fumadocs

- **Status:** accepted, pending the script test
- **Date:** 2026-12-25

## Why

The site is 323 finished HTML pages with no shared source. Changing a header or a snippet means patching every
page. The docs have no search or navigation of their own.

## Decision

Build the site with Next.js, and the docs and setup guides with Fumadocs. Avatar Spec will use the same stack, so work on
one helps the other.

## What it costs

- Every current address must keep working, including 614 redirects and the permanent images in `/r/`.
- The current security policy allows no inline scripts. Next.js adds some to static pages by default, so this needs an
  answer before any page moves.
- The site gains dependencies and a real build step.

The steps are in [the migration plan](../site-migration.md).
