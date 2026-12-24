// Getting a file out of (and back into) the phone: the share sheet to save a backup, the file picker to restore one.
import { waitForFile } from './file-wait';
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { AppError } from './error-words';

const shares = () => new Directory(Paths.cache, 'shares');
let seq = 0;

/**
 * Opens the share sheet with `text` as a file. `stillAllowed` is asked again right before the sheet opens (after the
 * file is written), so a Pro export refused meanwhile (a refund) never opens; it then throws with `refusal`.
 */
export async function shareText(text: string, name: string, mimeType: string, stillAllowed?: () => boolean, refusal = 'This can no longer be shared.') {
  // Each share gets its own folder, so two quick taps never write or delete the other's file.
  const dir = new Directory(shares(), `${Date.now()}-${++seq}`);
  dir.create({ intermediates: true, idempotent: true });
  const f = new File(dir, name);
  f.create();
  await f.write(text);
  try {
    if (stillAllowed && !stillAllowed()) throw new AppError(refusal);
    await Sharing.shareAsync(f.uri, { mimeType, dialogTitle: 'Save or send', UTI: 'public.json' });
  } finally {
    // The copy has done its job once the share sheet closes; a copy left by a crash goes at the next start.
    try { if (dir.exists) dir.delete(); } catch (e) { console.warn('share cleanup', e); }
  }
}

/** At start: removes share copies left behind when the app was closed during a share. Nothing is sharing yet. */
export function sweepShares() {
  try {
    const d = shares();
    if (!d.exists) return;
    for (const item of d.list()) { try { item.delete(); } catch (e) { console.warn('share sweep', item.uri, e); } }
  } catch (e) { console.warn('share sweep', e); }
}

export const PICK_FAILED = "The Files app couldn't open just now. Nothing was changed. Try again in a moment.";
export const READ_FAILED = "Spokeshelf couldn't read that file. Nothing was changed. Choose the backup again, or save a fresh copy of it to this iPhone first.";

/**
 * What the backup picker offers, as MIME types (see PICK_TYPES in importer.native.ts): every file. A backup that came back by
 * mail or through another app may no longer count as JSON on this phone and must not be greyed out; a file that is no backup is
 * refused in words. Until 1.1.1 "public.json" stood here too, Apple's own name, which is no MIME type and did nothing.
 */
export const BACKUP_TYPES = ['*/*'];

/**
 * Lets the user pick a backup file; returns its text, or null if they cancelled (or a picker is already open: one at a
 * time, rule 43ce). A picker or file that fails gets a plain refusal; every outcome lets the next pick open.
 */
export async function pickText(): Promise<string | null> {
  return waitForFile(async cancelled => {
    let r: DocumentPicker.DocumentPickerResult;
    try { r = await DocumentPicker.getDocumentAsync({ type: BACKUP_TYPES, copyToCacheDirectory: true }); }
    catch (e) { console.warn('backup picker', e); throw new AppError(PICK_FAILED); }
    if (r.canceled || !r.assets?.[0]) return null;
    const f = new File(r.assets[0].uri);
    try { return cancelled() ? null : f.textSync(); }
    catch (e) { console.warn('backup read', e); throw new AppError(READ_FAILED); }
    finally { try { if (f.exists) f.delete(); } catch { /* as above */ } }
  });
}
