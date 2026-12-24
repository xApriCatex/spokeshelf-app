// When Apple's rating prompt (lib/rate.ts) may come up: on the screens where someone stops a book (the player) or comes
// back from it (the Library), with nothing playing and all well.
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect } from 'react';
import { AppState } from 'react-native';

import { useFileWait } from '@/lib/file-wait';
import { useScanProgress } from '@/lib/importer';
import { getNow, useNow } from '@/lib/player';
import { usePro } from '@/lib/pro';
import { askNow, noteLeft, noteTrouble, useOpenQuestion, writeDownAsks } from '@/lib/rate';
import { getData, setSetting, useNotices } from '@/lib/store';

const mark = (used: number) => { try { setSetting('rateAsked', used); return true; } catch { return false; } };

export function RatingMoment() {
  const { saveFailed, placeFailed, readFailed, indexUnreadable, problem } = useNotices();
  const { cacheWarning, busy: buying } = usePro(); // a purchase that fails ends the moment itself (pro.native.ts)
  const { busy, error } = useScanProgress();
  const { failed, playing } = useNow();
  const picking = useFileWait();
  const question = useOpenQuestion();
  const wrong = saveFailed || placeFailed || readFailed || indexUnreadable || !!problem || !!cacheWarning || !!error || failed;
  const calm = !wrong && !busy && !playing && !picking && !buying && !question;
  // Also as it is put right: what was listened to before that is no reason to ask now.
  useEffect(() => { if (!wrong) return; noteTrouble(); return noteTrouble; }, [wrong]);
  // Read from the player itself: a book playing on with the phone locked is still being listened to.
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => { if (s === 'background' && !getNow().playing) noteLeft(); });
    return () => sub.remove();
  }, []);
  useFocusEffect(useCallback(() => {
    if (!calm) return;
    writeDownAsks(getData(), setSetting);
    let here = true;
    const ask = () => void askNow(getData, mark, () => here);
    ask();
    const sub = AppState.addEventListener('change', s => { if (s === 'active') ask(); });
    return () => { here = false; sub.remove(); };
  }, [calm]));
  return null;
}
