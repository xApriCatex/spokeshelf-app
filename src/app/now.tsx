// The player: cover, the chapter playing, a bar over that chapter, skip and chapter buttons, and the extras
// (speed, sleep timer, bookmark, chapters).
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { attempt } from '@/components/attempt';
import { menu, type MenuItem } from '@/components/confirm';
import { Art, bookMenu, IconButton } from '@/components/books';
import { Notices } from '@/components/notices';
import { RatingMoment } from '@/components/rating-moment';
import { SeekBar } from '@/components/seek-bar';
import { Button, HEADING_MAX, Muted, useClock } from '@/components/ui';
import { chapterAt, fmtLength, fmtTime, partAt, sleepMinutesLeft } from '@/lib/library';
import * as P from '@/lib/player';
import { skipIcon } from '@/lib/skip-icon';
import { usePro } from '@/lib/pro';
import { goBack, jump, useWayBack } from '@/lib/way-back';
import { addBookmark, ownSpeedOn, setFlash, skipLengths, useBooks, useData } from '@/lib/store';
import { F, S, themed, useC } from '@/theme';

const SPEEDS = [0.5, 0.75, 1, 1.1, 1.25, 1.5, 1.75, 2];
const speedText = (r: number) => `${r}×`;

export default function NowPlaying() {
  return <><RatingMoment /><Player /></>;
}

function Player() {
  const st = useSt();
  const c = useC();
  const now = P.useNow();
  const { settings } = useData();
  const { pro } = usePro();
  const win = useWindowDimensions();
  // The cover is sized from the space the screen really has (split view, the home indicator), not the window.
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  const { width, height } = box ?? win;
  // Very large text: the control rows wrap onto two lines instead of squeezing.
  const wrap = win.fontScale > 1.5 ? { flexWrap: 'wrap' as const, justifyContent: 'center' as const, rowGap: S.s, columnGap: S.m } : null;
  const books = useBooks();
  const b = now.key ? books.find(x => x.key === now.key) : undefined;
  const wayBack = useWayBack(b, now.time);
  const big = win.fontScale > 1.3; // large text: titles wrap in full instead of being cut
  const clock = useClock(15_000); // the sleep timer's minutes left
  const onLayout = (e: { nativeEvent: { layout: { width: number; height: number } } }) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    if (w > 0 && h > 0) setBox(x => (x && x.width === w && x.height === h ? x : { width: w, height: h }));
  };
  // The iPhone sheet covers the root warning, including when there is no book to play.
  const notices = Platform.OS === 'web' ? null : <View style={{ paddingHorizontal: S.m }}><Notices silent /></View>;

  if (!b) {
    return (
      <SafeAreaView style={st.screen} onLayout={onLayout}>
        <View style={st.top}><IconButton name="chevron.down" label="Close" onPress={() => router.back()} /></View>
        {notices}
        <Muted style={{ padding: S.m, textAlign: 'center' }}>Nothing is playing. Tap a book in your library to start.</Muted>
      </SafeAreaView>
    );
  }
  const size = Math.min(width - S.m * 2, height * 0.38, 400);
  const ci = chapterAt(b, now.time);
  const ch = b.chapters[ci];
  const chStart = ch?.start ?? 0;
  const chEnd = ch?.end ?? b.seconds;
  // Worked out from the subscribed settings and Pro state, so the screen can never show a stale speed or skip.
  // One rule for "this book only" with the player: after a refund the book follows the normal speed, and says so.
  const own = ownSpeedOn(b, settings, pro);
  const speed = own ? settings.bookSpeed[b.parts[0].id] : settings.speed;
  const { back, forward: fwd } = skipLengths(settings, pro);
  const sleepLabel = now.sleepAt === 'chapter' ? 'End of chapter'
    : typeof now.sleepAt === 'number' ? `${sleepMinutesLeft(now.sleepAt, clock)} min left` : null;
  const left = Math.max(0, (b.seconds - now.time) / speed);

  const pickSpeed = () => {
    const items: MenuItem[] = SPEEDS.map(r => ({
      label: `${speedText(r)}${r === 1 ? ' (normal)' : ''}${r === speed ? '  ✓' : ''}`,
      run: () => { attempt(() => P.setSpeed(r, { key: b.key, own }), "Couldn't change the speed"); },
    }));
    items.push(pro
      ? { label: own ? 'Use the same speed as other books' : `Keep ${speedText(speed)} for this book only`, run: () => { attempt(() => P.setOwnSpeed(!own), "Couldn't change the speed"); } }
      : { label: 'A speed for each book (Pro)…', run: () => router.push('/pro') });
    menu(own ? `Speed for ${b.title}` : 'Speed for every book', items);
  };
  const pickSleep = () => menu('Sleep timer', [
    ...[5, 10, 15, 30, 45, 60].map(m => ({ label: `In ${m} minutes`, run: () => { attempt(() => P.setSleep(m), "Couldn't set the timer"); } })),
    ...(b.chapters.length > 1 ? [{ label: 'At the end of this chapter', run: () => { attempt(() => P.setSleep('chapter'), "Couldn't set the timer"); } }] : []),
    ...(now.sleepAt !== null ? [{ label: 'Turn off the timer', run: () => { attempt(() => P.setSleep(null)); } }] : []),
  ]);
  const mark = () => {
    // The file playing and the second in it, so a bookmark is right even before every file's length is known.
    const here = P.placeNow() ?? (() => { const x = partAt(b, now.time); return { part: b.parts[x.part].id, at: x.at }; })();
    if (attempt(() => { addBookmark(here.part, here.at); }, "Couldn't add the bookmark")) setFlash(`Bookmark added at ${fmtTime(now.time)}`);
  };
  const pickChapter = () => menu('Chapters', b.chapters.map((x, i) => ({
    label: `${i === ci ? '▶ ' : ''}${x.title}  ·  ${fmtTime(x.start)}`,
    run: () => { attempt(() => jump(b, () => P.goToChapter(i)), "Couldn't move to that chapter"); },
  })));

  return (
    <SafeAreaView style={st.screen} onLayout={onLayout}>
      <View style={st.top}>
        <IconButton name="chevron.down" label="Close" onPress={() => router.back()} />
        {/* Here, not over the page: nothing under a finger moves when it comes or goes. */}
        <View style={st.middle}>
          {wayBack !== null ? (
            <Pressable onPress={() => { attempt(goBack, "Couldn't go back"); }} accessibilityRole="button" accessibilityLabel={`Back to ${fmtTime(wayBack)}, where you were`}
              style={({ pressed }) => [st.back, pressed && { backgroundColor: c.cardHigh }]}>
              <Text style={st.backText}>Back to {fmtTime(wayBack)}</Text>
            </Pressable>
          ) : null}
        </View>
        <IconButton name="ellipsis" label={`More for ${b.title}`} onPress={() => bookMenu(b)} />
      </View>
      {notices}
      <ScrollView contentContainerStyle={st.body} bounces={false}>
        <View style={st.art}><View style={[st.shadow, { width: size, height: size }]}><Art art={b.art} seed={b.title} size={size} radius={12} /></View></View>
        <View style={st.words}>
          <Text style={st.title} numberOfLines={big ? undefined : 2} accessibilityRole="header" maxFontSizeMultiplier={HEADING_MAX}>{b.title}</Text>
          <Text style={st.author} numberOfLines={big ? undefined : 1}>{b.author}</Text>
          {b.chapters.length > 1 && ch ? <Text style={st.chapter} numberOfLines={big ? undefined : 2}>{ch.title} · {ci + 1} of {b.chapters.length}</Text> : null}
          <Text style={st.left}>{fmtLength(left)} left in the book{speed !== 1 ? ` at ${speedText(speed)}` : ''}</Text>
        </View>
        {now.failed ? (
          <View style={st.failed} accessibilityRole="alert">
            <Text style={st.failedText}>This part of the book won&apos;t play. The file may be damaged, or not really audio. Your place is kept.</Text>
            <View style={st.failedButtons}>
              <Button label="Try again" onPress={P.retry} />
              {b.chapters.length > ci + 1 ? <Button label="Next chapter" kind="quiet" onPress={() => jump(b, P.nextChapter)} /> : null}
            </View>
          </View>
        ) : null}
        <View style={[st.extras, wrap]}>
          <Extra label={speed === 1 ? 'Speed' : speedText(speed)} icon="gauge.with.needle" onPress={pickSpeed} on={speed !== 1} />
          <Extra label={sleepLabel ?? 'Sleep'} icon="moon.zzz" onPress={pickSleep} on={sleepLabel !== null} />
          <Extra label="Bookmark" icon="bookmark" onPress={mark} />
          {b.chapters.length > 1 ? <Extra label="Chapters" icon="list.bullet" onPress={pickChapter} /> : null}
        </View>
      </ScrollView>
      {/* The bar and the buttons sit in a fixed dock below the page: inside a scrolling page, the page took a
          sideways drag over part-way (APP-CHECKLIST 43ar). */}
      <View style={st.dock}>
        <SeekBar time={Math.max(0, now.time - chStart)} duration={Math.max(0, chEnd - chStart)} onSeek={s => jump(b, () => P.seek(chStart + s))} />
        <View style={[st.controls, wrap]}>
          <IconButton name="backward.end.fill" label="Previous chapter" size={24} onPress={() => jump(b, P.prevChapter)} />
          <IconButton name={skipIcon('back', back)} label={`Back ${back} seconds`} size={32} onPress={() => P.skipBy(-skipLengths().back)} />
          <IconButton name={now.playing ? 'pause.fill' : 'play.fill'} label={now.playing ? 'Pause' : 'Play'} size={46} onPress={P.toggle} />
          <IconButton name={skipIcon('forward', fwd)} label={`Forward ${fwd} seconds`} size={32} onPress={() => P.skipBy(skipLengths().forward)} />
          <IconButton name="forward.end.fill" label="Next chapter" size={24} onPress={() => jump(b, P.nextChapter)} />
        </View>
      </View>
    </SafeAreaView>
  );
}

function Extra({ label, icon, onPress, on }: { label: string; icon: 'gauge.with.needle' | 'moon.zzz' | 'list.bullet' | 'bookmark'; onPress: () => void; on?: boolean }) {
  const st = useSt();
  const c = useC();
  return (
    <View style={st.extra}>
      <IconButton name={icon} label={label} onPress={onPress} size={22} color={on ? c.accent : c.text} on={on} />
      <Text style={[st.extraText, on && { color: c.accent }]} numberOfLines={1} importantForAccessibility="no" accessibilityElementsHidden>{label}</Text>
    </View>
  );
}

const useSt = themed(c => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg },
  top: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: S.s },
  middle: { flex: 1, alignItems: 'center' },
  back: { minHeight: 44, justifyContent: 'center', paddingHorizontal: S.m, borderRadius: 22, backgroundColor: c.card },
  backText: { fontFamily: F.sans, fontSize: 16, lineHeight: 21, fontWeight: '600', color: c.accent, textAlign: 'center' },
  body: { paddingHorizontal: S.m, paddingBottom: S.l, gap: S.m, maxWidth: 520, width: '100%', alignSelf: 'center' },
  dock: { paddingHorizontal: S.m, paddingTop: S.s, paddingBottom: S.s, gap: S.s, maxWidth: 520, width: '100%', alignSelf: 'center' },
  art: { alignItems: 'center' },
  shadow: { borderRadius: 12, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 18, shadowOffset: { width: 0, height: 8 } },
  words: { gap: 2 },
  title: { fontFamily: F.serif, fontSize: 24, lineHeight: 30, fontWeight: '600', color: c.text },
  author: { fontFamily: F.sans, fontSize: 17, lineHeight: 22, color: c.muted },
  chapter: { fontFamily: F.sans, fontSize: 16, lineHeight: 21, color: c.accent, marginTop: 4 },
  left: { fontFamily: F.sans, fontSize: 14, lineHeight: 19, color: c.faint },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  extras: { flexDirection: 'row', justifyContent: 'space-around' },
  failed: { gap: S.s, padding: S.m, borderRadius: 12, backgroundColor: c.card },
  failedText: { fontFamily: F.sans, fontSize: 15, lineHeight: 21, color: c.text },
  failedButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: S.s },
  extra: { alignItems: 'center', gap: 2, minWidth: 80 },
  extraText: { fontFamily: F.sans, fontSize: 13, lineHeight: 18, color: c.muted },
}));
