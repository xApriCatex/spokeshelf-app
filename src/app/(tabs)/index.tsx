// Library: the books you are listening to first, then new ones, then finished. Search, Import and Settings at the top.
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { SectionList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BookRow, IconButton, runImport, useSt as useBookSt } from '@/components/books';
import { BringIn, useInFront } from '@/components/bring-in';
import { RatingMoment } from '@/components/rating-moment';
import { Field, HEADING_MAX, Muted } from '@/components/ui';
import { useScanProgress } from '@/lib/importer';
import { type Book, byKey, progressByBook, searchBooks, type Shelf, shelfOf } from '@/lib/library';
import { useBooks, useData } from '@/lib/store';
import { onlyStory } from '@/lib/story';
import { F, S, themed, useC } from '@/theme';

const SHELF_NAMES: Record<Shelf, string> = { listening: 'Listening', new: 'Not started', finished: 'Finished' };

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
  const inFront = useInFront();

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
        <IconButton name="plus" label="Import books from Files" onPress={() => void runImport(inFront)} color={c.accent} />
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

  // A View, not a fragment: the list gives what it shows when empty an onLayout of its own.
  const empty = all.length === 0 ? <View>
    {scanning.checked ? null : <Muted style={st.none}>Looking for books…</Muted>}
    <BringIn first inFront={inFront} />
  </View> : <Muted style={st.none}>No book matches &quot;{q.trim()}&quot;.</Muted>;

  return (
    <SafeAreaView style={bst.screen} edges={['top', 'left', 'right']}>
      <SectionList
        sections={sections}
        keyExtractor={b => b.key}
        renderItem={({ item }) => <BookRow b={item} />}
        renderSectionHeader={({ section }) => <Text style={st.shelf} accessibilityRole="header" maxFontSizeMultiplier={HEADING_MAX}>{section.title}</Text>}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        ListFooterComponent={onlyStory(all) && !q.trim() ? <BringIn first={false} inFront={inFront} /> : undefined}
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
  none: { padding: S.m },
}));
