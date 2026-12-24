export type Theme = 'system' | 'light' | 'dark';
const dark = matchMedia('(prefers-color-scheme: dark)');
let current: { theme: Theme; accent: string } = { theme: 'system', accent: 'tomex' };
try { current = { ...current, ...JSON.parse(localStorage.getItem('tomex-look') ?? '{}') }; } catch { /* storage can be blocked */ }

function paint() {
  const mode = current.theme === 'system' ? (dark.matches ? 'dark' : 'light') : current.theme;
  document.documentElement.dataset.theme = mode;
  document.documentElement.dataset.accent = current.accent;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', mode === 'dark' ? '#0e1628' : '#e4ecf4');
}
export function applyLook(look: { theme?: Theme; accent?: string }) {
  current = { theme: look.theme ?? current.theme, accent: look.accent ?? current.accent };
  try { localStorage.setItem('tomex-look', JSON.stringify(current)); } catch { /* as above */ }
  paint();
}
export const isDark = () => document.documentElement.dataset.theme === 'dark';
dark.addEventListener('change', paint);
paint();
