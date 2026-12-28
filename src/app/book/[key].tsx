// One book: cover, Play or Resume, how far through, its chapters and its bookmarks.
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { attempt } from '@/components/attempt';
import { Art, bookMenu, BookmarkRow, bookStatus, Icon } from '@/components/books';
import { Body, Button, H2, HEADING_MAX, Muted } from '@/components/ui';
import { useHeaderAction } from '@/lib/header';
import { jump } from '@/lib/way-back';
import { useScanProgress } from '@/lib/importer';
import { bookmarksFor, bookTime, chapterAt, fmtTime, fractionOf, progressFor } from '@/lib/library';
import * as P from '@/lib/player';
import { useBooks, useData } from '@/lib/store';
import { F, NUM, S, themed, useC } from '@/theme';

export default function BookScreen() {
  const st = useSt();
  const c = useC();
  const { key } = useLocalSearchParams<{ key: string }>();
  const b = useBooks().find(x => x.key === key);
  const { progress, bookmarks } = useData();
  const now = P.useNow();
  const scan = useScanProgress();
  useHeaderAction('book', () => { if (b) bookMenu(b); }, b ? `More for ${b.title}` : null);

  if (!b) {
    return (
      <View style={st.screen}>
        <Stack.Screen options={{ title: '' }} />
        <View style={st.body}>
          {scan.busy || !scan.checked ? <Body>Looking for books…</Body> : <>
            <Body>This book is no longer in your library. Its files may have been moved or deleted in the Files app.</Body>
            <Button label="Go to Library" onPress={() => router.replace('/')} />
          </>}
        </View>
      </View>
    );
  }
  const p = progressFor(b, progress);
  const playingThis = now.key === b.key;
  const here = playingThis ? now.time : p && !p.finished ? bookTime(b, p.part, p.at) : -1;
  const current = here >= 0 ? chapterAt(b, here) : -1;
  const marks = bookmarksFor(b, bookmarks);
  const label = !b.playable ? null : playingThis && now.playing ? 'Pause' : p && !p.finished ? 'Resume' : p?.finished ? 'Listen again' : 'Play';
  const play = () => {
    // Listen again always starts from the very beginning, even when the book is still loaded at its end.
    if (playingThis && !p?.finished) { P.toggle(); return; }
    if (p?.finished && !attempt(() => P.openBook(b.key, { part: b.parts[0].id, at: 0, play: true }), "Couldn't play")) return;
    if (!p?.finished && !attempt(() => P.openBook(b.key, { play: true }), "Couldn't play")) return;
    router.push('/now');
  };

  return (
    <ScrollView style={st.screen} contentContainerStyle={st.body} contentInsetAdjustmentBehavior="automatic">
      <View style={st.top}>
        <Art art={b.art} seed={b.title} size={180} radius={10} />
        <Text style={st.title} accessibilityRole="header" maxFontSizeMultiplier={HEADING_MAX}>{b.title}</Text>
        <Text style={st.author}>{b.author}</Text>
        <Muted>{bookStatus(b)}{p && !p.finished ? ` · ${Math.round(fractionOf(b, p) * 100)}% through` : ''}</Muted>
        {label ? <Button label={label} onPress={play} big /> : <Body style={{ textAlign: 'center' }}>{P.CANT_PLAY}</Body>}
      </View>

      {b.chapters.length > 1 ? (
        <View style={st.section}>
          <H2>{b.chapters.length} chapters</H2>
          {b.chapters.map((ch, i) => (
            <Pressable key={`${i}-${ch.start}`} disabled={!b.playable} accessibilityState={{ disabled: !b.playable, selected: i === current }}
              aria-disabled={!b.playable} aria-selected={i === current}
              onPress={() => { if (attempt(() => jump(b, () => P.openBook(b.key, { part: b.parts[ch.part].id, at: ch.partStart, play: true })), "Couldn't play")) router.push('/now'); }}
              accessibilityRole="button" accessibilityLabel={`${ch.title}, starts at ${fmtTime(ch.start)}${i === current ? ', you are here' : ''}`}
              accessibilityHint="Plays from the start of this chapter"
              style={({ pressed }) => [st.chapter, pressed && { backgroundColor: c.cardHigh }]}>
              {i === current ? <Icon name="play.fill" size={14} color={c.accent} /> : <View style={{ width: 14 }} />}
              <Text style={[st.chTitle, i === current && { color: c.accent }]}>{ch.title}</Text>
              <Text style={st.chTime}>{fmtTime(ch.start)}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {marks.length ? (
        <View style={st.section}>
          <H2>Bookmarks</H2>
          {marks.map(m => <BookmarkRow key={m.id} b={b} m={m} />)}
        </View>
      ) : null}
    </ScrollView>
  );
}

const useSt = themed(c => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg },
  body: { padding: S.m, paddingBottom: 160, gap: S.l, maxWidth: 640, width: '100%', alignSelf: 'center' },
  top: { alignItems: 'center', gap: S.s },
  title: { fontFamily: F.serif, fontSize: 26, lineHeight: 32, fontWeight: '700', color: c.text, textAlign: 'center', marginTop: S.s },
  author: { fontFamily: F.sans, fontSize: 17, lineHeight: 22, color: c.muted, textAlign: 'center' },
  section: { gap: S.xs },
  chapter: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingVertical: 8, paddingHorizontal: S.xs, borderRadius: 8 },
  chTitle: { flex: 1, fontFamily: F.sans, fontSize: 16, lineHeight: 21, color: c.text },
  chTime: { fontFamily: F.sans, fontSize: 14, lineHeight: 19, color: c.faint, ...NUM },
}));
