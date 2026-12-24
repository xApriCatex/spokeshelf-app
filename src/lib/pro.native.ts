// Spokeshelf Pro on the phone: one non-consumable purchase through Apple's own sheet (StoreKit 2). No account, no server.
// Assembled from Plainbill's unlock.native.ts (rules 40a-40d, 41b, 42w, 40z) with Dimroom's "store missing" message.
// The phone remembers the purchase in the keychain so Pro works offline from the first frame; StoreKit is the truth.
import type * as IAP from 'expo-iap';
import { File } from 'expo-file-system';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { support } from './paths.native';
import { BUY_FAILED, CHECK_FAILED, NO_STORE, type ProState, type RestoreResult, SKU, STORE_MISSING, WAITING } from './pro-common';
import { limited } from './limited';
import { readSecret, writeSecret } from './secret';
import { purchaseWords } from './error-words';
import { noteTrouble } from './rate';

export { FREE_FOREVER, NEEDS_PRO, PRO_FEATURES, type ProState, type RestoreResult, SKU } from './pro-common';

let iap: typeof IAP | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  iap = require('expo-iap');
} catch {}

const CACHE_KEY = 'pro';
// Rule 43fc: an App Store or file call that never answers counts as failed after this long, and its late answer is dropped.
const STORE_MS = 15_000;
const FILE_MS = 6000;
let state: ProState = { status: 'checking', price: null, product: 'loading', busy: false, error: null };
const listeners = new Set<() => void>();

function set(next: Partial<ProState>) {
  state = { ...state, ...next };
  if (state.status === 'waiting') state.error = WAITING;
  if (!state.busy && buyTimer) { clearTimeout(buyTimer); buyTimer = null; }
  listeners.forEach(l => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Called whenever Pro is bought, restored, found or lost (the player re-applies a saved speed). */
export const onProChange = subscribe;

export function usePro() {
  const s = useSyncExternalStore(subscribe, () => state, () => state);
  return { ...s, pro: s.status === 'owned' };
}

/** Tests only: the current state without React. */
export const _state = () => state;

/** Whether this phone has Pro right now. Only 'owned' counts: checking, waiting for approval or no store are all "not yet". */
export function isPro() {
  return state.status === 'owned';
}


function grant() {
  set({ status: 'owned', busy: !!restoring, error: null });
  return remember('1');
}

/** Apple answered "not owned" while Pro was on (a refund, a family share taken back): Pro locks, here and on restart. */
function revoke() {
  set({ status: 'free' });
  return remember('0');
}

// ---- the remembered answer, for an offline start ----
// The keychain survives reinstall. Application Support holds the current answer and a recovery copy for interrupted
// swaps. Every decision has a revision, and each storage destination serializes its writes. Startup picks the newest
// readable answer and a check retries any copy still behind.
const cacheFile = (backup = false) => new File(support(), backup ? 'pro-cache-backup' : 'pro-cache');
type Decision = { v: '0' | '1'; rev: number };
let latest: Decision | null = null;
let fileHas = 0; // revision each copy is known to hold
let keyHas = 0;
let backupHas = 0;
let lastRev = 0;
let copying: Promise<void> | null = null;
let moveInProgress: Promise<void> | null = null;
let tmpCount = 0;
let saveClock: ReturnType<typeof setTimeout> | null = null;
export const SAVE_FAILED = 'Pro could not be saved on this iPhone just now. It works while the App Store can be reached; Spokeshelf saves it again at the next check.';

const encode = (d: Decision) => `${d.v} ${d.rev}`;
function decode(text: string | null | undefined): Decision | null {
  const m = /^([01])(?: (\d+))?$/.exec((text ?? '').trim());
  const rev = m?.[2] ? Number(m[2]) : 0;
  return m && Number.isSafeInteger(rev) ? { v: m[1] as '0' | '1', rev } : null; // bare "0"/"1" predates revisions
}

function readCopy(file: File): Decision | null | undefined {
  try { return file.exists ? decode(file.textSync()) ?? undefined : null; }
  catch { return undefined; }
}

async function installCache(tmp: File | null, d: Decision) {
  const main = cacheFile(), backup = cacheFile(true);
  const previous = readCopy(main), spare = readCopy(backup);
  // A damaged copy is preserved even when the other one is damaged too. A refused move leaves it untouched.
  for (const [file, value] of [[main, previous], [backup, spare]] as const) {
    if (value === undefined && file.exists) {
      await file.move(new File(support(), `${file.name}.unreadable-${d.rev}-${++tmpCount}`));
    }
  }
  // Expo move with overwrite may remove the destination before moving. Keep another readable copy first.
  if (previous && (!spare || previous.rev > spare.rev)) {
    await main.copy(cacheFile(true), { overwrite: true });
    backupHas = previous.rev;
  }
  // If a newer decision arrived during preservation, leave both copies in place and let the next pass write it.
  if (latest !== d) return;
  if (tmp) {
    await tmp.move(cacheFile(), { overwrite: true });
    fileHas = d.rev;
  }
  if (latest === d && backupHas < d.rev) {
    await cacheFile().copy(cacheFile(true), { overwrite: true });
    backupHas = d.rev;
  }
}

async function writeFileCopy(d: Decision) {
  if (moveInProgress) return;
  const dir = support();
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const tmp = fileHas < d.rev ? new File(dir, `pro-cache-${d.rev}-${++tmpCount}.tmp`) : null;
  if (tmp && !(await limited(async () => { await tmp.write(encode(d)); return true; }, false, FILE_MS))) throw new Error('pro cache write timed out');
  if (latest !== d) return;
  const moving = installCache(tmp, d);
  moveInProgress = moving;
  void moving.then(
    () => { moveInProgress = null; if (latest !== d) void persist(); else updateSaveWarning(d); },
    () => { moveInProgress = null; },
  );
  if (!(await limited(async () => { await moving; return true; }, false, FILE_MS))) throw new Error('pro cache rename timed out');
}

function updateSaveWarning(d: Decision) {
  if (latest !== d) return;
  if (!unsaved()) {
    if (saveClock) clearTimeout(saveClock);
    saveClock = null;
    if (state.cacheWarning) set({ cacheWarning: false });
  }
  if (!hasSaved(d)) { if (d.v === '1') set({ error: SAVE_FAILED }); }
  else if (state.error === SAVE_FAILED) set({ error: null });
}

/** A bounded pass; the two independent stores can make progress even if one stops answering. */
async function writeCopies() {
  const d = latest;
  if (!d) return;
  await Promise.all([
    fileHas < d.rev || backupHas < d.rev ? writeFileCopy(d).catch(e => console.warn('pro cache file', e)) : undefined,
    keyHas < d.rev ? writeSecret(CACHE_KEY, encode(d)).then(ok => { if (ok) keyHas = d.rev; }) : undefined,
  ]);
  updateSaveWarning(d);
}

const hasSaved = (d: Decision) => fileHas >= d.rev || backupHas >= d.rev || keyHas >= d.rev;
const unsaved = () => !!latest && (fileHas < latest.rev || backupHas < latest.rev || keyHas < latest.rev);
/** Queues another try of whatever copy is behind. Resolves when that try is over. */
function persist(): Promise<void> {
  if (unsaved() && !saveClock && !state.cacheWarning) {
    saveClock = setTimeout(() => {
      saveClock = null;
      if (unsaved()) set({ cacheWarning: true });
    }, 3000);
    (saveClock as { unref?: () => void }).unref?.();
  }
  if (copying) return copying;
  const d = latest;
  copying = writeCopies().finally(() => {
    copying = null;
    if (latest !== d) return persist();
  });
  return copying;
}
export async function retryProSave() {
  if (copying) await copying;
  const retry = () => unsaved() ? persist() : Promise.resolve();
  if (!moveInProgress) return retry();
  // Keep the retry queued if the raw file move outlasted its wait. The UI is free while that move settles.
  const afterMove = moveInProgress.then(retry, retry);
  await limited(() => afterMove, undefined, FILE_MS);
}

/** Records a new decision; resolves once both copies were tried with it. */
function remember(v: '0' | '1'): Promise<void> {
  if (latest?.v === v) return unsaved() ? persist() : Promise.resolve();
  lastRev = Math.max(lastRev + 1, Date.now());
  latest = { v, rev: lastRev };
  return persist();
}

/** The remembered answer: the newer of the two copies; undefined if neither could be read. */
async function recall(): Promise<string | null | undefined> {
  const fromFile = readCopy(cacheFile());
  const backup = readCopy(cacheFile(true));
  const raw = await readSecret(CACHE_KEY);
  keyUnread = raw === undefined;
  const fromKey = decode(raw);
  const candidates = [fromFile, backup, fromKey].filter((d): d is Decision => !!d);
  const best = candidates.sort((a, b) => b.rev - a.rev || a.v.localeCompare(b.v))[0];
  if (best) lastRev = Math.max(lastRev, best.rev);
  // An unreadable file without a usable sibling may be the only copy of a refund.
  if (fromFile === undefined && !backup && best?.v !== '0') return undefined;
  if (best) {
    if (!latest) {
      // A copy that is missing or older is brought up to date (this also moves a pre-revision value to the new form).
      latest = { v: best.v, rev: best.rev || (lastRev = Math.max(lastRev + 1, Date.now())) };
      if (fromFile?.v === best.v) fileHas = fromFile.rev;
      if (backup?.v === best.v) backupHas = backup.rev;
      if (fromKey?.v === best.v) keyHas = fromKey.rev;
      if (unsaved()) void persist();
    }
    return best.v;
  }
  return raw === undefined || (raw !== null && !fromKey) || backup === undefined ? undefined : null;
}

/** Ask to Buy: the request is with the family organiser. Nothing unlocks until Apple reports the purchase itself. */
function waiting() {
  if (state.status === 'owned') return;
  // A newer fact than any check still in flight: an older "not owned" must not clear the wait and re-enable Buy (43fd).
  answered = ++issued;
  set({ status: 'waiting', busy: !!restoring, error: WAITING });
}

const isPending = (code: unknown) => !!iap && (code === iap.ErrorCode.DeferredPayment || code === iap.ErrorCode.Pending);

/** Rule 43cb: a record Apple marks as revoked (a refund, a family share taken back) is never a purchase. */
const revoked = (p: object) => (p as { revocationDateIOS?: number | null }).revocationDateIOS != null;

/** An empty list is an answer. Null means the store could not answer. */
let reported: IAP.Purchase | null = null;
const live = (p: IAP.Purchase) => p.productId === SKU && p.purchaseState !== 'pending' && !revoked(p);

// Only the matching refund or a successful account sync can disprove a live notice.
async function takenBack(p: IAP.Purchase, synced: boolean) {
  const kit = iap;
  if (!kit) return false;
  try {
    const all = await limited(async () => kit.getAvailablePurchases({ onlyIncludeActiveItemsIOS: false }), null, STORE_MS);
    if (!all || all.some(live)) return false;
    const mine = all.find(t => t.productId === SKU && t.id === p.id);
    return mine ? revoked(mine) : synced;
  } catch { return false; } // no answer is not a refund
}

async function owns(synced = false): Promise<IAP.Purchase[] | null> {
  const kit = iap;
  if (!kit) return null;
  const mine = reported;
  try {
    const list = await limited(() => kit.getAvailablePurchases({ onlyIncludeActiveItemsIOS: true }), null, STORE_MS);
    if (!list) return null; // StoreKit never answered: unknown, asked again later
    const active = list.filter(live);
    if (active.length || !mine || mine !== reported) return active;
    return await takenBack(mine, synced) ? [] : [mine];
  } catch {
    return null;
  }
}

// A question only supersedes an earlier one once it produces a usable answer. Purchase events are answers.
let issued = 0;
let answered = 0;
// Questions still waiting on the App Store. A "not owned" from an older question never counts while a newer one is still
// asking (as in 1.0; APP-CHECKLIST 41b, 43gm): if that one then gets no answer, the remembered purchase stands.
const asking = new Set<number>();
const newerAsking = (ask: number) => [...asking].some(q => q > ask);
async function ownsFor(ask: number, synced: boolean): Promise<IAP.Purchase[] | null> {
  asking.add(ask);
  try { return await owns(synced); } finally { asking.delete(ask); }
}

async function grantAndFinish(purchases: IAP.Purchase[]) {
  const save = grant();
  const decision = latest;
  await save;
  if (!decision || latest !== decision || !hasSaved(decision)) return;
  const kit = iap;
  // Finished in the background: a stalled finishTransaction never holds up Restore once Pro is saved (Codex 1.0.1).
  if (kit) void (async () => {
    for (const purchase of purchases) {
      try { await kit.finishTransaction({ purchase, isConsumable: false }); } catch { /* the store hands it over again */ }
    }
  })();
}

function rememberNotOwned() {
  reported = null;
  // 43gm (as in 1.0): a keychain that could not be read is not overwritten with "not owned": it may hold the purchase, and
  // a newer "0" would outrank it at every later offline launch. Free is shown; it is recorded once the keychain reads.
  // The same while the keychain read failed even though another copy answered: it may hold a newer purchase. The answer
  // is noted, so a purchase that turns up when it reads unlocks again until Apple is asked (Codex 1.0.1).
  const unread = keyUnread || keychainFailed;
  unrecordedNo = unread ? answered : 0;
  const possiblyOwned = latest?.v === '1';
  if (state.status === 'owned') { if (unread) return void set({ status: 'free' }); return revoke(); }
  if (state.status !== 'free') set({ status: 'free', error: null });
  if (possiblyOwned && !unread) return remember('0');
}
// The keychain could not be read at the last try (it timed out or refused), even if another copy answered.
let keyUnread = false;
// The "not owned" answer that was shown but not recorded because a copy could not be read (0: none).
let unrecordedNo = 0;
// Rule 40b: the keychain could not be read at launch, so "nothing remembered" is not known to be true.
let keychainFailed = false;
// Rule 42a: the store module loaded but its native half refused the first call (the listeners). That is a build without
// the App Store part, so it never unlocks, not even from a remembered purchase. A store that is merely offline is not this.
let nativeBroken = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

export async function refresh() {
  const ask = ++issued;
  asking.add(ask);
  try { await check(ask); } finally { asking.delete(ask); }
}

async function check(ask: number) {
  const before = answered;
  if (unsaved()) void persist();
  // Rule 40b: a keychain that couldn't be read at launch is asked again on every check, not only at startup.
  if (keychainFailed || keyUnread) {
    const hadDecision = latest !== null;
    const cached = await recall();
    if (cached !== undefined && before === answered) {
      keychainFailed = false;
      if (state.error === CHECK_FAILED) set({ error: null }); // rule 43ch: its cause is gone
      // 43gm: a purchase that turns up once the keychain reads unlocks again, even after a "not owned" that could not be
      // recorded, only if there was no readable decision at all. A known stale copy never undoes a refund.
      const late = !!answered && answered === unrecordedNo && !keyUnread && !hadDecision;
      if (cached === '1' && (!answered || late) && iap && !nativeBroken && state.status !== 'owned') set({ status: 'owned' });
    }
  }
  if (!(await connect())) {
    if (state.status === 'checking') set({ status: 'free' });
    if (!iap || nativeBroken) {
      // Only this phone's view changes: the remembered purchase stays in the keychain for a proper build.
      if (state.status === 'owned') set({ status: 'free' });
      set({ error: STORE_MISSING });
    }
    else {
      if (keychainFailed && state.status !== 'owned') set({ error: CHECK_FAILED });
      // Rule 40z: the store was out of reach (no signal); ask again in a minute while the app stays open.
      retrySoon();
    }
    return;
  }
  const list = await owns();
  if (list === null) {
    // Rule 40z/40b/43fc: connected, but no answer (or none in time). Ask again in a minute even when a newer check
    // overtook this one, so a paid user is never left locked for the session because every check ran out of time.
    retrySoon();
    if (state.status === 'checking') set({ status: 'free', error: keychainFailed ? CHECK_FAILED : state.error });
    return;
  }
  // Rule 41b: an answer to an older question never overrules a newer one, a "yes" no more than a "no".
  if (ask < answered) return;
  if (!list.length && (newerAsking(ask) || state.status === 'waiting')) return;
  answered = ask;
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  if (state.error === CHECK_FAILED) set({ error: null }); // rule 43ch: Apple answered, so the purchase was checked
  if (list.length) return void grantAndFinish(list);
  void rememberNotOwned();
}

function retrySoon() {
  if (!retryTimer) retryTimer = setTimeout(() => { retryTimer = null; void refresh(); }, 60_000);
}

// One shared connection attempt: buy, restore and the price all wait for it. A failed attempt can be retried.
let connecting: Promise<boolean> | null = null;
let listening = false;
let buyRun = 0;
let openBuys = 0;
let crossed = false;
let gaveUp = false;
export const BUY_MS = 60_000;
/** A purchase that didn't go through (the person's own Cancel is not a failure): nobody is asked for a rating on the back of it (41r). */
function buyFailed(error: string | null) {
  noteTrouble();
  set({ busy: false, error });
}
let buyTimer: ReturnType<typeof setTimeout> | null = null;
function armBuyTimer() {
  if (buyTimer) clearTimeout(buyTimer);
  const run = buyRun;
  buyTimer = setTimeout(() => {
    if (run !== buyRun || !state.busy || restoring || AppState.currentState !== 'active') return;
    buyRun++;
    gaveUp = true;
    buyFailed(null);
    void refresh();
  }, BUY_MS);
  (buyTimer as { unref?: () => void }).unref?.();
}

/** Registers the store listeners once. False when the store module refused them (its native half is missing). */
function listen(kit: typeof IAP): boolean {
  if (listening) return true;
  // Rule 42w: if the second listener fails after the first took, the first is taken back, so each retry starts clean
  // instead of adding another purchase listener (one purchase would then be handled twice).
  let bought: { remove(): void } | undefined;
  try {
    bought = kit.purchaseUpdatedListener(async p => {
      if (p.productId !== SKU) return;
      if (p.purchaseState === 'pending') return waiting();
      if (revoked(p)) {
        if (reported?.id === p.id) reported = null;
        answered = ++issued;
        return refresh();
      }
      reported = p;
      const event = answered = ++issued;
      const save = grantAndFinish([p]);
      if (await takenBack(p, false) && answered === event) {
        reported = null;
        await revoke();
      }
      await save;
    });
    kit.purchaseErrorListener(e => {
      if (isPending(e.code)) return waiting();
      if (isPro() || crossed || restoring || !state.busy) return;
      if (e.code === kit.ErrorCode.UserCancelled) set({ busy: false, error: null });
      else buyFailed(purchaseWords(e, NO_STORE, BUY_FAILED));
    });
  } catch {
    try {
      bought?.remove();
    } catch {}
    nativeBroken = true;
    return false;
  }
  listening = true;
  // Rule 40z: a purchase approved, refunded or restored elsewhere shows when the app comes back to the front.
  AppState.addEventListener('change', s => {
    if (s === 'active') { void refresh(); void loadPrice(); restoreBackOnScreen(); if (state.busy && !restoring) armBuyTimer(); } // the price too: Apple's can change while the app sleeps
  });
  return true;
}

function connect(): Promise<boolean> {
  const kit = iap;
  if (!kit) return Promise.resolve(false);
  if (!connecting) {
    const attempt = (async () => {
      try {
        // A store that refuses its listeners counts as no store (never a connection that stays broken for good).
        return listen(kit) && (await limited(() => kit.initConnection(), false, STORE_MS)) !== false;
      } catch {
        return false;
      }
    })();
    connecting = attempt;
    // A failed connection is not remembered: the next tap tries again. Forgotten only once it is stored, since a
    // failure with nothing to wait for finishes before the line above runs.
    void attempt.then(ok => {
      if (!ok && connecting === attempt) connecting = null;
    });
  }
  return connecting;
}

let startedOnce = false;
export async function startPro() {
  if (startedOnce) return;
  startedOnce = true;
  // The remembered answer only fills the gap before the first check; anything newer wins.
  const cached = await recall();
  keychainFailed = cached === undefined;
  // Rule 42a: a copy of the app built without the App Store part never unlocks, not even from a remembered purchase.
  if (cached === '1' && !answered && iap) set({ status: 'owned' });
  await refresh();
  await loadPrice();
}

/**
 * The price from the App Store, asked again every time the paywall opens and the app comes back, so a price Apple
 * changed is never shown stale. Only the newest answer counts.
 */
let priceAsk = 0;
export async function loadPrice() {
  const ask = ++priceAsk;
  set({ price: null, product: 'loading' });
  const failed = () => { if (ask === priceAsk) set({ price: null, product: 'failed' }); };
  if (!(await connect()) || !iap) return failed();
  try {
    const kit = iap;
    // Rule 43fc: a price lookup that never answers ends in the retry button, never "getting the price" for good.
    const found = await limited<unknown>(() => kit.fetchProducts({ skus: [SKU], type: 'in-app' }), 'late' as const, STORE_MS);
    if (ask !== priceAsk) return;
    if (found === 'late') return failed();
    const p = ((found ?? []) as { id: string; displayPrice: string }[]).find(f => f.id === SKU);
    if (p?.displayPrice) set({ price: p.displayPrice, product: 'ready' });
    else failed();
  } catch {
    failed();
  }
}

export async function buy() {
  if (state.busy || state.status === 'owned' || state.status === 'waiting') return;
  if (state.product === 'failed') { await loadPrice(); return; }
  if (!state.price || state.product !== 'ready') return;
  const ask = priceAsk;
  const run = ++buyRun;
  // An untagged listener error can belong to any previous request, even after its promise settled.
  crossed = gaveUp || openBuys > 0;
  set({ busy: true, error: null });
  armBuyTimer();
  if (!(await connect()) || !iap) {
    if (run === buyRun && state.busy) buyFailed(iap && !nativeBroken ? NO_STORE : STORE_MISSING);
    return;
  }
  if (run !== buyRun || !state.busy) return;
  if (ask !== priceAsk) { set({ busy: false }); return; }
  try {
    openBuys++;
    await iap.requestPurchase({ request: { apple: { sku: SKU } }, type: 'in-app' });
  } catch (e) {
    // Usually also reported by purchaseErrorListener; handled here too so a failure is never silent.
    const err = e as { code?: string; message?: string };
    if (isPending(err?.code)) return waiting();
    gaveUp = true; // a duplicate listener error may still arrive after this rejection
    if (!isPro() && run === buyRun && state.busy) {
      if (err?.code === iap.ErrorCode.UserCancelled) set({ busy: false, error: null });
      else buyFailed(purchaseWords(err, NO_STORE, BUY_FAILED));
    }
  } finally { openBuys--; }
}

/** Restore: asks Apple to sync this account's purchases, then checks again. */
let restoring: Promise<RestoreResult> | null = null;
// Apple's sign-in sheet inside a Restore has no time limit (the person is answering it). But a Restore still running
// this long with the app on screen (counted from the tap, or from the app coming back to the front after the sheet)
// is stuck: the sync or the lookup after the sign-in never answered. It is dropped, the buttons work again, and a new
// tap makes a fresh call. Anything the dropped one answers later is ignored (43fc/43fd; copied from Cratebox).
export const RESTORE_MS = 60_000;
let restoreRun = 0;
let restoreClock = 0;
let restoreTimer: ReturnType<typeof setTimeout> | null = null;
let dropRestore: (() => void) | null = null;
function armRestoreTimer() {
  if (restoreTimer) clearTimeout(restoreTimer);
  restoreClock = Date.now();
  restoreTimer = setTimeout(giveUpStuckRestore, RESTORE_MS);
  (restoreTimer as { unref?: () => void }).unref?.();
}
function restoreBackOnScreen() {
  if (restoring) armRestoreTimer();
}
function giveUpStuckRestore() {
  restoreTimer = null;
  // Off screen (Apple's sheet is up, or the app is in the background): the next return to the front starts the clock again.
  if (!restoring || AppState.currentState !== 'active' || Date.now() - restoreClock < RESTORE_MS) return;
  restoreRun++;
  restoring = null;
  for (const q of restoreAsks) asking.delete(q);
  restoreAsks.clear();
  dropRestore?.();
  dropRestore = null;
  set({ busy: false });
  retrySoon(); // the purchase is still asked about, so a paid user is not left locked
}

export function restore(): Promise<RestoreResult> {
  // A second tap while the first is still asking Apple gets the same answer, never a false "none found".
  if (restoring) return restoring;
  buyRun++;
  if (buyTimer) { clearTimeout(buyTimer); buyTimer = null; }
  const run = ++restoreRun;
  const wasPro = isPro();
  const dropped = new Promise<RestoreResult>(res => { dropRestore = () => res(found(wasPro)); });
  const p = Promise.race([doRestore(() => run !== restoreRun, wasPro), dropped]).finally(() => {
    if (restoreRun !== run) return;
    if (restoreTimer) clearTimeout(restoreTimer);
    restoreTimer = null;
    restoring = null;
    dropRestore = null;
  });
  restoring = p;
  armRestoreTimer();
  return p;
}

/** No answer from Apple: "found" only if Pro came on during this Restore (a purchase landed meanwhile). Pro that was
 * already on proves nothing about this Apple account, so it is "couldn't check". */
function found(wasPro: boolean): RestoreResult {
  return isPro() && !wasPro ? 'restored' : 'failed';
}

async function doRestore(dropped: () => boolean, wasPro: boolean): Promise<RestoreResult> {
  set({ busy: true, error: null });
  // Registered before the sync, so an older check's "not owned" cannot land while Apple is still syncing (41b, 43gm).
  const first = ++issued;
  asking.add(first);
  restoreAsks.add(first);
  try {
    let ask = first;
    if (!(await connect()) || !iap) {
      if (!iap || nativeBroken) set({ error: STORE_MISSING });
      return 'failed';
    }
    // Sync can establish an account change only for purchases already reported when it began.
    const beforeSync = reported;
    let synced = true;
    try {
      await iap.restorePurchases();
    } catch {
      synced = false;
    }
    if (dropped()) return 'failed'; // given up on while it waited: a newer Restore or check decides
    let list = await ownsFor(ask, synced && beforeSync === reported);
    // Dropped while the lookup waited: it must not ask again either, since each new question would overrule a newer
    // check's answer (a paying user's "owned" thrown away).
    if (dropped()) return 'failed';
    // Rule 41b, as refresh: a newer check or purchase started while this one waited, so this answer may be stale (an
    // "owned" from before a refund). Ask Apple again; only an answer nothing has overtaken changes access or the message.
    // A re-ask that gets no answer leaves access as it is and asks again soon: the earlier answer was overtaken (a
    // purchase, an Ask to Buy wait or a newer check's "owned" may have landed meanwhile), so it never decides alone.
    for (let i = 0; i < 2 && ask < answered; i++) {
      if (dropped()) return 'failed';
      ask = ++issued;
      list = await ownsFor(ask, synced && beforeSync === reported);
    }
    if (dropped()) return 'failed';
    if (list === null) retrySoon(); // no answer in time: ask again in a minute
    if (ask < answered || list === null) return found(wasPro);
    if (list.length) {
      answered = ask;
      // Restore waits for the purchase to be saved, so a restart straight after keeps Pro.
      await grantAndFinish(list);
      return isPro() ? 'restored' : 'none';
    }
    if ((synced || reported) && !newerAsking(ask)) {
      answered = ask;
      // Apple answered "not owned": Pro goes (a refund, saved before the answer so a restart cannot bring it back), and
      // a declined Ask to Buy wait ends. "None found" never keeps Pro switched on.
      await rememberNotOwned();
      return isPro() ? 'restored' : synced ? 'none' : 'failed'; // a purchase approved while the refund was saving
    }
    return found(wasPro);
  } finally {
    asking.delete(first);
    restoreAsks.delete(first);
    if (!dropped()) set({ busy: false });
  }
}
// Restore questions still out; a Restore given up on drops its question, so it never blocks later answers.
const restoreAsks = new Set<number>();

export function clearError() {
  set({ error: null });
}
