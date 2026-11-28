// Browser preview only: simple bottom tabs standing in for the iPhone's native tab bar, with the mini player above them.
import { Tabs } from 'expo-router';
import { View } from 'react-native';

import { MiniPlayer } from '@/components/books';
import { useC } from '@/theme';

export default function TabsLayout() {
  const c = useC();
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Tabs screenOptions={{ headerShown: false, tabBarStyle: { backgroundColor: c.bg, borderTopColor: c.line },
        tabBarActiveTintColor: c.accent, tabBarInactiveTintColor: c.muted, tabBarIconStyle: { display: 'none' }, tabBarLabelStyle: { fontSize: 15, marginBottom: 14 } }}>
        <Tabs.Screen name="index" options={{ title: 'Library' }} />
        <Tabs.Screen name="bookmarks" options={{ title: 'Bookmarks' }} />
      </Tabs>
      <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 58, height: 56 }}><MiniPlayer floating /></View>
    </View>
  );
}
