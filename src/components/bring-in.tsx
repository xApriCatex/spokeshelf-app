// The Library before there is a book of your own on it: bring one in, hear the story that comes with the app, or find a
// free audiobook. It stays, without the story, while the story is the only book on the shelf.
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { failed } from '@/components/attempt';
import { playStory, runImport } from '@/components/books';
import { Body, Button, HEADING_MAX, Muted } from '@/components/ui';
import { STORY } from '@/lib/story';
import { F, S, themed } from '@/theme';

/** Says, at any later moment, whether this screen is still the one in front: a slow import never moves someone who has gone on. */
export function useInFront(): () => boolean {
  const front = useRef(false);
  useFocusEffect(useCallback(() => { front.current = true; return () => { front.current = false; }; }, []));
  return useCallback(() => front.current, []);
}

const FREE_BOOKS = 'https://librivox.org';
const findFree = () => { Linking.openURL(FREE_BOOKS).catch(() => failed("Couldn't open Safari", 'Free audiobooks are at librivox.org.')); };

export function BringIn({ first, inFront }: { first: boolean; inFront: () => boolean }) {
  const st = useSt();
  const [busy, setBusy] = useState(false);
  const hear = () => { setBusy(true); void playStory(inFront).finally(() => setBusy(false)); };
  return (
    <View style={st.box}>
      <Text style={st.title} accessibilityRole="header" maxFontSizeMultiplier={HEADING_MAX}>{first ? 'No books yet' : 'Now a book of your own'}</Text>
      <Body>Import an audiobook you have as files: MP3, M4B, M4A, AAC, FLAC or WAV.</Body>
      <Button label="Import from Files" onPress={() => void runImport(inFront)} hint="Choose audiobook files or a whole book's files from the Files app" />
      {first ? <>
        <Button kind="quiet" label={busy ? 'Opening the story…' : 'Hear a short story'} onPress={hear} disabled={busy} hint="Puts it on your shelf and starts playing" />
        <Muted>{STORY.title} by {STORY.author}, {STORY.minutes} minutes. It comes with the app, so you can try it now.</Muted>
      </> : null}
      <View style={st.free}>
        <Muted>No audiobook files? LibriVox has thousands of free audiobooks. Choose one, download its M4B file, then come back and import it.</Muted>
        <Pressable onPress={findFree} accessibilityRole="link" accessibilityLabel="Open librivox.org" accessibilityHint="Opens in Safari" hitSlop={8}
          style={({ pressed }) => [st.link, pressed && { opacity: 0.75 }]}>
          <Text style={st.linkText}>Open librivox.org</Text>
        </Pressable>
      </View>
      <Muted>Books bought from Audible or Apple Books are copy-protected and only play in those apps.</Muted>
      <Muted>You can also copy a book&apos;s folder into On My iPhone › Spokeshelf, in the Files app or from a computer. Each folder becomes one book.</Muted>
    </View>
  );
}

const useSt = themed(c => StyleSheet.create({
  box: { padding: S.m, gap: S.m },
  title: { fontFamily: F.serif, fontSize: 22, lineHeight: 28, fontWeight: '600', color: c.text },
  free: { gap: S.xs },
  link: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  linkText: { fontFamily: F.sans, fontSize: 17, lineHeight: 22, fontWeight: '600', color: c.accent, textDecorationLine: 'underline' },
}));
