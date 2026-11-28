import { NativeTabs } from 'expo-router/unstable-native-tabs';
import { Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MiniPlayer } from '@/components/books';
import * as P from '@/lib/player';
import { useBooks } from '@/lib/store';
import { useC } from '@/theme';

/** iOS 26 has a place for the mini player in the tab bar itself (as Apple's Books app does); older iOS gets a card above the tabs. */
const NATIVE_ACCESSORY = Platform.OS === 'ios' && parseInt(String(Platform.Version), 10) >= 26;

function Accessory() {
  const placement = NativeTabs.BottomAccessory.usePlacement();
  return <MiniPlayer inline={placement === 'inline'} />;
}

export default function TabsLayout() {
  const c = useC();
  const insets = useSafeAreaInsets();
  // iOS draws the accessory's glass pill even when the mini player inside is empty, so it is only there with a book.
  const now = P.useNow();
  const books = useBooks();
  const playing = !!now.key && books.some(b => b.key === now.key);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <NativeTabs tintColor={c.accent} labelStyle={{ color: c.muted }} backgroundColor={c.bg}>
        {NATIVE_ACCESSORY && playing ? <NativeTabs.BottomAccessory><Accessory /></NativeTabs.BottomAccessory> : null}
        <NativeTabs.Trigger name="index">
          <NativeTabs.Trigger.Label>Library</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: 'books.vertical', selected: 'books.vertical.fill' }} md={{ default: 'library_books', selected: 'library_books' }} />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="bookmarks">
          <NativeTabs.Trigger.Label>Bookmarks</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: 'bookmark', selected: 'bookmark.fill' }} md={{ default: 'bookmark', selected: 'bookmark' }} />
        </NativeTabs.Trigger>
      </NativeTabs>
      {NATIVE_ACCESSORY ? null : <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: insets.bottom + 57, minHeight: 56 }}><MiniPlayer floating /></View>}
    </View>
  );
}
