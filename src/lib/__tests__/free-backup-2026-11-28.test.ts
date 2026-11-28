// Owner decision 2026-11-28 (UX review): saving a library backup is free, not Pro. Every place that names what Pro
// adds must agree, or the app, the store and the help site would promise different things.
import { readFileSync } from 'fs';
import { join } from 'path';

import { FREE_FOREVER, NEEDS_PRO, PRO_FEATURES } from '../pro-common';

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
