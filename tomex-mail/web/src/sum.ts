/** SHA-256 for short text. The browser's own version answers one promise at a time, which is far too slow for thousands in a row. */
const primes: number[] = [];
for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n);
const part = (x: number) => ((x - Math.floor(x)) * 2 ** 32) | 0;
const K = primes.map((p) => part(Math.cbrt(p))), START = primes.slice(0, 8).map((p) => part(Math.sqrt(p)));
const w = new Int32Array(64);

/** The hash's first 32 bits. Enough, because no challenge asks for more zeros than that. */
export function firstWord(text: string): number {
  const size = Math.ceil((text.length + 9) / 64) * 16, words = new Int32Array(size);
  for (let i = 0; i < text.length; i++) words[i >> 2]! |= text.charCodeAt(i) << (24 - (i % 4) * 8);
  words[text.length >> 2]! |= 0x80 << (24 - (text.length % 4) * 8);
  words[size - 1] = text.length * 8;
  const h = Int32Array.from(START);
  for (let at = 0; at < size; at += 16) {
    let [a, b, c, d, e, f, g, i0] = h as unknown as number[] as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      if (i < 16) w[i] = words[at + i]!;
      else {
        const x = w[i - 15]!, y = w[i - 2]!;
        w[i] = (w[i - 16]! + w[i - 7]! + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10))) | 0;
      }
      const t1 = (i0 + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K[i]! + w[i]!) | 0;
      const t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      i0 = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, i0].forEach((v, i) => { h[i] = (h[i]! + v) | 0; });
  }
  return h[0]! >>> 0;
}
export function solve(salt: string, bits: number): number {
  let answer = 0;
  while (Math.clz32(firstWord(salt + answer)) < bits) answer++;
  return answer;
}
