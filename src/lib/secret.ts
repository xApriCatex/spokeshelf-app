// Browser preview: the keychain stand-in is the browser's own storage. The phone uses secret.native.ts.
function storage(): Storage | undefined {
  try { return globalThis.localStorage ?? undefined; } catch { return undefined; }
}

export async function readSecret(key: string): Promise<string | null | undefined> {
  try { return storage()?.getItem(`spokeshelf.secret.${key}`) ?? null; } catch { return undefined; }
}

export async function writeSecret(key: string, value: string): Promise<boolean> {
  try { storage()?.setItem(`spokeshelf.secret.${key}`, value); return true; } catch { return false; }
}
