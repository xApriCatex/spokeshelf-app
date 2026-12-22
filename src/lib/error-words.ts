// Rule 43ht: the person never sees the phone's own error text ("NSURLErrorDomain error -1004", "SQLITE_BUSY"). The app's own
// errors are plain sentences and are shown as they are; anything else becomes the app's words, and the raw text goes to
// the log. The same file is in every app of ours: change it in all of them (tools/raw_errors.py compares them).

export const TRY_AGAIN = 'Something on this phone stopped it. Try again. If it keeps happening, close the app fully and open it again.';

const RAW = /\b(?:NS|SK|AV|PH|UI|CF|ASD|AMS)\w*(?:Error|Domain|Exception)\b|\w+Domain\b|\bSQLITE_|\bE(?:NOENT|NOSPC|BUSY|ACCES|IO)\b|Calling the '|Caused by|\(OSStatus|\berror -\d+\b|:\/\//;

/** What to say about a caught error: the app's own sentence, or `fallback` for anything the phone or a library wrote. */
export function errorWords(e: unknown, fallback: string = TRY_AGAIN): string {
  const err = e as { name?: unknown; code?: unknown; message?: unknown } | null | undefined;
  const text = typeof err?.message === 'string' ? err.message.trim() : '';
  // The app throws plain Errors holding a finished sentence. The phone's modules add a code; the language's own errors
  // have another name (TypeError); a note between two of our files ("no answer") is not a sentence.
  const ours = err?.name === 'Error' && err.code === undefined && /[.!?]["”)]?$/.test(text) && !RAW.test(text);
  if (ours) return text;
  console.warn('raw error', err?.code ?? err?.name ?? '', text);
  return fallback;
}

const NO_SIGNAL = new Set(['network-error', 'service-error', 'service-timeout', 'service-disconnected', 'remote-error', 'connection-closed', 'init-connection', 'not-prepared']);

/** What to say when a purchase fails: that the store couldn't be reached, or that it didn't go through. */
export function purchaseWords(e: unknown, noStore: string, failed: string): string {
  const err = e as { code?: unknown; message?: unknown } | null | undefined;
  const text = typeof err?.message === 'string' ? err.message : '';
  console.warn('purchase error', err?.code ?? '', text);
  return NO_SIGNAL.has(String(err?.code)) || /NSURLErrorDomain|\boffline\b|\bnetwork\b|\binternet\b/i.test(text) ? noStore : failed;
}
