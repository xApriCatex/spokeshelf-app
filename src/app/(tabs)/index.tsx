// Library: the books you are listening to first, then new ones, then finished. Search, Import and Settings at the top.
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, SectionList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BookRow, IconButton, runImport, useSt as useBookSt } from '@/components/books';
import { Body, Button, Field, HEADING_MAX, Muted } from '@/components/ui';
import { useFileWait } from '@/lib/file-wait';
import { useScanProgress } from '@/lib/importer';
import { type Book, byKey, progressByBook, searchBooks, type Shelf, shelfOf } from '@/lib/library';
import { useNow } from '@/lib/player';
import { usePro } from '@/lib/pro';
import { askOnLibrary, noteTrouble, writeDownAsks } from '@/lib/rate';
import { getData, setSetting, useBooks, useData, useNotices } from '@/lib/store';
import { F, S, themed, useC } from '@/theme';

const SHELF_NAMES: Record<Shelf, string> = { listening: 'Listening', new: 'Not started', finished: 'Finished' };

/** Apple's rating prompt (rate.ts), when the Library is on screen, nothing is playing and all is well. */
function RatingMoment() {
  const { saveFailed, placeFailed, readFailed, indexUnreadable, problem } = useNotices();
  const { cacheWarning } = usePro();
  const { busy, error } = useScanProgress();
  const { failed, playing } = useNow();
  const picking = useFileWait();
  const wrong = saveFailed || placeFailed || readFailed || indexUnreadable || !!problem || !!cacheWarning || !!error || failed;
  const calm = !wrong && !busy && !playing && !picking;
  // Also as it is put right: what was listened to before that is no reason to ask now.
  useEffect(() => { if (!wrong) return; noteTrouble(); return noteTrouble; }, [wrong]);
  useFocusEffect(useCallback(() => {
    if (!calm) return;
    writeDownAsks(getData(), setSetting);
    let here = true;
    const ask = () => void askOnLibrary(getData, used => { try { setSetting('rateAsked', used); return true; } catch { return false; } }, () => here);
    ask();
    const sub = AppState.addEventListener('change', s => { if (s === 'active') ask(); });
    return () => { here = false; sub.remove(); };
  }, [calm]));
  return null;
}

export default function Library() {
  return <><RatingMoment /><Shelves /></>;
}

function Shelves() {
  const st = useSt();
  const bst = useBookSt();
  const c = useC();
  const all = useBooks();
  const { progress } = useData();
  const scanning = useScanProgress();
  const [q, setQ] = useState('');

  const sections = useMemo(() => {
    const found = q.trim() ? searchBooks(all, q) : all;
    const by: Record<Shelf, { b: Book; at: number }[]> = { listening: [], new: [], finished: [] };
    const of = progressByBook(found, progress);
    for (const b of found) {
      const p = of.get(b.key) ?? null;
      by[shelfOf(b, p)].push({ b, at: p?.updatedAt ?? b.addedAt });
    }
    // Listening and finished: the most recent first. Not started: the newest added first, then by title.
    by.listening.sort((x, y) => y.at - x.at);
    by.finished.sort((x, y) => y.at - x.at);
    by.new.sort((x, y) => y.b.addedAt - x.b.addedAt || byKey(x.b.title, y.b.title));
    return (['listening', 'new', 'finished'] as Shelf[]).filter(s => by[s].length).map(s => ({ key: s, title: SHELF_NAMES[s], data: by[s].map(x => x.b) }));
  }, [all, progress, q]);

  const header = (
    <View style={st.head}>
      <View style={st.titleRow}>
        <Text style={st.title} accessibilityRole="header" maxFontSizeMultiplier={HEADING_MAX}>Library</Text>
        <IconButton name="plus" label="Import books from Files" onPress={() => void runImport()} color={c.accent} />
        <IconButton name="gearshape" label="Settings" onPress={() => router.push('/settings')} color={c.accent} />
      </View>
      {all.length > 0 ? (
        <Field value={q} onChangeText={setQ} placeholder="Search titles and authors" accessibilityLabel="Search titles and authors"
          returnKeyType="search" clearButtonMode="while-editing" autoCorrect={false} />
      ) : null}
      {scanning.busy && scanning.total > 0 ? <Muted>Reading new files… {scanning.done} of {scanning.total}</Muted> : null}
      {scanning.error ? <Muted style={{ color: c.danger }}>{scanning.error}</Muted> : null}
    </View>
  );

  const empty = all.length === 0 ? (
    <View style={st.empty}>
      <Body style={st.emptyTitle}>No books yet</Body>
      <Body>Spokeshelf plays audiobooks you already own: MP3, M4B, M4A, AAC, FLAC or WAV files without copy protection.</Body>
      <Button label="Import from Files" onPress={() => void runImport()} hint="Choose audiobook files or a whole book's files from the Files app" />
      <Muted>Or copy a book&apos;s folder into On My iPhone › Spokeshelf, in the Files app or from a computer. Each folder becomes one book.</Muted>
      {scanning.checked ? null : <Muted>Looking for books…</Muted>}
    </View>
  ) : <Muted style={st.none}>No book matches &quot;{q.trim()}&quot;.</Muted>;

  return (
    <SafeAreaView style={bst.screen} edges={['top', 'left', 'right']}>
      <SectionList
        sections={sections}
        keyExtractor={b => b.key}
        renderItem={({ item }) => <BookRow b={item} />}
        renderSectionHeader={({ section }) => <Text style={st.shelf} accessibilityRole="header" maxFontSizeMultiplier={HEADING_MAX}>{section.title}</Text>}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={bst.list}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="automatic"
      />
    </SafeAreaView>
  );
}

const useSt = themed(c => StyleSheet.create({
  head: { paddingHorizontal: S.m, paddingTop: S.s, gap: S.s },
  titleRow: { flexDirection: 'row', alignItems: 'center' },
  title: { flex: 1, fontFamily: F.serif, fontSize: 32, lineHeight: 40, fontWeight: '700', color: c.text },
  shelf: { fontFamily: F.sans, fontSize: 14, lineHeight: 19, fontWeight: '600', letterSpacing: 0.6, textTransform: 'uppercase', color: c.muted,
    paddingHorizontal: S.m, paddingTop: S.l, paddingBottom: S.xs },
  empty: { padding: S.m, gap: S.m },
  emptyTitle: { fontFamily: F.serif, fontSize: 22, lineHeight: 28, fontWeight: '600' },
  none: { padding: S.m },
}));
