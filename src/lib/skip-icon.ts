// The symbol on a skip button.
import type { SFSymbol } from 'expo-symbols';

import { SKIPS } from './model';

/** Apple draws the skip arrows with the seconds inside, for exactly the lengths in SKIPS (test: icons.test.ts). */
export const skipIcon = (dir: 'back' | 'forward', seconds: number): SFSymbol => {
  const s = SKIPS.find(x => x === seconds);
  if (dir === 'back') return s ? `gobackward.${s}` : 'gobackward';
  return s ? `goforward.${s}` : 'goforward';
};
