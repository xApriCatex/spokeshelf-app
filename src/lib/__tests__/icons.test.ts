// Every SF Symbol named in a screen has a browser glyph, so the web preview and store shots never show a bare dot.
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

import { SKIPS } from '../model';
import { skipIcon } from '../skip-icon';

const files = (d: string): string[] => readdirSync(d).flatMap(f => {
  const p = join(d, f);
  return statSync(p).isDirectory() ? (f === '__tests__' ? [] : files(p)) : /\.tsx$/.test(f) ? [p] : [];
});

/** Symbol names a line of screen code asks for: name=/icon= values (both sides of a ?:), sf={{...}}, and xxxName = a ? 'x' : 'y'. */
export function symbolsIn(line: string): string[] {
  if (/(Trigger|Screen)\b/.test(line) && !/sf=/.test(line)) return []; // route names, not symbols
  const out: string[] = [];
  const quoted = (t: string) => { for (const q of t.matchAll(/['"]([a-z]+(?:\.[a-z0-9]+)*)['"]/g)) out.push(q[1]); };
  line = line.replace(/skipIcon\('(back|forward)', \w+\)/g, (_, d) => `'go${d}ward'`.replace('forwardward', 'forward')); // skipIcon draws these
  for (const m of line.matchAll(/\b(?:name|icon)=("[^"]*"|\{[^}]*\})/g)) quoted(m[1]);
  for (const m of line.matchAll(/\bsf=\{\{([^}]*)\}/g)) quoted(m[1]);
  if (/\bconst [a-z]+Name\s*=[^=]/.test(line)) quoted(line.slice(line.indexOf('=')));
  return out;
}

test('the scan finds symbols in each way screens name them', () => {
  expect(symbolsIn(`<Icon name="plus" />`)).toEqual(['plus']);
  expect(symbolsIn(`<Icon name={on ? 'checkmark.circle.fill' : 'circle'} />`)).toEqual(['checkmark.circle.fill', 'circle']);
  expect(symbolsIn(`<X.Icon sf={{ default: 'square.stack', selected: 'square.stack.fill' }} />`)).toEqual(['square.stack', 'square.stack.fill']);
  expect(symbolsIn(`const repeatName = q?.repeat === 'one' ? 'repeat.1' : 'repeat';`)).toEqual(['one', 'repeat.1', 'repeat']);
  expect(symbolsIn(`<NativeTabs.Trigger name="index">`)).toEqual([]);
  expect(symbolsIn(`<Stack.Screen name="now" />`)).toEqual([]);
  expect(symbolsIn(`if (e.nativeEvent.actionName === 'increment') up();`)).toEqual([]);
});

test('a skip button shows its own seconds, and a length Apple has no arrow for falls back to the plain arrow', () => {
  for (const n of SKIPS) {
    expect(skipIcon('back', n)).toBe(`gobackward.${n}`);
    expect(skipIcon('forward', n)).toBe(`goforward.${n}`);
  }
  expect(skipIcon('back', 7)).toBe('gobackward');
  expect(skipIcon('forward', 7)).toBe('goforward');
});

test('every symbol a screen uses has a glyph', () => {
  const src = readFileSync(join(__dirname, '..', '..', 'components', 'books.tsx'), 'utf8');
  const map = src.slice(src.indexOf('const GLYPH'), src.indexOf('};', src.indexOf('const GLYPH')));
  const known = new Set([...map.matchAll(/'([a-z0-9.]+)':/g)].map(m => m[1]));
  const used = new Set<string>();
  for (const p of files(join(__dirname, '..', '..'))) for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) for (const n of symbolsIn(line)) used.add(n);
  used.delete('one'); // the repeat mode compared against, not a symbol
  const missing = [...used].filter(n => !known.has(n));
  expect(missing).toEqual([]);
  expect(used.size).toBeGreaterThan(15); // the scanner really finds the screens' symbols
});
