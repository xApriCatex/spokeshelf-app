// The pieces every screen shares: icons, cover art, a book row, the book menu, Import, and the mini player.
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { memo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { attempt, failed } from '@/components/attempt';
import { ask, confirm, menu, type MenuItem, notify } from '@/components/confirm';
import { blankCover } from '@/lib/blank-cover';
import { addStory, coverUri, deleteBookFiles, importFromFiles } from '@/lib/importer';
import { type Book, type Bookmark, bookFolderLabel, bookTime, chapterAt, fmtLength, fmtTime, fractionOf, progressFor } from '@/lib/library';
import * as P from '@/lib/player';
import { skipIcon } from '@/lib/skip-icon';
import { usePro } from '@/lib/pro';
import { noteTrouble } from '@/lib/rate';
import { deleteBookmark, getBook, getData, setBookmarkNote, setFlash, skipLengths, useBooks, useData } from '@/lib/store';
import { F, NUM, S, themed, useC } from '@/theme';
import { errorWords } from '@/lib/error-words';
import { jump } from '@/lib/way-back';

// ---- icons: SF Symbols on the iPhone, plain glyphs in the browser preview ----
const GLYPH: Record<string, string> = {
  'play.fill': '▶', 'pause.fill': '❚❚', 'gobackward': '↺', 'goforward': '↻', 'backward.end.fill': '⏮', 'forward.end.fill': '⏭',
  'ellipsis': '…', 'book.closed': '▯', 'book.closed.fill': '▮', 'list.bullet': '≡', 'moon.zzz': '☾', 'chevron.down': '▾',
  'chevron.right': '›', 'ellipsis.circle': '⋯', 'gauge.with.needle': '◔', 'gearshape': '⚙', 'plus': '+', 'bookmark': '⚐',
  'bookmark.fill': '⚑', 'checkmark.circle.fill': '✓', 'circle': '○', 'magnifyingglass': '⌕', 'square.and.arrow.down': '⤓', 'books.vertical': '▥', 'books.vertical.fill': '▥',
};
/** Drawn for a symbol with no glyph; the store-shot script fails on it, so a missing glyph never reaches a screenshot. */
export const NO_GLYPH = '◦';
/** Every symbol a screen draws has a browser glyph (test: icons.test.ts). */
export const GLYPH_NAMES = Object.keys(GLYPH);
export function Icon({ name, size = 22, color }: { name: SFSymbol; size?: number; color?: string }) {
  const c = useC();
  const tint = color ?? c.text;
  const glyph = <Text style={{ fontSize: size * 0.8, lineHeight: size, color: tint, textAlign: 'center', minWidth: size }}>{GLYPH[name.replace(/^(go(?:back|for)ward)\.\d+$/, '$1')] ?? NO_GLYPH}</Text>;
  if (Platform.OS !== 'ios') return glyph;
  return <SymbolView name={name} size={size} tintColor={tint} fallback={glyph} />;
}

/** `on`: a switch-like button; its state is told to VoiceOver and the web, not only shown by colour. */
export function IconButton({ name, label, onPress, size = 24, color, on }: { name: SFSymbol; label: string; onPress: () => void; size?: number; color?: string; on?: boolean }) {
  const st = useSt();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: on }} aria-selected={on}
      hitSlop={8} style={({ pressed }) => [st.iconBtn, pressed && { opacity: 0.6 }]}>
      <Icon name={name} size={size} color={color} />
    </Pressable>
  );
}

// ---- cover art ----
export function Art({ art, seed, size, radius = 6 }: { art: string | null; seed: string; size: number; radius?: number }) {
  const uri = coverUri(art);
  // A cover whose file is missing or damaged: the drawn one instead. Left alone, iOS keeps showing the last good cover.
  const [bad, setBad] = useState<string | null>(null);
  const shown = uri && uri !== bad ? uri : null;
  return <Image source={shown ? { uri: shown } : blankCover(seed)} recyclingKey={shown ?? seed} onError={() => { if (shown) setBad(shown); }}
    style={{ width: size, height: size, borderRadius: radius }} contentFit="cover" accessible={false} accessibilityIgnoresInvertColors transition={shown ? 120 : 0} />;
}

// ---- words about a book ----
/** "4 hr 10 min left", "Finished", or the book's length when not started. */
export function bookStatus(b: Book): string {
  const p = progressFor(b, getData().progress);
  if (!b.playable) return "Can't play on iPhone";
  if (p?.finished) return 'Finished';
  if (!p) return b.seconds > 0 ? fmtLength(b.seconds) : 'Length not known yet';
  const left = b.seconds * (1 - fractionOf(b, p));
  return `${fmtLength(left)} left`;
}

// ---- the book menu ----
/** Long press on a book, or its "…" button. */
export function bookMenu(b: Book) {
  const p = progressFor(b, getData().progress);
  const items: MenuItem[] = [];
  if (b.playable) items.push({ label: p && !p.finished ? 'Resume' : 'Play from the start', run: () => attempt(() => P.openBook(b.key, { play: true }), "Couldn't play") });
  items.push(p?.finished
    ? { label: 'Mark as not finished', run: () => { if (attempt(() => P.setFinished(b, false))) setFlash(`${b.title} is back on your shelf`); } }
    : { label: 'Mark as finished', run: () => { if (attempt(() => P.setFinished(b, true))) setFlash(`Marked ${b.title} as finished`); } });
  if (p) items.push({ label: 'Start again from the beginning', run: () => { if (attempt(() => P.startAgain(b))) setFlash(`${b.title} will start from the beginning`); } });
  items.push({ label: 'Book info', run: () => bookInfo(b) });
  items.push({ label: 'Delete from iPhone…', danger: true, run: () => void deleteBook(b) });
  menu(b.title, items);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function bookInfo(b: Book) {
  const p = progressFor(b, getData().progress);
  const kinds = [...new Set(b.parts.map(t => t.file.split('.').pop()?.toUpperCase() ?? ''))].filter(Boolean).join(', ');
  notify(b.title, [
    `By ${b.author}`,
    `Length: ${b.seconds > 0 ? fmtLength(b.seconds) : 'not known yet'}`,
    `${plural(b.chapters.length, 'chapter', 'chapters')}, in ${plural(b.parts.length, 'file', 'files')} (${kinds || 'unknown type'})`,
    `Started: ${p ? new Date(p.startedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Not yet'}`,
    `Folder: ${bookFolderLabel(b)}`,
  ].join('\n'));
}

async function deleteBook(b: Book) {
  const files = plural(b.parts.length, 'file', 'files');
  const ok = await confirm(`Delete "${b.title}"?`, `Its ${files} and its bookmarks are removed from this iPhone. This cannot be undone.`, 'Delete');
  if (!ok) return;
  try {
    const outcome = await deleteBookFiles(b);
    setFlash(outcome === 'ok' ? `Deleted ${b.title}` : `Deleted the files of ${b.title}. The library will catch up at the next check.`);
  } catch (e) { noteTrouble(); setFlash(`Couldn't delete ${b.title}: ${errorWords(e)}`); }
}

/** Files that weren't taken in or can't be played, each with its reason: at most four are named. */
const notTaken = (skipped: readonly string[]) =>
  [...skipped.slice(0, 4).map(x => (/[.!?]$/.test(x) ? x : `${x}.`)), ...(skipped.length > 4 ? [`And ${skipped.length - 4} more.`] : [])].join('\n\n');

/**
 * The Import button: the Files picker, then what came in. One book opens at its own page, where Play is, unless the
 * listener has gone on to another screen (`inFront`). A file that was refused or can't be played says why in a message that
 * stays until it is read, and so does a book that is copied but could not go on the shelf, with the way to try again.
 */
export async function runImport(inFront: () => boolean = () => false) {
  try {
    const r = await importFromFiles();
    // Copied is not the same as on the shelf (43s): "in a moment" is said only when another look is really coming.
    const stuck = r.added > 0 && r.scanned === 'failed';
    if (r.added && !stuck) {
      const got = r.scanned === 'ok' ? r.books.map(k => getBook(k)).filter(b => b !== undefined) : [];
      const later = r.scanned === 'unreadable' ? ' They will show once Spokeshelf can open your library again.'
        : r.scanned === 'later' ? " They will show in a moment. If they don't, tap Check the books folder again in Settings." : '';
      setFlash(got.length === 1 ? `Added ${got[0].title}.` : got.length ? `Added ${got.length} books.` : `Added ${plural(r.added, 'file', 'files')}.${later}`);
      if (got.length === 1 && !r.skipped.length && !r.cantPlay.length && inFront()) router.push({ pathname: '/book/[key]', params: { key: got[0].key } });
    }
    const wrong = [...r.skipped, ...r.cantPlay];
    if (stuck || wrong.length) failed(
      stuck ? 'Not on your shelf yet' : !r.added ? 'Nothing was added' : r.skipped.length ? `${plural(r.skipped.length, "file wasn't", "files weren't")} added`
        : `${plural(r.cantPlay.length, 'file', 'files')} can't be played`,
      [...(stuck ? [`${plural(r.added, 'file is', 'files are')} copied into Spokeshelf's folder, but your library couldn't take ${r.added === 1 ? 'it' : 'them all'} in. To try again, open Settings and tap Check the books folder again.`] : []),
        ...(wrong.length ? [notTaken(wrong)] : [])].join('\n\n'));
  } catch (e) { failed("Couldn't import", errorWords(e)); }
}

/** The story that comes with the app: onto the shelf and playing, unless the listener has gone on to another screen. */
export async function playStory(inFront: () => boolean) {
  try {
    const key = await addStory();
    if (inFront() && attempt(() => P.openBook(key, { play: true }), "Couldn't play")) router.push('/now');
  } catch (e) { failed("Couldn't open the story", errorWords(e)); }
}

// ---- a book row ----
export const BookRow = memo(function BookRow({ b }: { b: Book }) {
  const st = useSt();
  const c = useC();
  const { progress } = useData(); // redraws when the place in the book changes
  const playing = P.useNow().key === b.key;
  const p = progressFor(b, progress);
  const frac = fractionOf(b, p);
  const big = useWindowDimensions().fontScale >= 1.5;
  const lines = big ? undefined : 2;
  const status = bookStatus(b);
  // The row and its More button sit side by side (43i): a button inside a button is never reached by VoiceOver.
  return (
    <View style={st.rowOuter}>
      <Pressable onPress={() => router.push({ pathname: '/book/[key]', params: { key: b.key } })}
        onLongPress={() => bookMenu(b)} delayLongPress={350}
        accessibilityRole="button" accessibilityLabel={`${b.title}, by ${b.author}, ${status}${playing ? ', playing now' : ''}`}
        accessibilityHint="Opens the book. Touch and hold for more."
        accessibilityActions={[{ name: 'more', label: 'More' }]} onAccessibilityAction={() => bookMenu(b)}
        style={({ pressed }) => [st.row, st.rowMain, pressed && { backgroundColor: c.cardHigh }]}>
        <Art art={b.art} seed={b.title} size={64} />
        <View style={st.rowText}>
          <Text style={[st.title, playing && { color: c.accent }, !b.playable && { color: c.faint }]} numberOfLines={lines}>{b.title}</Text>
          <Text style={st.sub} numberOfLines={lines}>{b.author}</Text>
          <View style={st.statusLine}>
            {p && !p.finished ? <View style={st.bar}><View style={[st.barFill, { width: `${frac * 100}%`, backgroundColor: c.accent }]} /></View> : null}
            <Text style={st.time}>{status}</Text>
          </View>
        </View>
      </Pressable>
      <IconButton name="ellipsis" label={`More for ${b.title}`} onPress={() => bookMenu(b)} size={18} color={c.muted} />
    </View>
  );
});

// ---- a bookmark row ----
/** Where a bookmark is, in words: "Chapter 3 · 1:02:15". */
export function bookmarkPlace(b: Book, m: Bookmark): string {
  const t = bookTime(b, m.part, m.at);
  const ch = b.chapters[chapterAt(b, t)];
  return b.chapters.length > 1 && ch ? `${ch.title} · ${fmtTime(t)}` : fmtTime(t);
}

function playFrom(b: Book, m: Bookmark) {
  if (attempt(() => jump(b, () => P.openBook(b.key, { part: m.part, at: m.at, play: true })), "Couldn't play")) router.push('/now');
}

async function editNote(m: Bookmark) {
  const note = await ask(m.note ? 'Edit note' : 'Add a note', 'Leave this blank to keep the bookmark without a note.', 'Save', m.note);
  if (note !== null) attempt(() => setBookmarkNote(m.id, note));
}

export function bookmarkMenu(b: Book, m: Bookmark) {
  menu(bookmarkPlace(b, m), [
    { label: 'Play from here', run: () => playFrom(b, m) },
    { label: m.note ? 'Edit note' : 'Add a note', run: () => void editNote(m) },
    { label: 'Delete bookmark', danger: true, run: () => { if (attempt(() => deleteBookmark(m.id))) setFlash('Bookmark deleted'); } },
  ]);
}

export function BookmarkRow({ b, m, showBook }: { b: Book; m: Bookmark; showBook?: boolean }) {
  const st = useSt();
  const c = useC();
  const place = bookmarkPlace(b, m);
  return (
    // The row and its More button sit side by side (43i).
    <View style={st.rowOuter}>
      <Pressable onPress={() => playFrom(b, m)} onLongPress={() => bookmarkMenu(b, m)} delayLongPress={350}
        accessibilityRole="button" accessibilityLabel={`${showBook ? `${b.title}, ` : ''}${place}${m.note ? `, ${m.note}` : ''}`}
        accessibilityHint="Plays from this bookmark. Touch and hold for more."
        accessibilityActions={[{ name: 'more', label: 'More' }]} onAccessibilityAction={() => bookmarkMenu(b, m)}
        style={({ pressed }) => [st.row, st.rowMain, { minHeight: 56 }, pressed && { backgroundColor: c.cardHigh }]}>
        <Icon name="bookmark.fill" size={18} color={c.accent} />
        <View style={st.rowText}>
          {showBook ? <Text style={st.sub} numberOfLines={1}>{b.title}</Text> : null}
          <Text style={[st.title, { fontFamily: F.sans, fontSize: 16, ...NUM }]}>{place}</Text>
          {m.note ? <Text style={st.sub}>{m.note}</Text> : null}
        </View>
      </Pressable>
      <IconButton name="ellipsis" label={`More for the bookmark at ${place}`} onPress={() => bookmarkMenu(b, m)} size={18} color={c.muted} />
    </View>
  );
}

// ---- the mini player ----
/** The book playing, above the tabs. `inline` is the slim version iOS 26 shows when the tab bar shrinks on scroll. */
export function MiniPlayer({ inline, floating }: { inline?: boolean; floating?: boolean }) {
  const st = useSt();
  const c = useC();
  const now = P.useNow();
  const books = useBooks(); // redraws when the book's tags or cover change, not only when the player does
  const { settings } = useData();
  const { pro } = usePro();
  const big = useWindowDimensions().fontScale > 1.3;
  const b = now.key ? books.find(x => x.key === now.key) : undefined;
  if (!b) return null;
  const chapter = b.chapters[chapterAt(b, now.time)];
  const progress = now.duration > 0 ? Math.min(1, now.time / now.duration) : 0;
  const back = skipLengths(settings, pro).back;
  return (
    // The book and the buttons sit side by side, never one inside the other (43i).
    <View style={[st.mini, floating && st.miniFloating, inline && { paddingVertical: 2 }]}>
      <Pressable onPress={() => router.push('/now')} accessibilityRole="button" accessibilityLabel={`Playing: ${b.title}${chapter && b.chapters.length > 1 ? `, ${chapter.title}` : ''}`}
        accessibilityHint="Opens the player" style={st.miniBook}>
        {inline ? null : <Art art={b.art} seed={b.title} size={38} radius={5} />}
        <View style={st.rowText}>
          <Text style={st.miniTitle} numberOfLines={inline ? 1 : big ? 3 : 1}>{b.title}</Text>
          {inline || !chapter || b.chapters.length < 2 ? null : <Text style={st.sub} numberOfLines={big ? 3 : 1}>{chapter.title}</Text>}
        </View>
      </Pressable>
      {inline ? null : <IconButton name={skipIcon('back', back)} label={`Back ${back} seconds`} onPress={() => P.skipBy(-back)} size={20} />}
      <IconButton name={now.playing ? 'pause.fill' : 'play.fill'} label={now.playing ? 'Pause' : 'Play'} onPress={P.toggle} size={inline ? 18 : 22} />
      {floating ? <View style={[st.miniBar, { width: `${progress * 100}%`, backgroundColor: c.accent }]} /> : null}
    </View>
  );
}


export const useSt = themed(c => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg },
  list: { paddingBottom: 160, maxWidth: 640, width: '100%', alignSelf: 'center' },
  iconBtn: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  row: { minHeight: 80, flexDirection: 'row', alignItems: 'center', gap: 14, paddingLeft: S.m, paddingRight: S.s, paddingVertical: 8 },
  rowOuter: { flexDirection: 'row', alignItems: 'center', paddingRight: S.s },
  rowMain: { flex: 1, minWidth: 0, paddingRight: 0 },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontFamily: F.serif, fontSize: 17, lineHeight: 22, fontWeight: '600', color: c.text },
  sub: { fontFamily: F.sans, fontSize: 14, lineHeight: 19, color: c.muted },
  statusLine: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  bar: { width: 48, height: 4, borderRadius: 2, backgroundColor: c.cardHigh, overflow: 'hidden' },
  barFill: { height: 4 },
  time: { fontFamily: F.sans, fontSize: 13, lineHeight: 18, color: c.faint, ...NUM },
  mini: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 12, paddingRight: 4, paddingVertical: 6, flex: 1 },
  miniFloating: { position: 'absolute', left: 8, right: 8, backgroundColor: c.card, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.line, overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  miniBook: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10, alignSelf: 'stretch' },
  miniTitle: { fontFamily: F.sans, fontSize: 16, lineHeight: 21, fontWeight: '600', color: c.text },
  miniBar: { position: 'absolute', left: 0, bottom: 0, height: 2 },
}));
