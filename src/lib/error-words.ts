// Rule 43ht: the person never sees the phone's own error text ("NSURLErrorDomain error -1004", "SQLITE_BUSY"). A sentence the app
// wrote for them is thrown as an AppError and shown as it is; anything else becomes the app's words, and the raw text goes to
// the log. The same file is in every app of ours: change it in all of them (tools/raw_errors.py compares them).

/** An error whose message is a finished sentence for the person. A note for us, or anything the phone throws, is a plain Error. */
export class AppError extends Error {
  readonly ours = true;
}

export const TRY_AGAIN = 'Something on this phone stopped it. Try again. If it keeps happening, close the app fully and open it again.';

/** What to say about a caught error: the app's own sentence, or `fallback` for anything the phone or a library wrote. */
export function errorWords(e: unknown, fallback: string = TRY_AGAIN): string {
  const err = e as { ours?: unknown; name?: unknown; code?: unknown; message?: unknown } | null | undefined;
  if (err?.ours === true && typeof err.message === 'string' && err.message) return err.message;
  console.warn('raw error', err?.code ?? err?.name ?? '', err?.message ?? e);
  return fallback;
}

const NO_SIGNAL = new Set(['network-error', 'service-error', 'service-timeout', 'service-disconnected', 'remote-error', 'connection-closed', 'init-connection', 'not-prepared']);
export const ALREADY_BOUGHT = 'You have already bought this. Tap the Restore button to use it on this phone.';

/** What to say when a purchase fails: the store couldn't be reached, it is theirs already, or it didn't go through. */
export function purchaseWords(e: unknown, noStore: string, failed: string): string {
  const err = e as { code?: unknown; message?: unknown } | null | undefined;
  const text = typeof err?.message === 'string' ? err.message : '';
  console.warn('purchase error', err?.code ?? '', text);
  if (err?.code === 'already-owned') return ALREADY_BOUGHT;
  return NO_SIGNAL.has(String(err?.code)) || /NSURLErrorDomain|\boffline\b|\bnetwork\b|\binternet\b/i.test(text) ? noStore : failed;
}
