import { ActionSheetIOS, Alert, Platform } from 'react-native';

import { noteBusy } from '@/lib/rate';

// Every one of these first says the person is busy (rate.ts): Apple's rating prompt never lands on top of a menu.

/** Asks before something that can't be undone. Resolves true if the user agrees. */
export function confirm(title: string, message: string, ok: string): Promise<boolean> {
  noteBusy();
  return new Promise(resolve =>
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: ok, style: 'destructive', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) }),
  );
}

export function notify(title: string, message: string) {
  noteBusy();
  Alert.alert(title, message);
}

export type MenuItem = { label: string; run: () => void; danger?: boolean };

/** The phone's own action sheet (long press on a book, the "…" button). Cancel is added. */
export function menu(title: string, items: MenuItem[]) {
  noteBusy();
  if (Platform.OS === 'ios') {
    const danger = items.findIndex(i => i.danger);
    ActionSheetIOS.showActionSheetWithOptions(
      { title, options: [...items.map(i => i.label), 'Cancel'], cancelButtonIndex: items.length, destructiveButtonIndex: danger >= 0 ? danger : undefined },
      i => { if (i < items.length) items[i].run(); },
    );
  } else {
    Alert.alert(title, undefined, [...items.map(i => ({ text: i.label, onPress: i.run, style: i.danger ? 'destructive' as const : 'default' as const })), { text: 'Cancel', style: 'cancel' }], { cancelable: true });
  }
}

/** One line of text from the user (a bookmark note). Resolves null on Cancel. iOS only has a text prompt; elsewhere the default is used. */
export function ask(title: string, message: string, ok: string, value = ''): Promise<string | null> {
  noteBusy();
  return new Promise(resolve => {
    if (Platform.OS !== 'ios') { resolve(value || title); return; }
    Alert.prompt(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
      { text: ok, onPress: (v?: string) => resolve(v ?? '') },
    ], 'plain-text', value);
  });
}
