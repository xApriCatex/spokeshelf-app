// Shared between the phone (pro.native.ts) and the browser preview (pro.ts). Copied from Plainbill's unlock-common.ts.

export const SKU = 'spokeshelf.pro';

export type ProState = {
  /** 'waiting': an Ask to Buy request is with the family organiser. It never unlocks anything until Apple says it was bought. */
  status: 'checking' | 'free' | 'waiting' | 'owned';
  /** The local price from the App Store. Null until it answers: no price is ever made up. */
  price: string | null;
  /** 'failed' when the App Store could not be reached or did not offer the product. */
  product: 'loading' | 'ready' | 'failed';
  busy: boolean;
  error: string | null;
  cacheWarning?: boolean;
};

export type RestoreResult = 'restored' | 'none' | 'failed';

/** What Pro adds, in the words the paywall and every "needs Pro" message use. */
export const PRO_FEATURES = [
  'A speed remembered for each book, so a fast narrator and a slow one each play the way you like',
  'Skip buttons set to your own lengths, from 5 seconds to 90',
  'Three more colour themes: Night, Moss and Ember',
] as const;

/** What stays free for everyone, said on the Pro screen. */
export const FREE_FOREVER = [
  'Importing and listening to all your audiobooks, in the background and on the lock screen',
  'Chapters, from the file or one per file, and the place in every book kept',
  'Speed from half to double, with voices kept natural',
  'Sleep timer, including the end of the chapter',
  'Bookmarks with notes, without limit',
  'Library backup: your place in every book, and every bookmark, saved to a file for a new phone',
  'No ads, no account, no internet needed, ever',
] as const;

export const NEEDS_PRO = {
  bookSpeed: 'A speed for each book is part of Spokeshelf Pro. Changing the speed for every book stays free.',
  skips: 'Your own skip lengths are part of Spokeshelf Pro. Skipping back 15 and forward 30 seconds stays free.',
  theme: 'Colour themes are part of Spokeshelf Pro.',
} as const;

export const NO_STORE = "Couldn't reach the App Store. Check your connection and try again.";
/** Rule 43ht: said for every failure that isn't the connection, never Apple's raw text. */
export const BUY_FAILED = "The purchase didn't go through. Try again in a moment. If you have already paid, tap Restore purchase.";
/** Rule 42a: a copy of the app without the App Store part never unlocks; it says so instead. */
export const STORE_MISSING = "This copy of Spokeshelf can't reach the App Store, so Pro can't be bought or checked here. Everything free still works.";
export const CHECK_FAILED = "Couldn't check your Pro purchase on this phone just now. If you bought Pro, tap Restore purchase.";
export const WAITING = 'Waiting for approval. Pro unlocks as soon as the purchase is approved.';
