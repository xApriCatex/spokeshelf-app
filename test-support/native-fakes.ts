// In-memory stand-ins for the phone's native parts, so tests can run the app's own .native.ts code: the files on the
// phone, the audio player (with its lock-screen controls), the keychain, the App Store and the saved library.
// Everything lives on globalThis, so a test can "close and reopen the app" (jest.resetModules) on the same phone.
import { guessFromName } from '../src/lib/formats';
import { DEFAULT_SETTINGS } from '../src/lib/model';
import { NEEDS_PRO, SKU } from '../src/lib/pro-common';

type FileNode = { bytes: Uint8Array; mtime: number };
type Row = { id: string } & Record<string, unknown>;
export type Phone = {
  files: Map<string, FileNode>; dirs: Set<string>; clock: number;
  db: { tracks: Map<string, Row>; progress: Map<string, Row>; bookmarks: Map<string, Row>; settings: Record<string, unknown>; fail: boolean; failRead: boolean;
    /** Saved rows that couldn't be read at the last load (what db.loadProblem() reports). */
    problem: number };
  keychain: Map<string, string>; keychainReadFail: boolean; keychainWriteFail: boolean;
  /** Every keychain call answers only after this long (a call stuck behind a locked phone); 0 = at once. */
  keychainStallMs: number;
  /** How many keychain writes were started. */
  keychainWriteTries: number;
  iap: { online: boolean; owned: boolean; price: string; fetches: number;
    /** The purchase list and the connection answer only after this long (StoreKit stuck); 0 = at once. */
    stallMs: number;
    /** The owned purchase carries a revocation date (a refund Apple still lists). */
    revoked: boolean;
    /** What Apple says to the next purchases: null: nothing yet (a sheet still open); an error: refused, told twice as on the phone. */
    buying: { code: string; message: string } | 'no answer' | null;
    onError: ((e: { code: string; message: string }) => unknown) | null;
    /** The app's purchase listener, for a test to deliver a purchase to. */
    onPurchase: ((p: Record<string, unknown>) => unknown) | null };
  players: FakePlayer[]; pro: boolean;
  /** Files the Files picker hands back next (null: the listener cancels). */
  picked: string[] | null;
  appState: ((s: string) => void)[];
  /** File writes whose path contains this text fail (a full phone, a protected file). */
  failWrites: string | null;
  /** File reads whose path contains this text fail (a protected or damaged file). */
  failReads: string | null;
  failOpens: string | null;
  /** File writes whose path contains this text wait until released (a slow disk); release with releaseWrites(). */
  holdWrites: string | null;
  heldWrites: (() => void)[];
  /** Who watches which folder, and the report about to go out (as the phone does it: see `touched`). */
  watchers: Map<string, Set<() => void>>; report: ReturnType<typeof setTimeout> | null;
};

const G = globalThis as unknown as { __spokeshelfPhone?: Phone };
export const ROOT = 'file:///phone';
export const DOCS = `${ROOT}/Documents`;

function fresh(): Phone {
  return {
    files: new Map(), dirs: new Set([ROOT, DOCS, `${ROOT}/Caches`]), clock: 1,
    db: { tracks: new Map(), progress: new Map(), bookmarks: new Map(), settings: {}, fail: false, failRead: false, problem: 0 },
    keychain: new Map(), keychainReadFail: false, keychainWriteFail: false, keychainStallMs: 0, keychainWriteTries: 0,
    iap: { online: true, owned: false, price: '£2.99', fetches: 0, stallMs: 0, revoked: false, buying: null, onError: null, onPurchase: null },
    players: [], pro: false, picked: null, appState: [], failWrites: null, failReads: null, failOpens: null, holdWrites: null, heldWrites: [],
    watchers: new Map(), report: null,
  };
}
export const phone = (): Phone => (G.__spokeshelfPhone ??= fresh());
/** Lets every held file write finish, oldest first. */
export function releaseWrites() { const h = phone().heldWrites.splice(0); h.forEach(r => r()); }
export function resetPhone() { G.__spokeshelfPhone = fresh(); }

// ---- files (expo-file-system) ----
const uriOf = (x: unknown) => (typeof x === 'string' ? x : (x as { uri: string }).uri);
function join(parts: unknown[]): string {
  let out = uriOf(parts[0]).replace(/\/+$/, '');
  for (const p of parts.slice(1)) out += `/${uriOf(p).replace(/^\/+|\/+$/g, '')}`;
  return out;
}
const parentOf = (u: string) => u.slice(0, u.lastIndexOf('/'));
const nameOf = (u: string) => u.slice(u.lastIndexOf('/') + 1);
const enc = (s: string) => new TextEncoder().encode(s);
/**
 * Something was added to, taken from or renamed in a folder: whoever watches that very folder hears of it a tenth of a
 * second after the last change, the app's own changes included, and nothing about folders inside it
 * (expo-file-system/ios/FileSystemWatcher.swift: a DispatchSource on the folder, debounced by 100 ms).
 */
function touched(uri: string) {
  const ph = phone(), dir = parentOf(uri);
  if (!ph.watchers.get(dir)?.size) return;
  if (ph.report) clearTimeout(ph.report);
  ph.report = setTimeout(() => { ph.report = null; ph.watchers.get(dir)?.forEach(fn => fn()); }, 100);
}

export class FakeDirectory {
  uri: string;
  constructor(...parts: unknown[]) { this.uri = join(parts); }
  get name() { return nameOf(this.uri); }
  get exists() { return phone().dirs.has(this.uri); }
  get parentDirectory() { return new FakeDirectory(parentOf(this.uri)); }
  create() { for (let u = this.uri; u.startsWith(ROOT); u = parentOf(u)) if (!phone().dirs.has(u)) { phone().dirs.add(u); touched(u); } }
  delete() {
    const p = phone();
    if (!p.dirs.has(this.uri)) throw new Error('no such folder');
    for (const d of [...p.dirs]) if (d === this.uri || d.startsWith(`${this.uri}/`)) p.dirs.delete(d);
    for (const f of [...p.files.keys()]) if (f.startsWith(`${this.uri}/`)) p.files.delete(f);
    touched(this.uri);
  }
  list(): (FakeFile | FakeDirectory)[] {
    const p = phone();
    if (!p.dirs.has(this.uri)) throw new Error('no such folder');
    const out: (FakeFile | FakeDirectory)[] = [];
    for (const d of p.dirs) if (parentOf(d) === this.uri && d !== this.uri) out.push(new FakeDirectory(d));
    for (const f of p.files.keys()) if (parentOf(f) === this.uri) out.push(new FakeFile(f));
    return out;
  }
  watch(fn: () => void) {
    const all = phone().watchers, mine = all.get(this.uri) ?? new Set<() => void>();
    all.set(this.uri, mine.add(fn));
    return { remove: () => { mine.delete(fn); } };
  }
}

export class FakeFile {
  uri: string;
  constructor(...parts: unknown[]) { this.uri = join(parts); }
  private get node() { return phone().files.get(this.uri); }
  get name() { return nameOf(this.uri); }
  get exists() { return !!this.node; }
  get size() { return this.node ? this.node.bytes.length : null; }
  get modificationTime() { return this.node ? this.node.mtime : null; }
  get parentDirectory() { return new FakeDirectory(parentOf(this.uri)); }
  create() { if (!this.node) phone().files.set(this.uri, { bytes: new Uint8Array(), mtime: ++phone().clock }); }
  async write(data: string | Uint8Array) {
    const ph = phone();
    if (ph.failWrites !== null && this.uri.includes(ph.failWrites)) throw new Error('disk full');
    if (ph.holdWrites !== null && this.uri.includes(ph.holdWrites)) await new Promise<void>(r => ph.heldWrites.push(r));
    phone().files.set(this.uri, { bytes: typeof data === 'string' ? enc(data) : data, mtime: ++phone().clock });
  }
  delete() { if (!phone().files.delete(this.uri)) throw new Error('no such file'); touched(this.uri); }
  private target(dest: FakeFile | FakeDirectory) { return dest instanceof FakeDirectory ? `${dest.uri}/${this.name}` : dest.uri; }
  /** As on the phone: moving onto a file that exists fails, unless `overwrite` is asked for. */
  async move(dest: FakeFile | FakeDirectory, options?: { overwrite?: boolean }) {
    const n = this.node;
    if (!n) throw new Error('no such file');
    const to = this.target(dest);
    if (phone().files.has(to) && !options?.overwrite) throw new Error('destination already exists');
    phone().files.delete(this.uri);
    phone().files.set(to, n);
    touched(this.uri);
    touched(to);
    this.uri = to;
  }
  async copy(dest: FakeFile | FakeDirectory) {
    const n = this.node;
    if (!n) throw new Error('no such file');
    if (phone().failWrites !== null && this.target(dest).includes(phone().failWrites!)) throw new Error('disk full');
    if (phone().holdWrites !== null && this.target(dest).includes(phone().holdWrites!)) await new Promise<void>(r => phone().heldWrites.push(r));
    touched(this.target(dest));
    phone().files.set(this.target(dest), { bytes: n.bytes.slice(), mtime: ++phone().clock });
  }
  open() {
    if (phone().failOpens !== null && this.uri.includes(phone().failOpens!)) throw new Error('file is not downloaded');
    const bytes = this.node?.bytes ?? new Uint8Array();
    return { offset: 0, size: bytes.length, __bytes: bytes, close() {}, async readBytes(n: number) { return bytes.slice(this.offset, this.offset + n); } };
  }
  textSync() {
    if (phone().failReads !== null && this.uri.includes(phone().failReads!)) throw new Error('file is not readable');
    return new TextDecoder().decode(this.node?.bytes ?? new Uint8Array());
  }
  /** Expo's wrapper: any failure of the picker comes back as "cancelled". */
  static async pickFileAsync() {
    const p = phone().picked;
    return p ? { canceled: false, result: p.map(u => new FakeFile(u)) } : { canceled: true, result: null };
  }
}

/** Only AppState, the one part of react-native the app's libraries use. `appGoes('background')` fires its handlers. */
export const reactNativeModule = () => ({
  AppState: { currentState: 'active', addEventListener: (_e: string, fn: (s: string) => void) => { phone().appState.push(fn); return { remove() {} }; } },
});
export const appGoes = (s: 'active' | 'background' | 'inactive') => [...phone().appState].forEach(fn => fn(s));

export const fsModule = () => ({
  File: FakeFile, Directory: FakeDirectory,
  Paths: { document: new FakeDirectory(DOCS), cache: new FakeDirectory(`${ROOT}/Caches`) },
});

/** A file in the books folder whose "tags" are the JSON given (no title: an untagged file, named from its file name). */
export function putFile(path: string, tags: Record<string, unknown>, pad = 0) {
  const uri = `${DOCS}/${path}`;
  new FakeDirectory(parentOf(uri)).create();
  phone().files.set(uri, { bytes: enc(JSON.stringify(tags) + ' '.repeat(pad)), mtime: ++phone().clock });
}
export const hasFile = (path: string) => phone().files.has(`${DOCS}/${path}`);
/** A file somewhere outside the books folder (in Files, iCloud Drive), for the picker to hand over. */
export function putOutside(path: string, tags: Record<string, unknown>, pad = 0) {
  const uri = `${ROOT}/Elsewhere/${path}`;
  new FakeDirectory(parentOf(uri)).create();
  phone().files.set(uri, { bytes: enc(JSON.stringify(tags) + ' '.repeat(pad)), mtime: ++phone().clock });
  return uri;
}
export function renameFile(from: string, to: string) {
  const p = phone();
  const n = p.files.get(`${DOCS}/${from}`)!;
  p.files.delete(`${DOCS}/${from}`);
  new FakeDirectory(parentOf(`${DOCS}/${to}`)).create();
  p.files.set(`${DOCS}/${to}`, n);
}

/** Stands in for tags.ts's readTags: the file's JSON, with the same fallbacks to the file name as the real one. */
export async function fakeReadTags(h: { __bytes?: Uint8Array }, name: string) {
  const g = guessFromName(name);
  let t: Record<string, unknown> = {};
  try { t = JSON.parse(new TextDecoder().decode(h.__bytes ?? new Uint8Array())); } catch { t = {}; }
  const title = (t.title as string | undefined) ?? null;
  return {
    title: title ?? g.title, artist: (t.artist as string | undefined) ?? (title ? null : g.artist), albumArtist: (t.albumArtist as string | undefined) ?? null,
    album: (t.album as string | undefined) ?? null, trackNo: title ? null : g.trackNo, discNo: null, year: null, genre: null,
    duration: (t.duration as number | undefined) ?? null, chapters: (t.chapters as { title: string; start: number }[] | undefined) ?? [], cover: null, fromName: !title,
  };
}

// ---- the saved library (db.native.ts) ----
export const dbModule = () => {
  const d = () => phone().db;
  const guard = () => { if (d().fail) throw new Error('disk full'); };
  const del = (m: Map<string, Row>, ids: readonly string[]) => { guard(); ids.forEach(id => m.delete(id)); };
  return {
    batch: (fn: () => void) => { guard(); fn(); },
    loadProblem: () => d().problem,
    trackIndexUnreadable: () => false,
    loadAll: () => {
      if (d().failRead) throw new Error('database locked');
      const tracks = [...d().tracks.values()];
      return { tracks: tracks.filter(t => !t.missing), missing: tracks.filter(t => t.missing).map(({ missing: _, ...t }) => t),
        progress: [...d().progress.values()], bookmarks: [...d().bookmarks.values()],
        settings: { ...DEFAULT_SETTINGS, bookSpeed: {}, ...d().settings } };
    },
    putTracks: (ts: readonly Row[]) => { guard(); ts.forEach(t => d().tracks.set(t.id, t)); },
    delTracks: (ids: readonly string[]) => del(d().tracks, ids),
    hideTracks: (ts: readonly Row[]) => { guard(); ts.forEach(t => d().tracks.set(t.id, { ...t, missing: true })); },
    putProgress: (p: Row) => { guard(); d().progress.set(p.id, p); },
    delProgress: (ids: readonly string[]) => del(d().progress, ids),
    putBookmark: (m: Row) => { guard(); d().bookmarks.set(m.id, m); },
    delBookmarks: (ids: readonly string[]) => del(d().bookmarks, ids),
    putSetting: (k: string, v: unknown) => { guard(); d().settings[k] = v; },
    replaceAll: (next: { progress: Row[]; bookmarks: Row[] }) => {
      guard();
      d().progress = new Map(next.progress.map(p => [p.id, p]));
      d().bookmarks = new Map(next.bookmarks.map(m => [m.id, m]));
    },
  };
};

/** Pro for the store and player tests: on or off by phone().pro. */
export const proModule = () => ({ isPro: () => phone().pro, onProChange: () => () => {}, NEEDS_PRO });

// ---- the audio player (expo-audio) ----
type Status = { isLoaded: boolean; playing: boolean; currentTime: number; duration: number; isBuffering: boolean; didJustFinish: boolean };
export class FakePlayer {
  isLoaded = false; playing = false; currentTime = 0; duration = 0; rate = 1; shouldCorrectPitch = false;
  lockActive = false; removed = false; uri: string | null = null; holdSeeks = false;
  pendingSeeks: { at: number; resolve: () => void }[] = [];
  private fns: ((s: Status) => void)[] = [];
  addListener(_e: string, fn: (s: Status) => void) { this.fns.push(fn); return { remove: () => { this.fns = this.fns.filter(f => f !== fn); } }; }
  replace(src: { uri: string }) { this.uri = src.uri; this.isLoaded = false; this.currentTime = 0; }
  play() { this.playing = true; }
  pause() { this.playing = false; }
  seekTo(at: number): Promise<void> {
    if (!this.holdSeeks) { this.currentTime = at; return Promise.resolve(); }
    return new Promise(r => this.pendingSeeks.push({ at, resolve: () => { this.currentTime = at; r(); } }));
  }
  setPlaybackRate(r: number) { this.rate = r; }
  setActiveForLockScreen(active: boolean) { this.lockActive = active; }
  updateLockScreenMetadata() {}
  clearLockScreenControls() { this.lockActive = false; }
  remove() { this.removed = true; this.fns = []; }
  emit(s: Partial<Status> = {}) {
    const st: Status = { isLoaded: this.isLoaded, playing: this.playing, currentTime: this.currentTime, duration: this.duration, isBuffering: false, didJustFinish: false, ...s };
    this.fns.forEach(f => f(st));
  }
  /** The file finished loading: its first status. */
  loaded(duration: number) { this.isLoaded = true; this.duration = duration; this.emit(); }
}
export const audioModule = () => ({
  createAudioPlayer: () => { const p = new FakePlayer(); phone().players.push(p); return p; },
  setAudioModeAsync: async () => {},
});

// ---- the keychain (expo-secure-store) ----
const stall = (ms: number) => (ms ? new Promise(r => setTimeout(r, ms)) : Promise.resolve());

export const secureStoreModule = () => ({
  getItemAsync: async (k: string) => { await stall(phone().keychainStallMs); if (phone().keychainReadFail) throw new Error('keychain locked'); return phone().keychain.get(k) ?? null; },
  setItemAsync: async (k: string, v: string) => { phone().keychainWriteTries++; await stall(phone().keychainStallMs); if (phone().keychainWriteFail) throw new Error('keychain locked'); phone().keychain.set(k, v); },
});

// ---- the App Store (expo-iap) ----
export const iapModule = () => ({
  ErrorCode: { UserCancelled: 'user-cancelled', DeferredPayment: 'deferred-payment', Pending: 'pending' },
  initConnection: async () => { await stall(phone().iap.stallMs); return phone().iap.online; },
  getAvailablePurchases: async () => {
    await stall(phone().iap.stallMs);
    if (!phone().iap.online) throw new Error('offline');
    return phone().iap.owned ? [{ productId: SKU, purchaseState: 'purchased', ...(phone().iap.revoked ? { revocationDateIOS: 1 } : {}) }] : [];
  },
  finishTransaction: async () => {},
  restorePurchases: async () => { if (!phone().iap.online) throw new Error('offline'); },
  fetchProducts: async () => { phone().iap.fetches++; return [{ id: SKU, displayPrice: phone().iap.price }]; },
  /** A refusal reaches the app both ways, as on the phone: through the error listener and as this call failing. */
  requestPurchase: async () => {
    const { buying, onError } = phone().iap;
    if (buying === 'no answer') return new Promise<void>(() => {});
    if (buying) { onError?.(buying); throw Object.assign(new Error(buying.message), buying); }
  },
  purchaseUpdatedListener: (fn: (p: Record<string, unknown>) => unknown) => { phone().iap.onPurchase = fn; return { remove() { phone().iap.onPurchase = null; } }; },
  purchaseErrorListener: (fn: (e: { code: string; message: string }) => unknown) => { phone().iap.onError = fn; return { remove() { phone().iap.onError = null; } }; },
});

/** Lets every waiting promise step run. */
export async function flush(times = 10) { for (let i = 0; i < times; i++) await Promise.resolve(); }
