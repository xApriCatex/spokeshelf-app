// Standing checks over the whole source: words that promise more than the code can (rule 6) and screen-reader
// states that the web build would not hear (rule 40v).
import { readdirSync, readFileSync, statSync } from 'fs';
import { basename, join } from 'path';

import { closeOf, openingTags, ownProps } from './scan-jsx';

describe('rule 6: no promise the phone can break', () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap(f => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? (f === '__tests__' ? [] : files(p)) : /\.tsx?$/.test(f) ? [p] : [];
  });
  // 42u: the words are matched with any run of spaces or line breaks between them, so JSX text wrapped onto the next
  // line ("stay on this" / "phone") is still seen.
  const promisesTooMuch = (s: string) => /stays?\s+on\s+this\s+phone|only\s+on\s+this\s+phone|never\s+leaves/i.test(s);
  test('41z: the check catches the promise and passes honest wording', () => {
    expect(promisesTooMuch('Your records stay on this phone.')).toBe(true);
    expect(promisesTooMuch('Nothing ever leaves... it never leaves your iPhone')).toBe(true);
    expect(promisesTooMuch('Your records are kept on this iPhone and in its iCloud Backup.')).toBe(false);
  });
  test('42u: the promise is caught when the text wraps onto the next line', () => {
    expect(promisesTooMuch('<Body>\n  Your records stay on this\n  phone.\n</Body>')).toBe(true);
    expect(promisesTooMuch('<Body>\n  Your records are kept on this\n  phone and in its iCloud Backup.\n</Body>')).toBe(false);
  });
  test('screens never say records stay only on the phone (iCloud Backup copies them)', () => {
    const src = join(__dirname, '..', '..');
    const bad = files(src).filter(p => promisesTooMuch(readFileSync(p, 'utf8')));
    expect(bad).toEqual([]);
  });
});

describe('rule 40v: every state a screen reader hears is also on the web', () => {
  // The web build ignores accessibilityState, so each state needs its aria-* twin on the same element.
  // A radio's "selected" is spoken from aria-checked there (aria-selected is not valid on a radio).
  const twin: Record<string, RegExp> = {
    selected: /aria-(checked|selected)=/, disabled: /aria-disabled=/, checked: /aria-checked=/,
    expanded: /aria-expanded=/, busy: /aria-busy=/,
  };
  /** The code inside a prop's {…} on one opening tag, read at the tag's own level (not inside another prop). */
  const propValue = (tag: string, name: string): string | null => {
    for (let i = 0; i < tag.length; i++) {
      if (tag[i] !== '{') continue;
      const end = closeOf(tag, i);
      if (new RegExp(`\\b${name}\\s*=\\s*$`).test(tag.slice(0, i))) return tag.slice(i + 1, end - 1).trim();
      i = end - 1;
    }
    return null;
  };
  /** The top-level keys of an object literal ("{ selected: a, disabled }"), commas inside values ignored. */
  const keysOf = (obj: string): string[] => {
    const body = obj.slice(1, -1);
    const out: string[] = [];
    let part = '';
    for (let i = 0; i <= body.length; i++) {
      if (i < body.length && '({['.includes(body[i])) { const e = closeOf(body, i); part += body.slice(i, e); i = e - 1; continue; }
      if (i === body.length || body[i] === ',') { const k = part.split(':')[0].trim(); if (k) out.push(k); part = ''; continue; }
      part += body[i];
    }
    return out;
  };
  /** The states in one source file said to VoiceOver but not to the web. Shorthand ({ selected }) counts, and a key
   *  with no known twin is reported rather than passed (41z: both were silently skipped before). 42u: each element is
   *  read whole from its own opening tag, across lines, and only its own props count: a twin on a neighbour within a
   *  few hundred characters no longer passes it, and a state passed in from elsewhere is reported, not skipped. */
  const untwinned = (src: string): string[] => {
    const out: string[] = [];
    for (const t of openingTags(src, '[A-Z][\\w.]*')) {
      const own = ownProps(t.text);
      if (!/\baccessibilityState\s*=/.test(own)) continue;
      const value = propValue(t.text, 'accessibilityState') ?? '';
      if (!/^\{[\s\S]*\}$/.test(value)) { out.push(`accessibilityState={${value}}`); continue; }
      for (const key of keysOf(value)) if (!twin[key] || !twin[key].test(own)) out.push(key);
    }
    return out;
  };
  it('42u: each element is judged on its own props, even split across lines', () => {
    expect(untwinned('<A accessibilityState={{ selected: on }} />\n<B aria-checked={on} />')).toEqual(['selected']);
    expect(untwinned('<Pressable\n  accessibilityState={{ selected: on }}\n  onPress={() => f(a, b)}\n  aria-checked={on}\n>')).toEqual([]);
    expect(untwinned('<Row right={<Switch accessibilityState={{ checked: v }} />} aria-checked={v}>')).toEqual(['checked']);
    expect(untwinned('<Pressable accessibilityState={state} aria-checked={on}>')).toEqual(['accessibilityState={state}']);
    expect(untwinned('<Pressable accessibilityState={{ selected: pick(a, b), disabled: !ok }} aria-checked={on} aria-disabled={!ok}>')).toEqual([]);
  });
  it('41z: the check catches a state with no aria twin (shorthand too) and passes one with it', () => {
    expect(untwinned('<Pressable accessibilityState={{ selected: on }} onPress={f}>')).toEqual(['selected']);
    expect(untwinned('<Pressable accessibilityState={{ selected }} onPress={f}>')).toEqual(['selected']);
    expect(untwinned('<Pressable accessibilityState={{ disabled: d, checked: c }} aria-disabled={d}>')).toEqual(['checked']);
    expect(untwinned('<Pressable accessibilityState={{ selected: on }} aria-checked={on}>')).toEqual([]);
    expect(untwinned('<Pressable accessibilityState={{ disabled: !!disabled }} aria-disabled={!!disabled}>')).toEqual([]);
  });
  it('accessibilityState always comes with aria-*', () => {
    const files = (d: string): string[] => readdirSync(d).flatMap(f => {
      const p = join(d, f);
      return statSync(p).isDirectory() ? (f === '__tests__' ? [] : files(p)) : /\.tsx$/.test(f) ? [p] : [];
    });
    const missing: string[] = [];
    for (const p of files(join(__dirname, '..', '..'))) for (const key of untwinned(readFileSync(p, 'utf8'))) missing.push(`${basename(p)}: ${key}`);
    expect(missing).toEqual([]);
  });
});
