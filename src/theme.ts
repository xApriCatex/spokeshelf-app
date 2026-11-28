import { Platform, useColorScheme } from 'react-native';

import { themeInUse } from '@/lib/model';
import { usePro } from '@/lib/pro';
import { useData } from '@/lib/store';

// Library cloth: the free "paper" look is page-edge cream with the bottle green of an old clothbound book (the icon's
// inks); it follows the phone's light or dark setting. Pro adds three always-dark reading-lamp looks: night, moss, ember.
export const LIGHT = {
  bg: '#f3efe6',
  card: '#fbf8f1',
  cardHigh: '#e8e2d5',
  line: '#d9d1c1',
  text: '#1d1b19',
  muted: '#5b5650', // 6.4:1 on bg
  faint: '#69635a', // 5.2:1 on bg, 5.6:1 on card, 4.6:1 on a pressed row: small text stays readable
  accent: '#1f5a36', // bottle green, 7.1:1 on bg
  accentText: '#fbf6ee',
  link: '#1f5a36',
  danger: '#a3402f',
  scheme: 'light' as 'light' | 'dark',
};

export type Palette = typeof LIGHT;

export const DARK: Palette = {
  bg: '#131512', card: '#1c1f1b', cardHigh: '#272b26', line: '#333830', text: '#ebece6', muted: '#a6aaa0', faint: '#8f938a',
  accent: '#7cc496', accentText: '#0c1a11', link: '#97d4ad', danger: '#e39d8f', scheme: 'dark', // accent 8.9:1, link 10.8:1
};

/** Pro looks. Each accent passes 4.5:1 on its own background and its text passes on the accent. */
export const THEMES: Record<'night' | 'moss' | 'ember', Palette> = {
  night: { bg: '#0f1218', card: '#171b23', cardHigh: '#222733', line: '#2c3240', text: '#e8ebf1', muted: '#a0a7b4', faint: '#878e9b',
    accent: '#e2b25c', accentText: '#1a1408', link: '#e8c27d', danger: '#ee9f92', scheme: 'dark' },
  moss: { bg: '#121611', card: '#1a2019', cardHigh: '#252c23', line: '#30392d', text: '#e7ece2', muted: '#a3ad9c', faint: '#8b9582',
    accent: '#a9c98a', accentText: '#141a0f', link: '#bdd8a2', danger: '#eba293', scheme: 'dark' },
  ember: { bg: '#1a120e', card: '#231914', cardHigh: '#2f221b', line: '#3c2c23', text: '#f1e7df', muted: '#b9a597', faint: '#a08b7a',
    accent: '#f08a4b', accentText: '#1d0e05', link: '#f5a271', danger: '#f1a091', scheme: 'dark' },
};

export const THEME_NAMES: [keyof typeof THEMES | 'paper', string][] = [['paper', 'Paper'], ['night', 'Night'], ['moss', 'Moss'], ['ember', 'Ember']];

/** The browser preview can be forced to one look for screenshots (tools set spokeshelf.scheme). */
function forced(): 'light' | 'dark' | null {
  if (Platform.OS !== 'web') return null;
  try { const v = localStorage.getItem('spokeshelf.scheme'); return v === 'light' || v === 'dark' ? v : null; } catch { return null; }
}

export function useC(): Palette {
  const s = useColorScheme();
  const { pro } = usePro();
  // A Pro look is shown only while Pro is owned; otherwise paper (a refund takes a paid look away too).
  const theme = themeInUse(useData().settings, pro);
  if (theme !== 'paper') return THEMES[theme];
  return (forced() ?? s) === 'dark' ? DARK : LIGHT;
}

/** Styles that follow the palette: const useSt = themed(c => StyleSheet.create({...})); then const st = useSt(); */
export function themed<T>(make: (c: Palette) => T): () => T {
  const cache = new Map<Palette, T>();
  return () => {
    const c = useC();
    if (!cache.has(c)) cache.set(c, make(c));
    return cache.get(c)!;
  };
}

export const F = {
  serif: Platform.select({ ios: 'ui-serif', web: 'Georgia, "Times New Roman", serif', default: 'serif' }),
  sans: Platform.select({ ios: 'system-ui', web: '-apple-system, "Segoe UI", Roboto, Arial, sans-serif', default: 'normal' }),
};

/** Fixed-width digits so times line up. */
export const NUM = { fontVariant: ['tabular-nums' as const] };

export const S = { xs: 4, s: 8, m: 16, l: 24, xl: 32 };
