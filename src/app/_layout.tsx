import { DarkTheme, DefaultTheme, Stack, ThemeProvider, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { IconButton } from '@/components/books';
import { Notices } from '@/components/notices';
import { runHeaderAction, useHeaderLabel } from '@/lib/header';

import { scan, tidyCovers, watchFolder } from '@/lib/importer';
import { getNow, startPlayer } from '@/lib/player';
import { startPro } from '@/lib/pro';
import { sweepShares } from '@/lib/share';
import { savingBlocked } from '@/lib/store';
import { onPage, watchZone } from '@/lib/zone-watch';
import { F, useC } from '@/theme';

// A screen that throws while drawing shows "couldn't show this screen" with Try again, never a blank app (43dc).
export { ErrorBoundary } from '@/components/error-boundary';

// The book screen's "…" button: drawn here, where the header lives, from what the screen last said (APP-CHECKLIST 27).
function useBookButton(accent: string) {
  const label = useHeaderLabel('book');
  return label === null ? undefined : () => <IconButton name="ellipsis.circle" label={label} onPress={() => runHeaderAction('book')} color={accent} />;
}

export default function RootLayout() {
  const c = useC();
  const bookButton = useBookButton(c.accent);
  const insets = useSafeAreaInsets();
  // Launch: Pro from the App Store, the book as it was left, then the books folder read for new or removed files,
  // read again whenever the app comes back to the front (books copied in from a computer or the Files app meanwhile).
  useEffect(() => {
    void startPro();
    void startPlayer();
    sweepShares();
    const stopWatch = watchFolder();
    void scan().then(tidyCovers).catch(() => undefined);
    return stopWatch;
  }, []);
  // On return in another time zone the app starts afresh (43hx).
  const path = usePathname();
  useEffect(() => { onPage(path); }, [path]);
  useEffect(() => watchZone(() => !getNow().playing && getNow().sleepAt === null && !savingBlocked()), []);
  const base = c.scheme === 'dark' ? DarkTheme : DefaultTheme;
  const theme = { ...base, colors: { ...base.colors, background: c.bg, card: c.bg, text: c.text, border: c.line, primary: c.accent } };
  const pushed = { headerShown: true, headerStyle: { backgroundColor: c.bg }, headerTintColor: c.text, headerShadowVisible: false,
    headerTitleStyle: { fontFamily: F.serif, fontWeight: '600' as const }, headerBackButtonDisplayMode: 'minimal' as const };
  return (
    <ThemeProvider value={theme}>
      <StatusBar style={c.scheme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="book/[key]" options={{ ...pushed, title: '', headerRight: bookButton }} />
        <Stack.Screen name="settings" options={{ ...pushed, title: 'Settings' }} />
        <Stack.Screen name="privacy" options={{ ...pushed, title: 'Privacy' }} />
        <Stack.Screen name="pro" options={{ ...pushed, title: 'Spokeshelf Pro' }} />
        <Stack.Screen name="now" options={{ presentation: 'modal', contentStyle: { backgroundColor: c.bg } }} />
      </Stack>
      {/* What just happened, or what's wrong, over every screen (one place, so VoiceOver hears it once). It sits
          above the tabs and the mini player: at the top it covered the page's title and its back button. */}
      <View pointerEvents="box-none" style={{ position: 'absolute', left: 12, right: 12, bottom: insets.bottom + 124, maxWidth: 616, alignSelf: 'center' }}><Notices /></View>
    </ThemeProvider>
  );
}
