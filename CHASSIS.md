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
- Library: Listening, Not started, Finished; search; a book's menu (finished, start again, delete files).
- Book: chapters across parts, Play / Resume / Listen again.
- Player: play, pause, skip back and forward (lock screen too), chapter jumps, speed, sleep timer (minutes and end
  of chapter), bookmarks with notes. The place is saved while playing, on pause, and on every jump.
- Pro: buy, restore, refund; per-book speed, own skip lengths, themes, backup save.
- Backup: save (Pro) and restore (free), matched back to files by path with a size and length check.
