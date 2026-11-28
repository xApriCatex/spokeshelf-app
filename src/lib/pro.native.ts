// Spokeshelf Pro on the phone: one non-consumable purchase through Apple's own sheet (StoreKit 2). No account, no server.
// Assembled from Plainbill's unlock.native.ts (rules 40a-40d, 41b, 42w, 40z) with Dimroom's "store missing" message.
// The phone remembers the purchase in the keychain so Pro works offline from the first frame; StoreKit is the truth.
import type * as IAP from 'expo-iap';
import { File } from 'expo-file-system';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { support } from './paths.native';
import { CHECK_FAILED, NO_STORE, type ProState, type RestoreResult, SKU, STORE_MISSING, WAITING } from './pro-common';
import { limited } from './limited';
import { readSecret, writeSecret } from './secret';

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
  changes++;
  set({ status: 'owned', busy: false, error: null });
  return remember('1');
}

/** Apple answered "not owned" while Pro was on (a refund, a family share taken back): Pro locks, here and on restart. */
function revoke() {
  changes++;
  set({ status: 'free' });
  return remember('0');
}

// ---- the remembered answer, for an offline start ----
// Kept twice: in the keychain (it outlives a reinstall) and in a small file in Application Support, written whole
// (a temporary file, then renamed). Every decision carries a revision that only goes up, and the start reads the newest
// copy, so one copy that failed to save can never bring back an older answer (a refund undone, a purchase lost).
// All writes go through one queue in decision order and always write the newest decision, so an older write can never
// finish after a newer one. A copy that failed is tried again at every check until it holds the newest decision.
const cacheFile = () => new File(support(), 'pro-cache');
type Decision = { v: '0' | '1'; rev: number };
let latest: Decision | null = null;
let fileHas = 0; // revision each copy is known to hold
let keyHas = 0;
let lastRev = 0;
let queue: Promise<void> = Promise.resolve();
let tmpCount = 0;
export const SAVE_FAILED = 'Pro could not be saved on this iPhone just now. It works while the App Store can be reached; Spokeshelf saves it again at the next check.';

const encode = (d: Decision) => `${d.v} ${d.rev}`;
function decode(text: string | null | undefined): Decision | null {
  const m = /^([01])(?: (\d+))?$/.exec((text ?? '').trim());
  return m ? { v: m[1] as '0' | '1', rev: m[2] ? Number(m[2]) : 0 } : null; // a bare "0"/"1" is from before revisions
}

/** Writes the newest decision to every copy that does not hold it yet. Runs only inside the queue. */
async function writeCopies() {
  const d = latest;
  if (!d) return;
  if (fileHas < d.rev) {
    try {
      const dir = support();
      if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
      const tmp = new File(dir, `pro-cache-${d.rev}-${++tmpCount}.tmp`);
      if (!(await limited(async () => { await tmp.write(encode(d)); return true; }, false, FILE_MS))) throw new Error('pro cache write timed out');
      // The rename gets its own limit too, so a stalled one never holds the keychain copy or later saves. If it lands
      // late it can only put an older revision in place, and the start reads the newer of the two copies.
      if (!(await limited(async () => { await tmp.move(cacheFile(), { overwrite: true }); return true; }, false, FILE_MS))) throw new Error('pro cache rename timed out');
      fileHas = d.rev;
    } catch (e) { console.warn('pro cache file', e); }
  }
  if (keyHas < d.rev && (await writeSecret(CACHE_KEY, encode(d)))) keyHas = d.rev;
  if (latest !== d) return;
  if (fileHas < d.rev && keyHas < d.rev) { if (d.v === '1') set({ error: SAVE_FAILED }); }
  else if (state.error === SAVE_FAILED) set({ error: null });
}

const unsaved = () => !!latest && (fileHas < latest.rev || keyHas < latest.rev);
/** Queues another try of whatever copy is behind. Resolves when that try is over. */
function persist(): Promise<void> {
  queue = queue.then(writeCopies, writeCopies);
  return queue;
}

/** Records a new decision; resolves once both copies were tried with it. */
function remember(v: '0' | '1'): Promise<void> {
  lastRev = Math.max(lastRev + 1, Date.now());
  latest = { v, rev: lastRev };
  return persist();
}

/** The remembered answer: the newer of the two copies; undefined if neither could be read. */
async function recall(): Promise<string | null | undefined> {
  let fromFile: Decision | null = null;
  // Rule 43ci: the file is the authority. One that is there but can't be read or makes no sense (torn, damaged) is
  // unknown, never a reason to trust the keychain's copy, which may be older (a refund it failed to save). The keychain
  // stands in only when there is no file at all (a reinstall). Unknown keeps Pro locked until the App Store answers.
  try {
    const f = cacheFile();
    if (f.exists) { fromFile = decode(f.textSync()); if (!fromFile) { console.warn('pro cache file unreadable'); return undefined; } }
  } catch (e) { console.warn('pro cache file', e); return undefined; }
  const raw = await readSecret(CACHE_KEY);
  const fromKey = decode(raw);
  if (fromFile) fileHas = Math.max(fileHas, fromFile.rev);
  if (fromKey) keyHas = Math.max(keyHas, fromKey.rev);
  const best = [fromFile, fromKey].filter((d): d is Decision => !!d).sort((a, b) => b.rev - a.rev)[0];
  if (best) {
    lastRev = Math.max(lastRev, best.rev);
    if (!latest) {
      // A copy that is missing or older is brought up to date (this also moves a pre-revision value to the new form).
      latest = { v: best.v, rev: best.rev || ++lastRev };
      if (fileHas < latest.rev || keyHas < latest.rev) void persist();
    }
    return best.v;
  }
  return raw === undefined ? undefined : null;
}

/** Ask to Buy: the request is with the family organiser. Nothing unlocks until Apple reports the purchase itself. */
function waiting() {
  if (state.status === 'owned') return;
  // A newer fact than any check still in flight: an older "not owned" must not clear the wait and re-enable Buy (43fd).
  changes++;
  set({ status: 'waiting', busy: false, error: WAITING });
}

const isPending = (code: unknown) => !!iap && (code === iap.ErrorCode.DeferredPayment || code === iap.ErrorCode.Pending);

/** Rule 43cb: a record Apple marks as revoked (a refund, a family share taken back) is never a purchase. */
const revoked = (p: object) => (p as { revocationDateIOS?: number | null }).revocationDateIOS != null;

/** Asks StoreKit whether this Apple account owns Pro. True/false, or null when StoreKit could not answer. */
async function owns(): Promise<boolean | null> {
  const kit = iap;
  if (!kit) return null;
  try {
    const list = await limited(() => kit.getAvailablePurchases({ onlyIncludeActiveItemsIOS: true }), null, STORE_MS);
    if (!list) return null; // StoreKit never answered: unknown, asked again later
    const owned = list
      .filter(p => p.productId === SKU && p.purchaseState !== 'pending' && !revoked(p));
    // A purchase whose finish failed earlier is finished here; finishing one twice is harmless.
    for (const p of owned) void kit.finishTransaction({ purchase: p, isConsumable: false }).catch(() => undefined);
    return owned.length > 0;
  } catch {
    return null;
  }
}

// Bumped by every paid-access change and every new check (purchase, restore, refresh). An "owned" answer from any
// check always counts: StoreKit saying the account owns it is never wrong in that direction. A "not owned" answer
// (how a refund or revoked family share shows) counts only if nothing changed since that check started, so a late
// or overlapping "not owned" never undoes a newer "owned" (APP-CHECKLIST rule 41b).
let changes = 0;
// Rule 40b: the keychain could not be read at launch, so "nothing remembered" is not known to be true.
let keychainFailed = false;
// Rule 42a: the store module loaded but its native half refused the first call (the listeners). That is a build without
// the App Store part, so it never unlocks, not even from a remembered purchase. A store that is merely offline is not this.
let nativeBroken = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

export async function refresh() {
  const seen = ++changes;
  if (unsaved()) void persist();
  // Rule 40b: a keychain that couldn't be read at launch is asked again on every check, not only at startup.
  if (keychainFailed) {
    const cached = await recall();
    if (cached !== undefined) {
      keychainFailed = false;
      if (state.error === CHECK_FAILED) set({ error: null }); // rule 43ch: its cause is gone
      if (cached === '1' && seen === changes && iap && !nativeBroken && state.status !== 'owned') set({ status: 'owned' });
    }
  }
  // A question that gets no answer is taken back, so it never overtakes an older question that did get one.
  const unasked = () => { if (changes === seen) changes--; };
  if (!(await connect())) {
    unasked();
    if (state.status === 'checking') set({ status: 'free' });
    if (!iap || nativeBroken) {
      // Only this phone's view changes: the remembered purchase stays in the keychain for a proper build.
      if (state.status === 'owned') { changes++; set({ status: 'free' }); }
      set({ error: STORE_MISSING });
    }
    else {
      if (keychainFailed && state.status !== 'owned') set({ error: CHECK_FAILED });
      // Rule 40z: the store was out of reach (no signal); ask again in a minute while the app stays open.
      retrySoon();
    }
    return;
  }
  const yes = await owns();
  if (yes === null) {
    // Rule 40z/40b/43fc: connected, but no answer (or none in time). Ask again in a minute even when a newer check
    // overtook this one, so a paid user is never left locked for the session because every check ran out of time.
    unasked();
    retrySoon();
    if (state.status === 'checking') set({ status: 'free', error: keychainFailed ? CHECK_FAILED : state.error });
    return;
  }
  // Rule 41b: an answer to an older question never overrules a newer one, a "yes" no more than a "no".
  if (seen !== changes) return;
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  if (state.error === CHECK_FAILED) set({ error: null }); // rule 43ch: Apple answered, so the purchase was checked
  if (yes) return void grant();
  // Ask to Buy declined (or left to lapse): Apple answered "not owned", so the wait is over and Buy works again.
  if (yes === false && state.status === 'waiting') return set({ status: 'free', error: null });
  if (yes === false && state.status === 'owned') {
    // A refund or revoked family share removes it from the list: only then do we lock again.
    void revoke();
  } else if (state.status === 'checking') set({ status: 'free' });
}

function retrySoon() {
  if (!retryTimer) retryTimer = setTimeout(() => { retryTimer = null; void refresh(); }, 60_000);
}

// One shared connection attempt: buy, restore and the price all wait for it. A failed attempt can be retried.
let connecting: Promise<boolean> | null = null;
let listening = false;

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
      if (revoked(p)) return void refresh(); // a refund delivered live: ask Apple what is owned now, never unlock
      void grant();
      try {
        await kit.finishTransaction({ purchase: p, isConsumable: false });
      } catch {}
    });
    kit.purchaseErrorListener(e => {
      if (isPending(e.code)) return waiting();
      set({ busy: false, error: e.code === kit.ErrorCode.UserCancelled ? null : e.message || NO_STORE });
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
    if (s === 'active') { void refresh(); void loadPrice(); restoreBackOnScreen(); } // the price too: Apple's can change while the app sleeps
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
  const seen = changes;
  // The remembered answer only fills the gap before the first check; anything newer wins.
  const cached = await recall();
  keychainFailed = cached === undefined;
  // Rule 42a: a copy of the app built without the App Store part never unlocks, not even from a remembered purchase.
  if (cached === '1' && seen === changes && iap) set({ status: 'owned' });
  await refresh();
  await loadPrice();
}

/**
 * The price from the App Store, asked again every time the paywall opens and the app comes back, so a price Apple
 * changed is never shown stale. The last price stays on screen while asking; only the newest answer counts.
 */
let priceAsk = 0;
export async function loadPrice() {
  const ask = ++priceAsk;
  if (!state.price) set({ product: 'loading' });
  const failed = () => { if (ask === priceAsk && !state.price) set({ product: 'failed' }); };
  if (!(await connect()) || !iap) return failed();
  try {
    const kit = iap;
    // Rule 43fc: a price lookup that never answers ends in the retry button, never "getting the price" for good.
    const found = await limited<unknown>(() => kit.fetchProducts({ skus: [SKU], type: 'in-app' }), 'late' as const, STORE_MS);
    if (ask !== priceAsk) return;
    if (found === 'late') return failed();
    const p = ((found ?? []) as { id: string; displayPrice: string }[]).find(f => f.id === SKU);
    set(p ? { price: p.displayPrice, product: 'ready' } : { price: null, product: 'failed' });
  } catch {
    failed();
  }
}

export async function buy() {
  if (state.busy) return;
  set({ busy: true, error: null });
  if (!(await connect()) || !iap) {
    set({ busy: false, error: iap && !nativeBroken ? NO_STORE : STORE_MISSING });
    return;
  }
  try {
    await iap.requestPurchase({ request: { apple: { sku: SKU } }, type: 'in-app' });
  } catch (e) {
    // Usually also reported by purchaseErrorListener; handled here too so a failure is never silent.
    const err = e as { code?: string; message?: string };
    if (isPending(err?.code)) return waiting();
    if (state.status !== 'owned') {
      set({ busy: false, error: err?.code === iap.ErrorCode.UserCancelled ? null : err?.message || NO_STORE });
    }
  }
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
  dropRestore?.();
  dropRestore = null;
  set({ busy: false });
  retrySoon(); // the purchase is still asked about, so a paid user is not left locked
}

export function restore(): Promise<RestoreResult> {
  // A second tap while the first is still asking Apple gets the same answer, never a false "none found".
  if (restoring) return restoring;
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
  try {
    let seen = ++changes;
    if (!(await connect()) || !iap) {
      if (!iap || nativeBroken) set({ error: STORE_MISSING });
      return 'failed';
    }
    let synced = true;
    try {
      await iap.restorePurchases();
    } catch {
      synced = false;
    }
    if (dropped()) return 'failed'; // given up on while it waited: a newer Restore or check decides
    let yes = await owns();
    // Dropped while the lookup waited: it must not ask again either, since each new question would overrule a newer
    // check's answer (a paying user's "owned" thrown away).
    if (dropped()) return 'failed';
    // Rule 41b, as refresh: a newer check or purchase started while this one waited, so this answer may be stale (an
    // "owned" from before a refund). Ask Apple again; only an answer nothing has overtaken changes access or the message.
    // A re-ask that gets no answer leaves access as it is and asks again soon: the earlier answer was overtaken (a
    // purchase, an Ask to Buy wait or a newer check's "owned" may have landed meanwhile), so it never decides alone.
    for (let i = 0; i < 2 && seen !== changes; i++) {
      if (dropped()) return 'failed';
      seen = ++changes;
      const again = await owns();
      yes = again;
    }
    if (dropped()) return 'failed';
    if (yes === null) retrySoon(); // no answer in time: asked again in a minute, so a paid user is not left locked
    if (seen !== changes) return found(wasPro);
    if (yes) {
      // Restore waits for the purchase to be saved, so a restart straight after keeps Pro.
      await grant();
      return 'restored';
    }
    if (yes === false && synced) {
      // Apple answered "not owned": Pro goes (a refund, saved before the answer so a restart cannot bring it back), and
      // a declined Ask to Buy wait ends. "None found" never keeps Pro switched on.
      if (state.status === 'owned') await revoke();
      else if (state.status === 'waiting') set({ status: 'free', error: null });
      return isPro() ? 'restored' : 'none'; // a purchase approved while the refund was saving
    }
    return found(wasPro);
  } finally {
    if (!dropped()) set({ busy: false });
  }
}

export function clearError() {
  set({ error: null });
}
