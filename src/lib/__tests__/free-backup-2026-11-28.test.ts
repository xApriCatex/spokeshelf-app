// Owner decision 2026-11-28 (UX review): saving a library backup is free, not Pro. Every place that names what Pro
// adds must agree, or the app, the store and the help site would promise different things.
import { readFileSync } from 'fs';
import { join } from 'path';

import { FREE_FOREVER, NEEDS_PRO, PRO_FEATURES } from '../pro-common';
import { kindOf } from '../formats';
import { DEFAULT_SETTINGS, needsPro, ownSpeedActive, SKIPS, SPEED_MAX, SPEED_MIN, themeInUse } from '../model';

const root = join(__dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

test('the Pro screen lists backup as free, never as Pro', () => {
  expect(PRO_FEATURES.some(f => /backup/i.test(f))).toBe(false);
  expect(FREE_FOREVER.some(f => /backup/i.test(f))).toBe(true);
  expect(Object.keys(NEEDS_PRO)).not.toContain('backup');
});

test('Settings saves a backup without asking for Pro', () => {
  const s = read('src/app/settings.tsx');
  const save = s.slice(s.indexOf('const saveBackup'), s.indexOf('const restore'));
  expect(save).not.toMatch(/pro|isPro/i);
});

test('the store listing and help site no longer sell backup as Pro', () => {
  const listing = read('../spokeshelf-store/listing.json');
  expect(listing).not.toMatch(/saving a library backup/i);
  const L = JSON.parse(listing);
  for (const d of [L.description, L.locales['en-GB'].description]) {
    const pro = d.slice(d.indexOf('SPOKESHELF PRO'));
    expect(pro).not.toMatch(/backup/i);
  }
  const site = read('../spokeshelf-site/index.html');
  expect(site).not.toMatch(/saving a library backup|backup in Settings on the old phone \(Pro\)/i);
});

test('the local listing and paywall describe the same free and paid modes as the app', () => {
  const listing = JSON.parse(read('../spokeshelf-store/listing.json'));
  const pro = PRO_FEATURES.join('\n');
  const free = FREE_FOREVER.join('\n');
  for (const copy of [listing.description, listing.locales['en-GB'].description]) {
    const [freeListing, paidListing] = copy.split('SPOKESHELF PRO');
    expect(freeListing).toContain(`back ${DEFAULT_SETTINGS.skipBack} seconds and forward ${DEFAULT_SETTINGS.skipForward}`);
    expect(freeListing).toMatch(/Bookmarks with notes, without limit/);
    expect(freeListing).toMatch(/Library backup/);
    for (const text of [pro, paidListing]) {
      expect(text).toMatch(/speed remembered for each book/);
      expect(text).toContain(`from ${SKIPS[0]} seconds to ${SKIPS[SKIPS.length - 1]}`);
      expect(text).toMatch(/Night, Moss and Ember/);
    }
    expect(freeListing).toMatch(/half to double/);
    expect(freeListing).toMatch(/end of the chapter/);
  }
  expect(free).toMatch(/half to double/);
  expect(free).toMatch(/Bookmarks with notes, without limit/);
  expect(free).toMatch(/end of the chapter/);
  expect([SPEED_MIN, SPEED_MAX]).toEqual([0.5, 2]);
  expect(ownSpeedActive('part', { bookSpeed: { part: 1.5 } }, false)).toBe(false);
  expect(ownSpeedActive('part', { bookSpeed: { part: 1.5 } }, true)).toBe(true);
  for (const theme of ['night', 'moss', 'ember'] as const) {
    expect(needsPro('theme', theme)).toBe('theme');
    expect(themeInUse({ theme }, false)).toBe('paper');
    expect(themeInUse({ theme }, true)).toBe(theme);
  }
  for (const key of ['skipBack', 'skipForward'] as const) {
    expect(needsPro(key, DEFAULT_SETTINGS[key])).toBeNull();
    expect(SKIPS.filter(v => needsPro(key, v) === 'skips')).toHaveLength(SKIPS.length - 1);
  }
});

test('the formats offered to a new listener are all marked playable', () => {
  const firstRun = read('src/app/(tabs)/index.tsx');
  const onboarding = firstRun.match(/Spokeshelf plays audiobooks you already own: (.+) files without copy protection/)?.[1];
  expect(onboarding).toBeDefined();
  const options = onboarding!.split(/, | or /).map(ext => kindOf(`book.${ext}`));
  expect(options).toHaveLength(6);
  expect(options.every(kind => kind === 'playable')).toBe(true);
});
