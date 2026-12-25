// Render one buddy through the public entry points (used by CI and by the tarball check).
import { genome, hashFromId, render, RENDERER_VERSION } from 'blockbuddies';
import { createToy } from 'blockbuddies/toy';
import { nicknameForId, nameHash } from 'blockbuddies/names';

const svg = render(genome(hashFromId('hello@blockbuddies')), { size: 96 });
if (!svg.startsWith('<svg') || !svg.endsWith('</svg>')) throw new Error('render() did not return an SVG');
if (typeof createToy !== 'function') throw new Error('blockbuddies/toy is missing createToy');
const name = nicknameForId('support-bot-7');
if (name !== 'Heavy Kakapo' || !render(genome(nameHash(name)), { size: 36 }).startsWith('<svg')) throw new Error(`blockbuddies/names gave ${name}`);
console.log(`ok   ${RENDERER_VERSION}: ${svg.length} bytes of SVG; names: support-bot-7 is ${name}`);
