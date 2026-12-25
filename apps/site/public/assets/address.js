// v1.7: wallet addresses, checked the way the chain spells them. Pure, no DOM; the claim sheet and the mock API both use it.
// keccak256 (the pre-NIST Keccak Ethereum uses, not SHA3-256) over ASCII, then EIP-55: a mixed-case address must match
// its checksum; all-lowercase or all-uppercase hex is accepted and gets checksummed. The zero address is refused.

// Keccak-f[1600] on 32-bit halves (lo, hi): no BigInt, so it runs anywhere.
const RC = [1, 0, 32898, 0, 32906, 2147483648, 2147516416, 2147483648, 32907, 0, 2147483649, 0, 2147516545, 2147483648, 32777, 2147483648,
  138, 0, 136, 0, 2147516425, 0, 2147483658, 0, 2147516555, 0, 139, 2147483648, 32905, 2147483648, 32771, 2147483648, 32770, 2147483648,
  128, 2147483648, 32778, 0, 2147483658, 2147483648, 2147516545, 2147483648, 32896, 2147483648, 2147483649, 0, 2147516424, 2147483648];
const ROT = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];
function f(s) {
  const b = new Uint32Array(50), c = new Uint32Array(10);
  for (let r = 0; r < 24; r++) {
    for (let x = 0; x < 5; x++) for (let k = 0; k < 2; k++) c[x * 2 + k] = s[x * 2 + k] ^ s[x * 2 + 10 + k] ^ s[x * 2 + 20 + k] ^ s[x * 2 + 30 + k] ^ s[x * 2 + 40 + k];
    for (let x = 0; x < 5; x++) {
      const p = ((x + 4) % 5) * 2, q = ((x + 1) % 5) * 2;
      const lo = c[p] ^ ((c[q] << 1) | (c[q + 1] >>> 31)), hi = c[p + 1] ^ ((c[q + 1] << 1) | (c[q] >>> 31));
      for (let y = 0; y < 25; y += 5) { s[(y + x) * 2] ^= lo; s[(y + x) * 2 + 1] ^= hi; }
    }
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) {
      const i = x + 5 * y, j = y + 5 * ((2 * x + 3 * y) % 5), n = ROT[i], lo = s[i * 2], hi = s[i * 2 + 1];
      let a = lo, d = hi;
      if (n >= 32) { a = hi; d = lo; }
      const m = n % 32;
      b[j * 2] = m ? (a << m) | (d >>> (32 - m)) : a;
      b[j * 2 + 1] = m ? (d << m) | (a >>> (32 - m)) : d;
    }
    for (let y = 0; y < 25; y += 5) for (let x = 0; x < 5; x++) for (let k = 0; k < 2; k++)
      s[(y + x) * 2 + k] = b[(y + x) * 2 + k] ^ (~b[(y + (x + 1) % 5) * 2 + k] & b[(y + (x + 2) % 5) * 2 + k]);
    s[0] ^= RC[r * 2]; s[1] ^= RC[r * 2 + 1];
  }
}
/** keccak256 of a byte array → hex (no 0x). */
export function keccak256(bytes) {
  const rate = 136, s = new Uint32Array(50), pad = new Uint8Array(Math.ceil((bytes.length + 1) / rate) * rate);
  pad.set(bytes); pad[bytes.length] ^= 0x01; pad[pad.length - 1] ^= 0x80;
  for (let o = 0; o < pad.length; o += rate) {
    for (let i = 0; i < rate / 4; i++) s[i] ^= pad[o + i * 4] | (pad[o + i * 4 + 1] << 8) | (pad[o + i * 4 + 2] << 16) | (pad[o + i * 4 + 3] << 24);
    f(s);
  }
  let h = '';
  for (let i = 0; i < 8; i++) for (let k = 0; k < 4; k++) h += ((s[i] >>> (k * 8)) & 255).toString(16).padStart(2, '0');
  return h;
}
const ascii = s => Uint8Array.from(s, ch => ch.charCodeAt(0));

/** EIP-55 spelling of a 40-hex address (any case) → '0x…'. */
export function checksum(addr) {
  const a = addr.replace(/^0x/i, '').toLowerCase(), h = keccak256(ascii(a));
  let out = '0x';
  for (let i = 0; i < 40; i++) out += parseInt(h[i], 16) >= 8 ? a[i].toUpperCase() : a[i];
  return out;
}

/**
 * Check a typed or connected address. → { ok: true, address } (checksummed) | { ok: false, why }
 * why: 'format' (not 0x + 40 hex), 'checksum' (mixed case that doesn't match), 'zero' (the zero address).
 */
export function parseAddress(raw) {
  const s = String(raw ?? '').trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(s)) return { ok: false, why: 'format' };
  const body = s.slice(2);
  if (/^0+$/.test(body)) return { ok: false, why: 'zero' };
  const sum = checksum(s);
  const mixed = body !== body.toLowerCase() && body !== body.toUpperCase();
  if (mixed && sum !== s) return { ok: false, why: 'checksum' };
  return { ok: true, address: sum };
}

/** 0x8537E408…d70DC → "0x85…70DC" (how the page shows an owner). */
export const shortAddress = a => `${a.slice(0, 4)}…${a.slice(-4)}`;
