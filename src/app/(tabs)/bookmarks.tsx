// Every bookmark, grouped by book, the book listened to most recently first. Tap to play from it.
import { useMemo } from 'react';
import { SectionList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BookmarkRow, useSt as useBookSt } from '@/components/books';
import { Body, HEADING_MAX, Muted } from '@/components/ui';
import { bookmarksByBook, progressByBook } from '@/lib/library';
import { useBooks, useData } from '@/lib/store';
import { F, S, themed } from '@/theme';

export default function Bookmarks() {
  const st = useSt();
  const bst = useBookSt();
  const all = useBooks();
  const { bookmarks, progress } = useData();
  const sections = useMemo(() => {
    const marks = bookmarksByBook(all, bookmarks);
    const places = progressByBook(all, progress);
    return all
    .map(b => ({ b, data: marks.get(b.key) ?? [], at: places.get(b.key)?.updatedAt ?? 0 }))
    .filter(s => s.data.length)
    .sort((x, y) => y.at - x.at)
    .map(s => ({ key: s.b.key, title: s.b.title, b: s.b, data: s.data }));
  }, [all, bookmarks, progress]);

  return (
    <SafeAreaView style={bst.screen} edges={['top', 'left', 'right']}>
      <SectionList
        sections={sections}
        keyExtractor={m => m.id}
        renderItem={({ item, section }) => <BookmarkRow b={section.b} m={item} />}
        renderSectionHeader={({ section }) => <Text style={st.book} accessibilityRole="header" maxFontSizeMultiplier={HEADING_MAX} numberOfLines={2}>{section.title}</Text>}
        ListHeaderComponent={<View style={st.head}><Text style={st.title} accessibilityRole="header" maxFontSizeMultiplier={HEADING_MAX}>Bookmarks</Text></View>}
        ListEmptyComponent={
          <View style={st.empty}>
            <Body>No bookmarks yet.</Body>
            <Muted>While a book plays, tap Bookmark in the player to keep the place. You can add a note to any bookmark.</Muted>
          </View>
        }
        stickySectionHeadersEnabled={false}
        contentContainerStyle={bst.list}
        contentInsetAdjustmentBehavior="automatic"
      />
    </SafeAreaView>
  );
}

const useSt = themed(c => StyleSheet.create({
  head: { paddingHorizontal: S.m, paddingTop: S.s },
  title: { fontFamily: F.serif, fontSize: 32, lineHeight: 40, fontWeight: '700', color: c.text },
  book: { fontFamily: F.serif, fontSize: 18, lineHeight: 24, fontWeight: '600', color: c.text, paddingHorizontal: S.m, paddingTop: S.l, paddingBottom: S.xs },
  empty: { padding: S.m, gap: S.s },
}));
