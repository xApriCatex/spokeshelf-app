/* eslint-disable import/first -- jest.mock must run before the imports */
// What the two file pickers are asked to offer. Expo's iOS code reads every name as a MIME type; Apple's own type names
// ("public.audio") are none, and greyed every audiobook out until 1.1.1. Whether iOS then offers each kind of file is asked
// of iOS itself in the robot run (e2e/picker_types.swift), which reads PICK_TYPES and PLAYABLE from the code as below.
import { readFileSync } from 'fs';
import { join } from 'path';

jest.mock('expo-file-system', () => jest.requireActual('../../../test-support/native-fakes').fsModule());
jest.mock('expo-audio', () => jest.requireActual('../../../test-support/native-fakes').audioModule());
jest.mock('react-native', () => jest.requireActual('../../../test-support/native-fakes').reactNativeModule());
jest.mock('expo', () => ({ requireOptionalNativeModule: () => ({ pickFileAsync: (o: object) => mockFiles(o) }) }));
jest.mock('expo-sharing', () => ({}));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: (o: object) => mockBackup(o) }));
jest.mock('../db', () => jest.requireActual('../../../test-support/native-fakes').dbModule());
jest.mock('../pro', () => jest.requireActual('../../../test-support/native-fakes').proModule());
const mockFiles = jest.fn(async (_: object) => []);
const mockBackup = jest.fn(async (_: object) => ({ canceled: true, assets: null }));

import { PLAYABLE, PROTECTED, UNPLAYABLE } from '../formats';
import { importFromFiles, PICK_TYPES } from '../importer.native';
import { BACKUP_TYPES, pickText } from '../share.native';
import { memoryHandle, readTags } from '../tags';

const root = join(__dirname, '../../..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

test.each([
  ['Import', 'node_modules/expo-file-system/ios/FilePickingUtils.swift', PICK_TYPES],
  ['Restore from a backup', 'node_modules/expo-document-picker/ios/DocumentPickerModule.swift', BACKUP_TYPES],
])('%s asks only for names its iOS side understands', (_, path, types) => {
  const swift = read(path);
  const wild = [...swift.matchAll(/case "([a-z*]+\/\*)":\s+return UTType\./g)].map(m => m[1]);
  expect(wild).toEqual(expect.arrayContaining(['*/*', 'audio/*']));
  expect(swift).toContain('return UTType(mimeType: mimeType)'); // everything else is looked up as a MIME type
  expect(types.length).toBeGreaterThan(0);
  for (const t of types) expect(wild.includes(t) || /^(audio|video|application)\/[a-z0-9.+-]+$/.test(t)).toBe(true);
});

test('the Import button hands exactly that list to the picker, for several files at once', async () => {
  await importFromFiles();
  expect(mockFiles).toHaveBeenCalledWith({ multipleFiles: true, mimeTypes: PICK_TYPES });
  // Any audio at all, so no kind is forgotten; .mp4 counts as a film on iOS.
  expect(PICK_TYPES).toEqual(expect.arrayContaining(['audio/*', 'video/mp4']));
});

test('a backup can be chosen whatever the phone takes it for', async () => {
  await pickText();
  expect(mockBackup).toHaveBeenCalledWith({ type: ['*/*'], copyToCacheDirectory: true });
});

test('the robot run can read the lists from the code, one line each', () => {
  const list = (path: string, name: string) => {
    const line = new RegExp(`^export const ${name} = \\[(.*)\\].*;$`, 'm').exec(read(path));
    return line?.[1].replace(/['\s]/g, '').split(',');
  };
  expect(list('src/lib/importer.native.ts', 'PICK_TYPES')).toEqual(PICK_TYPES);
  expect(list('src/lib/formats.ts', 'PLAYABLE')).toEqual([...PLAYABLE]);
  expect(list('src/lib/formats.ts', 'UNPLAYABLE')).toEqual([...UNPLAYABLE]);
  expect(list('src/lib/formats.ts', 'PROTECTED')).toEqual([...PROTECTED]);
  expect(read('e2e/run.sh')).toMatch(/picker_types\.swift[\s\S]*PLAYABLE[\s\S]*PICK_TYPES/);
});

test('the audiobook the robot chooses there is a real one: title, author and three chapters inside an .m4b', async () => {
  const bytes = new Uint8Array(readFileSync(join(root, 'e2e/files/Lantern Tide.m4b')));
  const t = await readTags(memoryHandle(bytes), 'Lantern Tide.m4b');
  expect(t).toMatchObject({ title: 'Lantern Tide', artist: 'Orla Fenn', album: 'Lantern Tide' });
  expect(Math.round(t.duration!)).toBe(360);
  expect(t.chapters.map(c => [c.title, Math.round(c.start)])).toEqual([['The Lamp Room', 0], ['Low Water', 120], ['The Light Comes On', 240]]);
});
