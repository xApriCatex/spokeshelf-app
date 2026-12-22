// The bar that says what just happened ("Added 3 files") or what's wrong with the saved library.
import { useEffect } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { useClock } from '@/components/ui';
import { cancelFileWait, useFileWait } from '@/lib/file-wait';
import { scan } from '@/lib/importer';
import { retryProSave, usePro } from '@/lib/pro';
import { dismissProblem, retrySaving, useNotices } from '@/lib/store';
import { F, themed } from '@/theme';

const READ_FAILED_BAR = "Spokeshelf couldn't open your library. Your book files are safe. Tap Try again to open the library and resume saving.";
const INDEX_FAILED_BAR = "Spokeshelf couldn't read part of its file index. Bookmarks and settings can still save. Tap Try again to check the index.";
const SAVE_FAILED_BAR = "Couldn't save your library. Free up some space if needed, then tap Try again.";
const problemText = (k: number) =>
  `${k === 1 ? 'One saved item' : `${k} saved items`} couldn't be read and ${k === 1 ? 'is' : 'are'} left out. Your book files are untouched.`;

/** Fresh for `ms` after it was made; one stamped in the future (the clock moved back) does not stick. */
const fresh = (at: number, now: number, ms: number) => at <= now + 2000 && now - at < ms;

/** One instance, in the root layout, speaks each message; `silent` copies (inside the iPhone's player sheet, which covers
 * the root) only show it, so VoiceOver never hears a message twice. */
export function Notices({ silent }: { silent?: boolean } = {}) {
  const picking = useFileWait();
  const n = useNotices();
  const pro = usePro();
  const now = useClock(1000);
  const flash = n.flash && fresh(n.flash.at, now, 5000) ? n.flash : null;
  const st = useSt();
  // VoiceOver ignores accessibilityLiveRegion (Android only), so each new message is spoken once on iOS.
  const libraryFailed = n.saveFailed || n.placeFailed;
  const failed = libraryFailed || pro.cacheWarning;
  const unread = n.readFailed || n.indexUnreadable;
  const spoken = failed ? 'saveFailed' : unread ? 'readFailed' : n.problem ? `problem:${n.problem}` : flash ? `flash:${flash.at}` : '';
  const words = libraryFailed ? SAVE_FAILED_BAR : pro.cacheWarning ? "Couldn't finish saving your Pro access. Tap Try again."
    : n.readFailed ? READ_FAILED_BAR : n.indexUnreadable ? INDEX_FAILED_BAR : n.problem ? problemText(n.problem) : flash ? flash.text : '';
  useEffect(() => {
    if (spoken && !silent && Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(words);
  }, [spoken]); // eslint-disable-line react-hooks/exhaustive-deps -- once per message, not on every tick
  if (picking) return (
    <View style={st.bar} accessibilityLiveRegion="polite">
      <Text style={st.text}>Waiting for Files…</Text>
      <Pressable onPress={cancelFileWait} accessibilityRole="button" accessibilityLabel="Cancel" hitSlop={12}>
        <Text style={[st.text, st.action]}>Cancel</Text>
      </Pressable>
    </View>
  );
  if (failed || unread) {
    return (
      <View style={st.bar} accessibilityLiveRegion="polite">
        <Text style={st.text}>{words}</Text>
        <Pressable onPress={() => {
          if (pro.cacheWarning) void retryProSave();
          if ((libraryFailed || unread) && retrySaving()) void scan();
        }} accessibilityRole="button" accessibilityLabel="Try again" hitSlop={12}>
          <Text style={[st.text, st.action]}>Try again</Text>
        </Pressable>
      </View>
    );
  }
  if (n.problem) {
    return (
      <View style={st.bar} accessibilityLiveRegion="polite">
        <Text style={st.text}>{problemText(n.problem)}</Text>
        <Pressable onPress={dismissProblem} accessibilityRole="button" accessibilityLabel="Dismiss" hitSlop={12}>
          <Text style={[st.text, st.action]}>OK</Text>
        </Pressable>
      </View>
    );
  }
  // Taps pass through it: for five seconds it lies over whatever is under it.
  if (flash) return <View pointerEvents="none" style={st.bar} accessibilityLiveRegion="polite"><Text style={st.text}>{flash.text}</Text></View>;
  return null;
}

const useSt = themed(c => StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, backgroundColor: c.text, borderRadius: 12,
    paddingHorizontal: 16, paddingVertical: 12 },
  text: { fontFamily: F.sans, fontSize: 16, lineHeight: 21, color: c.bg, flexShrink: 1 },
  action: { fontWeight: '700', textDecorationLine: 'underline' },
}));
