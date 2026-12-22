// Settings: skip lengths, the colour theme, the library (import, check again), the library backup, Pro and privacy.
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { View } from 'react-native';

import { attempt } from '@/components/attempt';
import { confirm, notify } from '@/components/confirm';
import { runImport } from '@/components/books';
import { Body, Chip, Chips, Group, H2, Muted, Row, Screen } from '@/components/ui';
import { backupMissing } from '@/lib/db';
import { backupCheck, backupName, makeBackup, restoreBackup } from '@/lib/backup';
import { scan, useScanProgress } from '@/lib/importer';
import { isPro, usePro } from '@/lib/pro';
import * as P from '@/lib/player';
import { pickText, shareText } from '@/lib/share';
import { needsPro, SKIPS, themeInUse } from '@/lib/model';
import { getBooks, getData, replaceLibrary, setFlash, setSetting, useData } from '@/lib/store';
import { THEME_NAMES } from '@/theme';
import { errorWords } from '@/lib/error-words';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export default function Settings() {
  const d = useData();
  const { pro } = usePro();
  const progress = useScanProgress();

  const pickTheme = (t: (typeof THEME_NAMES)[number][0]) => {
    if (needsPro('theme', t) && !isPro()) { router.push('/pro'); return; }
    attempt(() => setSetting('theme', t), "Couldn't change the theme");
  };

  const pickSkip = (key: 'skipBack' | 'skipForward', v: number) => {
    if (needsPro(key, v) && !isPro()) { router.push('/pro'); return; } // the free 15 and 30 stay a tap away
    attempt(() => setSetting(key, v), "Couldn't change the skip length");
  };

  const saveBackup = async () => {
    try {
      // The backup carries the place being listened to right now, or nothing: never an old or empty copy (40q, 41f).
      await P.flushPlace();
      // Saving a backup is free (UX review 2026-11-28): a lost place is what rival listeners rate one star.
      const snapshot = getData();
      const { missing, readable } = backupCheck(snapshot, backupMissing());
      if (!readable) return notify("Couldn't save the backup", 'There are no places or bookmarks to save.');
      if (missing && !await confirm('Save a partial backup?',
        `${plural(missing, 'saved item', 'saved items')} could not be read and will be left out.`, 'Save anyway')) return;
      await shareText(makeBackup(snapshot), backupName(), 'application/json');
    } catch (e) { notify("Couldn't save the backup", errorWords(e)); }
  };

  const restore = async () => {
    try {
      const text = await pickText();
      if (text === null) return;
      await P.flushPlace();
      const r = restoreBackup(text, getData());
      if (!attempt(() => replaceLibrary(r.next), "Couldn't restore")) return;
      P.afterRestore(); // the player moves to the restored place instead of saving its old one over it
      const parts = [
        r.placesRestored ? `${plural(r.placesRestored, 'book', 'books')} got back ${r.placesRestored === 1 ? 'its' : 'their'} place.` : 'Every place here was already as new as the backup.',
        r.bookmarksAdded ? `${plural(r.bookmarksAdded, 'bookmark', 'bookmarks')} added.` : '',
        r.notesUpdated ? `${plural(r.notesUpdated, 'bookmark note', 'bookmark notes')} updated to the newer one in the backup.` : '',
        r.notFound ? `${plural(r.notFound, "file in the backup isn't", "files in the backup aren't")} on this phone yet; copy the book files over, then restore again.` : '',
      ];
      notify('Restored', parts.filter(Boolean).join(' '));
    } catch (e) { notify("Couldn't restore", errorWords(e)); }
  };

  const rebuild = async () => {
    try {
      const outcome = await scan(true);
      if (outcome === 'ok') setFlash(`Library checked: ${plural(getBooks().length, 'book', 'books')}.`);
      else if (outcome === 'unreadable') notify("Couldn't check the library", 'Your saved library could not be read, so nothing was changed. Close Spokeshelf fully and open it again.');
      else notify("Couldn't check the library", "Spokeshelf couldn't look through its books folder. Try again in a moment.");
    }
    catch (e) { notify("Couldn't check the library", errorWords(e)); }
  };

  return (
    <Screen edges={['left', 'right', 'bottom']}>
      <Group>
        <Row label="Spokeshelf Pro" value={pro ? 'On ›' : '›'} onPress={() => router.push('/pro')} />
      </Group>

      <H2>Skip buttons</H2>
      <Muted>Back</Muted>
      <Chips>
        {SKIPS.map(v => <Chip key={v} label={v === 15 || pro ? `${v} sec` : `${v} sec · Pro`} on={(pro ? d.settings.skipBack : 15) === v} onPress={() => pickSkip('skipBack', v)}
          hint={v !== 15 && !pro ? 'Part of Spokeshelf Pro' : undefined} />)}
      </Chips>
      <Muted>Forward</Muted>
      <Chips>
        {SKIPS.map(v => <Chip key={v} label={v === 30 || pro ? `${v} sec` : `${v} sec · Pro`} on={(pro ? d.settings.skipForward : 30) === v} onPress={() => pickSkip('skipForward', v)}
          hint={v !== 30 && !pro ? 'Part of Spokeshelf Pro' : undefined} />)}
      </Chips>

      <H2>Theme</H2>
      <Chips>
        {THEME_NAMES.map(([key, label]) => (
          <Chip key={key} label={key === 'paper' || pro ? label : `${label} · Pro`} on={themeInUse(d.settings, pro) === key} onPress={() => pickTheme(key)}
            hint={key !== 'paper' && !pro ? 'Part of Spokeshelf Pro' : undefined} />
        ))}
      </Chips>

      <H2>Library</H2>
      <Group>
        <Row label="Import from Files" onPress={() => { void runImport(); }} hint="Copies audiobook files into Spokeshelf's folder" />
        <Row label={progress.busy ? `Checking… ${progress.done} of ${progress.total}` : 'Check the books folder again'} value={plural(getBooks().length, 'book', 'books')}
          onPress={() => { if (!progress.busy) void rebuild(); }} hint="Reads every file's details again, for books you changed on a computer" />
      </Group>
      <Muted>Books are kept in Spokeshelf&apos;s folder in the Files app (On My iPhone, Spokeshelf). Each folder in there is one book. Drag a book&apos;s folder in from a computer, AirDrop or any app, and it appears here.</Muted>

      <H2>Library backup</H2>
      <Group>
        <Row label="Save a library backup" onPress={() => { void saveBackup(); }} />
        <Row label="Restore from a backup" onPress={() => { void restore(); }} />
      </Group>
      <Muted>A backup is a small file with your place in every book and every bookmark. The audio files are not in it; they are yours in the Files app. Restoring keeps whichever place is newer and never deletes a bookmark.</Muted>

      <Group>
        <Row label="Privacy policy" onPress={() => router.push('/privacy')} />
      </Group>
      <View style={{ gap: 6 }}>
        <Body>Spokeshelf has no account, no adverts and no tracking, and needs no internet. Your books, places and bookmarks are kept on this phone and in its own backup.</Body>
        <Muted>Version {Constants.expoConfig?.version ?? '1.0'}</Muted>
      </View>
    </Screen>
  );
}
