// Browser preview versions: the backup downloads, and restore uses the browser's file chooser.
import { AppError } from './error-words';
export async function shareText(text: string, name: string, mimeType: string, stillAllowed?: () => boolean, refusal = 'This can no longer be shared.') {
  if (stillAllowed && !stillAllowed()) throw new AppError(refusal);
  const url = URL.createObjectURL(new Blob([text], { type: mimeType }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Nothing is left behind in the browser. */
export function sweepShares() {}

export const READ_FAILED = "Spokeshelf couldn't read that file. Nothing was changed. Choose the backup again, or save a fresh copy of it first.";

/** Ends on every outcome (43ce): picked, Cancel (oncancel), or a file the browser couldn't read. */
export async function pickText(): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.oncancel = () => resolve(null);
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) { resolve(null); return; }
      f.text().then(resolve, e => { console.warn('backup read', e); reject(new AppError(READ_FAILED)); });
    };
    input.click();
  });
}
