// APP-CHECKLIST 43da (extends 26a): every text colour, faint captions included, reaches 4.5:1 on every background it
// sits on (page, card, pressed row) in every look, and the accent's own text passes on the accent.
import { DARK, LIGHT, THEMES, type Palette } from '../../theme';

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

const looks: [string, Palette][] = [['paper light', LIGHT], ['paper dark', DARK], ...Object.entries(THEMES)];
const TEXT = ['text', 'muted', 'faint', 'accent', 'link', 'danger'] as const;
const BACK = ['bg', 'card', 'cardHigh'] as const;

test.each(looks)('43da: every text colour passes 4.5:1 on every background in %s', (_, c) => {
  const low: string[] = [];
  for (const t of TEXT) for (const b of BACK) {
    const r = ratio(c[t], c[b]);
    if (r < 4.5) low.push(`${t} on ${b}: ${r.toFixed(2)}`);
  }
  if (ratio(c.accentText, c.accent) < 4.5) low.push(`accentText on accent: ${ratio(c.accentText, c.accent).toFixed(2)}`);
  expect(low).toEqual([]);
});
