// 404: one sheepish buddy, and it's a toy (it knows it's lost).
import { g, hashFromName, Tile } from './buddies.js';
import { single } from './toys.js';
const el = document.querySelector('[data-bb-lost]'), gen = g(hashFromName('lost'));
const h = single(el, gen, { size: 96, name: 'Lost' });
if (!h.toy.mounted) new Tile(el, gen.hash, { size: 96, rest: { mood: 'sheepish' } });
else h.toy.setState('sheepish');
