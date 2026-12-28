import { ActionSheetIOS, Alert, Platform } from 'react-native';

import { noteOpen } from '@/lib/rate';
import { holding } from '@/lib/stay';

// Every one of these says when it opens and when it is closed (rate.ts): Apple's rating prompt never lands on top of it, also
// when the sleep timer stops the book under it.

/** Asks before something that can't be undone. Resolves true if the user agrees. */
export function confirm(title: string, message: string, ok: string): Promise<boolean> {
  const closed = noteOpen();
  return new Promise(resolve => {
    const answer = (yes: boolean) => { closed(); resolve(yes); };
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => answer(false) },
      { text: ok, style: 'destructive', onPress: () => answer(true) },
    ], { cancelable: true, onDismiss: () => answer(false) });
  });
}

export function notify(title: string, message: string) {
  const closed = noteOpen();
  Alert.alert(title, message, [{ text: 'OK', onPress: closed }], { onDismiss: closed });
}

export type MenuItem = { label: string; run: () => void; danger?: boolean };

/** The phone's own action sheet (long press on a book, the "…" button). Cancel is added. */
export function menu(title: string, items: MenuItem[]) {
  const closed = noteOpen();
  if (Platform.OS === 'ios') {
    const danger = items.findIndex(i => i.danger);
    ActionSheetIOS.showActionSheetWithOptions(
      { title, options: [...items.map(i => i.label), 'Cancel'], cancelButtonIndex: items.length, destructiveButtonIndex: danger >= 0 ? danger : undefined },
      i => { closed(); if (i < items.length) items[i].run(); },
    );
  } else {
    Alert.alert(title, undefined, [...items.map(i => ({ text: i.label, onPress: () => { closed(); i.run(); }, style: i.danger ? 'destructive' as const : 'default' as const })),
      { text: 'Cancel', style: 'cancel', onPress: closed }], { cancelable: true, onDismiss: closed });
  }
}

/** One line of text from the user (a bookmark note). Resolves null on Cancel. iOS only has a text prompt; elsewhere the default is used. */
export function ask(title: string, message: string, ok: string, value = ''): Promise<string | null> {
  return holding(() => new Promise<string | null>(resolve => {
    if (Platform.OS !== 'ios') { resolve(value || title); return; }
    const closed = noteOpen();
    Alert.prompt(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => { closed(); resolve(null); } },
      { text: ok, onPress: (v?: string) => { closed(); resolve(v ?? ''); } },
    ], 'plain-text', value);
  }));
}
