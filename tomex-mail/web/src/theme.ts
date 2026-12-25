import { keep, recall } from './session.ts';

export type Theme = 'system' | 'light' | 'dark';
const dark = matchMedia('(prefers-color-scheme: dark)');
let current: { theme: Theme; accent: string } = { theme: 'system', accent: 'tomex' };
try { current = { ...current, ...JSON.parse(recall('look') ?? '{}') }; } catch { /* not ours, or damaged */ }

function paint() {
  const mode = current.theme === 'system' ? (dark.matches ? 'dark' : 'light') : current.theme;
  document.documentElement.dataset.theme = mode;
  document.documentElement.dataset.accent = current.accent;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--paper').trim());
}
export function applyLook(look: { theme?: Theme; accent?: string }) {
  current = { theme: look.theme ?? current.theme, accent: look.accent ?? current.accent };
  keep('look', JSON.stringify(current));
  paint();
}
export const isDark = () => document.documentElement.dataset.theme === 'dark';
dark.addEventListener('change', paint);
paint();
