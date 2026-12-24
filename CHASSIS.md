# Spokeshelf: chassis

Made by factory/newapp.py from Cratebox's generic parts (2026-11-23). Every inherited file has been rewritten
for audiobooks: the music modules (queue, playlists, shuffle, ratings, smart words, app lock) are gone, and the
mutation targets in `stryker.strict.conf.json` name only files that exist. Leftover music words remain only in
test sample file names ("song.mp3") and comments about expo-audio's own AudioPlaylist, which are not user-facing.

## The journeys this app must keep working

- Import: Files app picker (picked files sorted into books by album tag: each album its own folder, a lone file or
  each whole untagged book loose, other untagged files one book), share sheet / Open in (Documents/Inbox, or a file:
  address handled in +native-intent.tsx; copy-protected files refused with the reason), the On My iPhone folder in
  Files, Finder or iTunes file sharing (the folder watch). A lock-screen skip back stops at the start of the file.
- First book: an empty shelf offers import, the short story that comes with the app (`src/lib/story.ts`; "The Open Window",
  read for LibriVox, public domain) and a link to librivox.org. The import card stays while the story is the only book.
  One imported book opens at its own page; a refused file says why in a message that stays.
- Rating (`src/lib/rate.ts`): asked on stopping a book of their own after five minutes heard, and again at five finished
  books. Held in memory only: gone when the app is left, after two minutes, or when anything goes wrong.
- Library: Listening, Not started, Finished; search; a book's menu (finished, start again, delete files).
- Book: chapters across parts, Play / Resume / Listen again.
- Player: play, pause, skip back and forward (lock screen too), chapter jumps, speed, sleep timer (minutes and end
  of chapter), bookmarks with notes. The place is saved while playing, on pause, and on every jump.
- Pro: buy, restore, refund; per-book speed, own skip lengths, themes.
- Backup: save and restore (both free), matched back to files by path with a size and length check.
