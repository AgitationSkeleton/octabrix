/**
 * A small proof of work for hosting and uploading, to slow down scripted spam (the server's
 * server/src/pow.js): the server hands out a one-use challenge and a difficulty `bits`; the game
 * finds a nonce such that SHA-256(challenge + ":" + nonce) starts with `bits` zero bits. At the
 * default 18 bits that is about 260 000 hashes on average, a fraction of a second on a laptop.
 *
 * SHA-256 is done here in plain code (synchronous, one 64-byte block for these short strings):
 * crypto.subtle's per-call overhead would make the search several times slower.
 */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const W = new Uint32Array(64);
const H = new Uint32Array(8);

function block(m: Uint8Array, off: number) {
  for (let i = 0; i < 16; i++) W[i] = (m[off + 4 * i] << 24) | (m[off + 4 * i + 1] << 16) | (m[off + 4 * i + 2] << 8) | m[off + 4 * i + 3];
  for (let i = 16; i < 64; i++) {
    const a = W[i - 15];
    const b = W[i - 2];
    const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
    const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
    W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
  }
  let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
  for (let i = 0; i < 64; i++) {
    const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
    const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
  }
  H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
}

/** SHA-256 of an ASCII string, as eight 32-bit words. */
export function sha256Words(ascii: string): Uint32Array {
  const n = ascii.length;
  const len = (Math.floor((n + 8) / 64) + 1) * 64;
  const m = new Uint8Array(len);
  for (let i = 0; i < n; i++) m[i] = ascii.charCodeAt(i) & 0xff;
  m[n] = 0x80;
  const bits = n * 8;
  m[len - 4] = (bits >>> 24) & 0xff;
  m[len - 3] = (bits >>> 16) & 0xff;
  m[len - 2] = (bits >>> 8) & 0xff;
  m[len - 1] = bits & 0xff;
  H.set([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  for (let o = 0; o < len; o += 64) block(m, o);
  return H;
}

export function sha256Hex(ascii: string): string {
  return [...sha256Words(ascii)].map((w) => (w >>> 0).toString(16).padStart(8, '0')).join('');
}

/** Leading zero bits of a hash given as 32-bit words. */
export function leadingZeroBits(h: Uint32Array): number {
  let n = 0;
  for (const w of h) {
    if (w === 0) {
      n += 32;
      continue;
    }
    return n + Math.clz32(w);
  }
  return n;
}

/** Find a nonce for a challenge (yields to the page every few thousand tries). */
export async function solvePow(challenge: string, bits: number, maxTries = 1 << 26): Promise<string> {
  if (bits <= 0) return '0';
  const prefix = challenge + ':';
  for (let nonce = 0; nonce < maxTries; nonce++) {
    if (leadingZeroBits(sha256Words(prefix + nonce)) >= bits) return String(nonce);
    if ((nonce & 16383) === 16383) await new Promise((r) => setTimeout(r, 0));
  }
  throw new Error('Could not finish the anti-spam check. Try again.');
}
