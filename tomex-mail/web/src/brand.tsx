/** A round initial for every address. The colour comes from the address, so the same sender always looks the same. */
const COLOURS = ['#1a56c4', '#0f766e', '#b4472f', '#6d4bb0', '#2b6f9c', '#a03d68', '#4d6b24', '#875a08', '#3d4f8f', '#8a4a7d'];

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

export function Logo({ size = 28, word = true }: { size?: number; word?: boolean }) {
  return (
    <span className="logo" style={{ gap: size * 0.34, fontSize: size * 0.72 }}>
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9" fill="var(--brand)" /><path d="M7 9h18v4.500h-6.600V24h-4.800V13.500H7z" fill="#fff" /></svg>
      {word && 'Tomex'}
    </span>
  );
}
