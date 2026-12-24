// The story file the app ships: it is the one the code knows, it reads as a book, and the app's own lookup finds it.
import { readFileSync } from 'fs';
import { join } from 'path';

import { books, type Track } from '../library';
import { PRINT_BYTES, printOf, printStart } from '../scan';
import { isStoryBook, onlyStory, STORY } from '../story';
import { memoryHandle, readTags } from '../tags';

jest.setTimeout(20_000); // as in first-book.test.ts
const bytes = new Uint8Array(readFileSync(join(__dirname, '../../../assets/story/the-open-window.m4a')));
const row = (more: Partial<Track>): Track => ({ id: 'a', file: 'a.m4a', size: 1, title: 'A', artist: null, albumArtist: null, album: null, trackNo: null,
  discNo: null, year: null, genre: null, duration: 60, art: null, playable: true, addedAt: 1, ...more });

test('the shipped file has the size and fingerprint the app knows the story by', () => {
  expect(bytes.length).toBe(STORY.size);
  expect(printOf(bytes.slice(printStart(bytes.length), printStart(bytes.length) + PRINT_BYTES))).toBe(STORY.print);
});

test('its own details give the title, the author with the reader, and the length the first screen promises', async () => {
  const t = await readTags(memoryHandle(bytes), STORY.file);
  expect(t).toMatchObject({ title: STORY.title, artist: STORY.author, albumArtist: 'Saki, read by Justin Brett', album: STORY.title });
  expect(Math.round(t.duration! / 60)).toBe(STORY.minutes);
});

test('only the story alone counts as an unstarted shelf', () => {
  const story = row({ id: 's', file: STORY.file, size: STORY.size, print: STORY.print });
  const own = row({ id: 'o', file: 'own.m4a', size: STORY.size, print: 'other' }); // the same size by chance
  const joined = row({ id: 'j', file: 'Mine/02.m4a' });
  expect(books([story]).map(isStoryBook)).toEqual([true]);
  expect(books([own]).map(isStoryBook)).toEqual([false]);
  expect(books([{ ...story, file: 'Mine/01.m4a' }, joined]).map(isStoryBook)).toEqual([false]); // made part of a book of theirs
  expect([onlyStory([]), onlyStory(books([story])), onlyStory(books([story, own]))]).toEqual([false, true, false]);
});

test('the app ships that file and no other as the story, and looks it up inside itself', async () => {
  // Jest hands every asset the same made-up name, so which file is asked for is read from the source.
  const asked = [...readFileSync(join(__dirname, '../story-file.ts'), 'utf8').matchAll(/require\('([^']+)'\)/g)].map(m => m[1]);
  expect(asked).toEqual(['../../assets/story/the-open-window.m4a']);
  const { Asset } = jest.requireActual<typeof import('expo-asset')>('expo-asset');
  const from = jest.spyOn(Asset, 'fromModule').mockReturnValue({ downloadAsync: async () => ({ localUri: 'file:///app/story.m4a' }) } as never);
  const { storyFile } = jest.requireActual<typeof import('../story-file')>('../story-file');
  expect(await storyFile()).toBe('file:///app/story.m4a');
  expect(from).toHaveBeenCalledTimes(1);
  from.mockReturnValue({ downloadAsync: async () => ({ localUri: null }) } as never);
  await expect(storyFile()).rejects.toThrow(/not in this copy/);
});
