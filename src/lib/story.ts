// The short story that comes with the app, so someone with no audiobook files at hand can hear Spokeshelf play within a
// tap. "The Open Window" by Saki (H. H. Munro, died 1916), read by Justin Brett for LibriVox: words and recording are in
// the public domain. From https://archive.org/details/beasts_superbeasts_0907 (section 6), with LibriVox's opening and
// closing announcements taken off and the sound made a little louder. Once added it is an ordinary book: a file in the
// books folder that can be renamed, moved and deleted like any other.
import type { Book, Track } from './library';

export const STORY = {
  title: 'The Open Window',
  author: 'Saki',
  /** Its name in the books folder, which people see in the Files app. */
  file: 'The Open Window.m4a',
  minutes: 8,
  /** The shipped file's size and fingerprint (scan.ts printOf): how it is known again, also under another name.
   *  A test compares both with assets/story/the-open-window.m4a. */
  size: 3775239,
  print: '8fee7c42dc0a64b4cn4',
} as const;

export const isStory = (t: Pick<Track, 'size' | 'print'>) => t.size === STORY.size && t.print === STORY.print;
export const isStoryBook = (b: Pick<Book, 'parts'>) => b.parts.length === 1 && isStory(b.parts[0]);
/** True while nobody has brought in a book of their own: the shelf holds the story and nothing else. */
export const onlyStory = (bs: readonly Book[]) => bs.length > 0 && bs.every(isStoryBook);
