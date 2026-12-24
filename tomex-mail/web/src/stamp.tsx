/** Every address has its own postage stamp: colours, pattern and rotation all come from a hash of the address. */
const SETS = [
  ['#24366f', '#3b539c', '#f2b01e'], ['#1e7b72', '#2f9a8f', '#f6e3b0'], ['#b8452f', '#d0634b', '#fbe2b5'], ['#3a78b0', '#5b98cd', '#fdf3d6'],
  ['#6b3f69', '#8a5a87', '#f4c3a8'], ['#55752b', '#729546', '#fbe9a9'], ['#a84b69', '#c56c88', '#fde5d2'], ['#94660a', '#b5832a', '#fff3cf'],
] as const;

function hash(text: string) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.codePointAt(0)!, 16777619);
  h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13;
  return h >>> 0;
}

/** Outline with semicircular bites, like a stamp torn from its sheet. */
function perforated(w: number, h: number, n: number) {
  const along = (len: number, count: number, dx: number, dy: number) => {
    const step = len / count, r = step * 0.29, flat = (step - 2 * r) / 2;
    return Array.from({ length: count }, () => `l${dx * flat} ${dy * flat}a${r} ${r} 0 0 0 ${dx * 2 * r} ${dy * 2 * r}l${dx * flat} ${dy * flat}`).join('');
  };
  const m = Math.round((n * h) / w);
  return `M0 0${along(w, n, 1, 0)}${along(h, m, 0, 1)}${along(w, n, -1, 0)}${along(h, m, 0, -1)}z`;
}
const EDGE = perforated(40, 48, 7);

function Pattern({ kind, tone, light }: { kind: number; tone: string; light: string }) {
  switch (kind) {
    case 0: return <><circle cx="33" cy="7.500" r="4.500" fill={light} /><path d="M0 34q10-9 20-2t20-5v21H0z" fill={tone} /></>;
    case 1: return <path d="M0 48 40 0v12L10 48zM18 48 40 21.500v12L28 48zM0 36V24L20 0h10z" fill={tone} />;
    case 2: return <g fill="none" stroke={tone} strokeWidth="4"><circle cx="40" cy="48" r="12" /><circle cx="40" cy="48" r="22" /><circle cx="40" cy="48" r="32" /><circle cx="40" cy="48" r="42" /></g>;
    case 3: return <path d="M0 48 14 24l10 14 8-10 8 12v8zM6 8h12v3H6zm5 6h14v3H11z" fill={tone} />;
    case 4: return <g fill="none" stroke={tone} strokeWidth="3.500"><path d="M-2 14q5.500-5 11 0t11 0 11 0 11 0" /><path d="M-2 24q5.500-5 11 0t11 0 11 0 11 0" /><path d="M-2 34q5.500-5 11 0t11 0 11 0 11 0" /><path d="M-2 44q5.500-5 11 0t11 0 11 0 11 0" /></g>;
    case 5: return <><path d="M20 4 36 24 20 44 4 24z" fill={tone} /><circle cx="34" cy="7" r="3.500" fill={light} /></>;
    case 6: return <path d="M0 0h20v24H0zM20 24h20v24H20z" fill={tone} />;
    default: return <><path d="M20 48C20 30 8 26 2 26c0 12 8 20 18 22zM20 48c0-22 12-28 18-28 0 14-8 26-18 28z" fill={tone} /><circle cx="33" cy="8" r="3.500" fill={light} /></>;
  }
}

export function Stamp({ address, name, size = 36, photo }: { address: string; name?: string; size?: number; photo?: string | null }) {
  const h = hash(address.toLowerCase());
  const [base, tone, light] = SETS[h % SETS.length]!;
  const letter = [...(name || address || '?').trim()][0]?.toUpperCase() ?? '?';
  return (
    <svg className="stamp" width={size * (40 / 48)} height={size} viewBox="0 0 40 48" aria-hidden="true">
      <path d={EDGE} fill="var(--stamp-edge, #fff)" stroke="var(--stamp-line, rgb(23 34 67 / .22))" strokeWidth=".7" />
      <svg x="4" y="4" width="32" height="40" viewBox="0 0 40 48" preserveAspectRatio="xMidYMid slice">
        {photo ? <image href={photo} width="40" height="48" preserveAspectRatio="xMidYMid slice" /> : (
          <>
            <rect width="40" height="48" fill={base} />
            <Pattern kind={(h >>> 8) % 8} tone={tone} light={light} />
            <text x="20" y="33.500" textAnchor="middle" fontSize="27" fontWeight="800" fill="#fff" fontFamily="var(--font)">{letter}</text>
          </>
        )}
      </svg>
    </svg>
  );
}

export function Logo({ size = 28, word = true }: { size?: number; word?: boolean }) {
  return (
    <span className="logo" style={{ display: 'inline-flex', alignItems: 'center', gap: size * 0.36, fontWeight: 800, fontSize: size * 0.72, letterSpacing: '-.03em', color: 'var(--ink)' }}>
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="7" fill="#172243" stroke="var(--logo-line, transparent)" /><path d="M4 7h24v4.200L19 18v8h-6v-8L4 11.200z" fill="#f2b01e" /></svg>
      {word && 'Tomex'}
    </span>
  );
}
