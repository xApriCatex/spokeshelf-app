// Shown by Expo Router in place of a screen that threw while drawing (APP-CHECKLIST 43dc). Plain fixed colours (the
// paper look's), no theme, store or Pro import: any of those may be what failed. It says only what is known: this screen
// couldn't be shown. Nothing about the library or the book files, which this screen cannot see.
import type { ErrorBoundaryProps } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';

const BG = '#f3efe6';
const TEXT = '#1d1b19';
const MUTED = '#5b5650';
const ACCENT = '#1f5a36';
const ON_ACCENT = '#fbf6ee';

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => { console.warn('screen failed', error); }, [error]);
  return (
    <ScrollView style={st.page} contentContainerStyle={st.body}>
      <Text style={st.title} accessibilityRole="header">Spokeshelf couldn&apos;t show this screen</Text>
      <Text style={st.text}>Try again. If it happens again, close Spokeshelf fully and open it again.</Text>
      <Pressable onPress={() => void retry()} accessibilityRole="button" accessibilityLabel="Try again" style={({ pressed }) => [st.button, pressed && st.pressed]}>
        <Text style={st.buttonText}>Try again</Text>
      </Pressable>
    </ScrollView>
  );
}

const st = StyleSheet.create({
  page: { flex: 1, backgroundColor: BG },
  body: { flexGrow: 1, justifyContent: 'center', padding: 24, paddingTop: 80, gap: 16, maxWidth: 640, width: '100%', alignSelf: 'center' },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '600', color: TEXT },
  text: { fontSize: 17, lineHeight: 23, color: MUTED },
  button: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', paddingHorizontal: 20, borderRadius: 12, backgroundColor: ACCENT },
  pressed: { opacity: 0.8 },
  buttonText: { fontSize: 17, fontWeight: '600', color: ON_ACCENT },
});
