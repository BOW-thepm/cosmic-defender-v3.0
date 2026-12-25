/** A round initial for every address. The colour comes from the address, so the same sender always looks the same. */
const COLOURS = ['#1546e6', '#0f766e', '#b4472f', '#6d4bb0', '#2b6f9c', '#a03d68', '#4d6b24', '#875a08', '#3d4f8f', '#8a4a7d'];

function hash(text: string) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.codePointAt(0)!, 16777619);
  h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13;
  return h >>> 0;
}

export function Avatar({ address, name, size = 36, photo }: { address: string; name?: string; size?: number; photo?: string | null }) {
  const letter = [...(name || address || '?').trim()].find((c) => /[\p{L}\p{N}]/u.test(c))?.toUpperCase() ?? '?';
  return (
    <span className="avatar" aria-hidden="true" style={{ width: size, height: size, fontSize: size * 0.42, background: COLOURS[hash(address.toLowerCase()) % COLOURS.length] }}>
      {photo ? <img src={photo} alt="" width={size} height={size} /> : letter}
    </span>
  );
}

/** The TMX tile. The letters are drawn, so they look the same with any font. */
export const TMX = 'M7.3 15.300h7v1.800h-2.450v7.600h-2.100v-7.600H7.300zM15.100 24.700v-9.400H18l1.600 5.600 1.600-5.600h2.900v9.400h-1.900v-6.900l-1.950 6.900h-1.300L17 17.800v6.900zM24.500 15.300H27l1.600 2.900 1.600-2.900h2.400l-2.750 4.550 2.850 4.850h-2.500l-1.700-3.200-1.700 3.200h-2.450l2.850-4.850z';

export function Logo({ size = 28, word = true }: { size?: number; word?: boolean }) {
  return (
    <span className="logo" style={{ gap: size * 0.22, fontSize: size * 0.62 }}>
      <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="11" fill="var(--brand)" /><path d={TMX} fill="#fff" /></svg>
      {word && 'TOMEX'}
    </span>
  );
}
