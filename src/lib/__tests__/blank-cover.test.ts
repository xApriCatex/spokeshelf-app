import fs from 'fs';
import path from 'path';

import { blankCoverIndex } from '../blank-cover';

test('a blank cover never changes for the same name, and capitals or stray spaces do not matter', () => {
  expect(blankCoverIndex(' copper rooms ')).toBe(5);
  expect(blankCoverIndex('Copper Rooms')).toBe(5);
});

test('names spread over all twelve covers', () => {
  const n = Array(12).fill(0);
  for (let i = 0; i < 1200; i++) n[blankCoverIndex(`Title number ${i}`)]++;
  expect(Math.min(...n)).toBeGreaterThan(50);
  expect(Math.max(...n)).toBeLessThan(200);
});

test('all twelve drawn covers are in the app', () => {
  for (let i = 0; i < 12; i++) expect(fs.statSync(path.join(__dirname, '../../../assets/covers', `${i}.jpg`)).size).toBeGreaterThan(2000);
});
