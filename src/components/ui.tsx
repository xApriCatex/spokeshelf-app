// Shared building blocks. Text grows with the phone's text size (Dynamic Type); buttons grow with it.
import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, type TextInputProps, type TextProps, useWindowDimensions, View,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { F, S, themed, useC } from '@/theme';

/** True at the phone's accessibility text sizes (1 is the default; the largest is past 3). Side-by-side layouts stack when true. */
export function useBigText() {
  const { fontScale } = useWindowDimensions();
  // The browser preview has no text-size setting; the big-text check sets this key to see these layouts.
  if (Platform.OS === 'web') { try { if (localStorage.getItem('spokeshelf.bigtext') === '1') return true; } catch {} }
  return fontScale >= 1.35;
}

/** Headings stop growing at this multiple so a word still fits on a line; body text and buttons grow fully. */
/** The time now, redrawn every `ms` (screens must not read the clock while drawing, or a redraw changes what they show). */
export function useClock(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export const HEADING_MAX = 1.6;

export function Screen({ children, edges = ['top', 'left', 'right'], footer }: {
  children: ReactNode; edges?: ('top' | 'left' | 'right' | 'bottom')[]; footer?: ReactNode;
}) {
  const st = useSt();
  return (
    <SafeAreaView style={st.screen} edges={edges}>
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[st.scroll, footer ? { paddingBottom: 24 } : null]} keyboardShouldPersistTaps="handled">{children}</ScrollView>
      {footer}
    </SafeAreaView>
  );
}

export function Title({ children }: { children: ReactNode }) {
  const st = useSt();
  return <Text style={st.title} accessibilityRole="header" maxFontSizeMultiplier={HEADING_MAX}>{children}</Text>;
}

export function H2({ children }: { children: ReactNode }) {
  const st = useSt();
  return <Text style={st.h2} accessibilityRole="header" maxFontSizeMultiplier={HEADING_MAX}>{children}</Text>;
}

export function Body({ style, ...p }: TextProps) {
  const st = useSt();
  return <Text {...p} style={[st.body, style]} />;
}

export function Muted({ style, ...p }: TextProps) {
  const st = useSt();
  return <Text {...p} style={[st.muted, style]} />;
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const st = useSt();
  return <View style={[st.card, style]}>{children}</View>;
}

type BtnProps = { label: string; onPress: () => void; kind?: 'primary' | 'quiet' | 'danger'; big?: boolean; hint?: string; disabled?: boolean };

export function Button({ label, onPress, kind = 'primary', big, hint, disabled }: BtnProps) {
  const st = useSt();
  const c = useC();
  const last = useRef(0);
  return (
    <Pressable
      onPress={() => {
        // One action per tap burst: a double tap on Save must not make two records.
        const now = Date.now();
        // A double tap is under ~350 ms. A clock set back (negative gap) never blocks the next tap.
        if (disabled || (now >= last.current && now - last.current < 450)) return;
        last.current = now;
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!disabled }} aria-disabled={!!disabled}
      disabled={!!disabled} // the web build ignores accessibilityState: aria-disabled is what it reads
      style={({ pressed }) => [st.btn, big && st.btnBig, kind === 'primary' ? st.btnPrimary : st.btnQuiet, (pressed || disabled) && { opacity: disabled ? 0.45 : 0.75 }]}>
      <Text style={[st.btnText, big && st.btnTextBig, kind !== 'primary' && { color: kind === 'danger' ? c.danger : c.text }]}>{label}</Text>
    </Pressable>
  );
}

/** A choice that can be on or off. */
export function Chip({ label, on, onPress, hint }: { label: string; on: boolean; onPress: () => void; hint?: string }) {
  const st = useSt();
  return (
    <Pressable
      onPress={() => { onPress(); }}
      accessibilityRole="radio"
      accessibilityState={{ selected: on }} aria-checked={on}
      accessibilityLabel={label}
      accessibilityHint={hint}
      style={({ pressed }) => [st.chip, on && st.chipOn, pressed && { opacity: 0.75 }]}>
      <Text style={[st.chipText, on && st.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

export function Chips({ children }: { children: ReactNode }) {
  const st = useSt();
  return <View style={st.chips}>{children}</View>;
}

/** Two or three choices side by side . Stacks at large text sizes. */
export function Segmented<T extends string>({ options, value, onChange }: { options: [T, string][]; value: T; onChange: (v: T) => void }) {
  const st = useSt();
  const big = useBigText();
  return (
    <View style={[st.seg, big && { flexDirection: 'column' }]} accessibilityRole="radiogroup">
      {options.map(([v, label]) => (
        <Pressable key={v} onPress={() => onChange(v)} accessibilityRole="radio" accessibilityState={{ selected: v === value }} aria-checked={v === value}
          accessibilityLabel={label} style={[st.segItem, v === value && st.segOn]}>
          <Text style={[st.segText, v === value && st.segTextOn]}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** A tappable settings-style row with an optional value on the right. */
export function Row({ label, value, onPress, danger, hint }: { label: string; value?: string; onPress: () => void; danger?: boolean; hint?: string }) {
  const st = useSt();
  const c = useC();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={value ? `${label}, ${value}` : label} accessibilityHint={hint}
      style={({ pressed }) => [st.row, pressed && { backgroundColor: c.cardHigh }]}>
      <Text style={[st.rowText, danger && { color: c.danger }]}>{label}</Text>
      <Text style={st.rowValue}>{value ?? '›'}</Text>
    </Pressable>
  );
}

export function SwitchRow({ label, hint, value, onChange, testID }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void; testID?: string }) {
  const st = useSt();
  const c = useC();
  return (
    <View style={st.row}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={st.rowText}>{label}</Text>
        {hint ? <Muted>{hint}</Muted> : null}
      </View>
      <Switch value={value} onValueChange={v => onChange(v)} trackColor={{ true: c.accent, false: c.line }} accessibilityLabel={label} testID={testID} />
    </View>
  );
}

export function Field(p: TextInputProps) {
  const st = useSt();
  const c = useC();
  return <TextInput placeholderTextColor={c.faint} keyboardAppearance={c.scheme} {...p} style={[st.field, p.multiline && { minHeight: 88, textAlignVertical: 'top' }, p.style]} />;
}

export function Group({ children }: { children: ReactNode }) {
  const st = useSt();
  return <View style={st.group}>{children}</View>;
}

export const useSt = themed(c => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg },
  scroll: { padding: S.m, paddingBottom: 140, gap: S.m, maxWidth: 640, width: '100%', alignSelf: 'center' },
  title: { fontFamily: F.serif, fontSize: 32, lineHeight: 40, fontWeight: '600', color: c.text, marginTop: S.s },
  h2: { fontFamily: F.serif, fontSize: 21, lineHeight: 27, fontWeight: '600', color: c.text, marginTop: S.s },
  body: { fontFamily: F.sans, fontSize: 17, lineHeight: 24, color: c.text },
  muted: { fontFamily: F.sans, fontSize: 15, lineHeight: 21, color: c.muted },
  card: { backgroundColor: c.card, borderRadius: 16, padding: S.m, gap: S.s, borderWidth: 1, borderColor: c.line },
  btn: { minHeight: 50, borderRadius: 14, paddingHorizontal: S.m, paddingVertical: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  btnBig: { minHeight: 60, borderRadius: 16 },
  btnPrimary: { backgroundColor: c.accent, borderColor: c.accent },
  btnQuiet: { backgroundColor: 'transparent', borderColor: c.line },
  btnText: { fontFamily: F.sans, fontSize: 17, lineHeight: 22, fontWeight: '600', color: c.accentText, textAlign: 'center', fontVariant: ['tabular-nums'] },
  btnTextBig: { fontSize: 19, lineHeight: 24 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 40, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12, borderWidth: 1, borderColor: c.line, backgroundColor: c.card, justifyContent: 'center' },
  chipOn: { backgroundColor: c.accent, borderColor: c.accent },
  chipText: { fontFamily: F.sans, fontSize: 15, lineHeight: 20, fontWeight: '600', color: c.text },
  chipTextOn: { color: c.accentText },
  seg: { flexDirection: 'row', backgroundColor: c.cardHigh, borderRadius: 12, padding: 3, gap: 3 },
  segItem: { flex: 1, minHeight: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, paddingVertical: 6 },
  segOn: { backgroundColor: c.card, borderWidth: 1, borderColor: c.line },
  segText: { fontFamily: F.sans, fontSize: 16, lineHeight: 21, fontWeight: '600', color: c.muted, textAlign: 'center' },
  segTextOn: { color: c.text },
  group: { backgroundColor: c.card, borderRadius: 16, borderWidth: 1, borderColor: c.line, overflow: 'hidden' },
  row: { minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: S.m,
    paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line },
  rowText: { fontFamily: F.sans, fontSize: 17, lineHeight: 23, color: c.text, flexShrink: 1 },
  rowValue: { fontFamily: F.sans, fontSize: 16, lineHeight: 21, color: c.muted, flexShrink: 1, textAlign: 'right' },
  field: { fontFamily: F.sans, fontSize: 17, lineHeight: 22, color: c.text, backgroundColor: c.card, borderWidth: 1, borderColor: c.line, borderRadius: 12,
    paddingHorizontal: 14, paddingVertical: 12 },
}));
