// APP-CHECKLIST 43fc: a native call that waits in a queue (keychain, App Store, a file write) gets its own time limit.
// One that runs out counts as failed, and its late answer is dropped: the caller was already answered, and `gaveUp`
// tells the work to stop trying, so an old write never lands after a newer one. (Copied from Plainbill's
// storage.native.ts, where one stalled keychain read held every later save.)
export function limited<T>(work: (gaveUp: () => boolean) => Promise<T>, fallback: T, ms: number): Promise<T> {
  let late = false;
  const p = work(() => late);
  return new Promise<T>(res => {
    const t = setTimeout(() => {
      late = true;
      res(fallback);
    }, ms);
    (t as { unref?: () => void }).unref?.();
    p.then(
      v => {
        clearTimeout(t);
        if (!late) res(v);
      },
      () => {
        clearTimeout(t);
        res(fallback);
      },
    );
  });
}
