// Something half done that a fresh start of the app would cut off, such as files being copied in (zone-watch.ts).
let held = 0;
let over = () => {};
export const staying = () => held > 0;
/** `f` runs each time the last of them is over. */
export const onOver = (f: () => void) => { over = f; };

/** Runs this, and keeps the app from starting afresh until it is over. */
export async function holding<T>(run: () => Promise<T>): Promise<T> {
  held++;
  try { return await run(); } finally { if (!--held) over(); }
}
