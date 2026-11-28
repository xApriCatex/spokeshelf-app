import { extOf, freeName, guessFromName, kindOf, safeName, whyNot } from '../formats';

describe('kindOf / whyNot', () => {
  test.each([
    ['song.MP3', 'playable'], ['a.flac', 'playable'], ['b.m4a', 'playable'], ['book.m4b', 'playable'], ['x.aiff', 'playable'],
    ['c.ogg', 'unplayable'], ['d.opus', 'unplayable'], ['e.wma', 'unplayable'],
    ['old.m4p', 'protected'], ['audible.aax', 'protected'], ['audible.aaxc', 'protected'], ['old.aa', 'protected'], ['notes.txt', 'not-audio'], ['noext', 'not-audio'], ['.mp3', 'not-audio'],
  ])('%s is %s', (name, kind) => expect(kindOf(name)).toBe(kind));

  test('reasons are given for everything not playable, nothing for playable', () => {
    expect(whyNot('a.mp3')).toBeNull();
    expect(whyNot('a.ogg')).toMatch(/OGG files can't be played/);
    expect(whyNot('a.m4p')).toMatch(/copy-protected iTunes/);
    expect(whyNot('a.aax')).toMatch(/Audible app/);
    expect(whyNot('a.pdf')).toMatch(/isn't an audio file/);
  });

  test('extOf ignores folders and dots in folder names', () => {
    expect(extOf('Music.v2/Track')).toBe('');
    expect(extOf('C:\\a.b\\song.Mp3')).toBe('mp3');
  });
});

describe('safeName', () => {
  test('strips folders, illegal characters and leading dots', () => {
    expect(safeName('../../etc/passwd')).toBe('passwd');
    expect(safeName('a:b*c?.mp3')).toBe('a_b_c_.mp3');
    expect(safeName('.hidden.mp3')).toBe('hidden.mp3');
    expect(safeName('   .mp3')).toBe('Track.mp3');
    expect(safeName('')).toBe('Track');
  });
  test('caps the length without splitting an emoji', () => {
    const n = safeName('🎵'.repeat(200) + '.flac');
    expect(n.endsWith('.flac')).toBe(true);
    expect(Array.from(n.slice(0, -5)).length).toBe(120);
    expect(n).not.toMatch(/\uFFFD/);
  });
  test('normalises to NFC so the same name typed two ways is one file', () => {
    expect(safeName('Cafe\u0301.mp3')).toBe('Caf\u00e9.mp3');
  });
});

describe('freeName', () => {
  test('numbers duplicates, ignoring case', () => {
    expect(freeName('song.mp3', [])).toBe('song.mp3');
    expect(freeName('Song.mp3', ['song.MP3'])).toBe('Song 2.mp3');
    expect(freeName('song.mp3', ['song.mp3', 'song 2.mp3'])).toBe('song 3.mp3');
    expect(freeName('readme', ['README'])).toBe('readme 2');
  });
});

describe('guessFromName', () => {
  test.each([
    ['Artist - Title.mp3', { artist: 'Artist', title: 'Title', trackNo: null }],
    ['01 Title.mp3', { artist: null, title: 'Title', trackNo: 1 }],
    ['01. Title.mp3', { artist: null, title: 'Title', trackNo: 1 }],
    ['07 - Title.flac', { artist: null, title: 'Title', trackNo: 7 }],
    ['1-03 Title.m4a', { artist: null, title: 'Title', trackNo: 3 }],
    ['Artist - 05 - Title.mp3', { artist: 'Artist', title: 'Title', trackNo: 5 }],
    ['My_Song_Name.wav', { artist: null, title: 'My Song Name', trackNo: null }],
    ['Band - Song - Live Version.mp3', { artist: 'Band', title: 'Song - Live Version', trackNo: null }],
    ['1999.mp3', { artist: null, title: '1999', trackNo: null }],
  ])('%s', (name, want) => expect(guessFromName(name)).toEqual(want));
});
