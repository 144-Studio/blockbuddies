import { join } from 'node:path';
import type { NextConfig } from 'next';

export default {
  output: 'export', // plain files: /docs is written as docs.html, the name it has today
  generateBuildId: () => 'site', // a fixed id, so two builds of one commit are the same file for file
  turbopack: { root: join(import.meta.dirname, '../../..') },
} satisfies NextConfig;
