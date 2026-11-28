// Which files Spokeshelf takes in, which the iPhone can actually play, and what a file is called when its file has no
// tags. Pure: tested on its own (formats.test.ts).

/** Formats the iPhone's own audio engine plays (AVFoundation): MP3, AAC/M4A (incl. Apple Lossless), WAV, AIFF, FLAC, CAF. */
export const PLAYABLE = ['mp3', 'm4a', 'aac', 'mp4', 'wav', 'aif', 'aiff', 'aifc', 'flac', 'caf', 'm4b'] as const;
/** Audio files people have that the iPhone cannot play. Imported and listed, marked, never silently dropped. */
export const UNPLAYABLE = ['ogg', 'oga', 'opus', 'wma', 'ape', 'wv', 'mka', 'dsf', 'dff'] as const;
/** Copy-protected files (old iTunes purchases, Audible downloads): kept out, with a reason. */
export const PROTECTED = ['m4p', 'aax', 'aa', 'aaxc'] as const;

export type FileKind = 'playable' | 'unplayable' | 'protected' | 'not-audio';

export function extOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i + 1).toLowerCase() : '';
}

export function kindOf(name: string): FileKind {
  const e = extOf(name);
  if ((PLAYABLE as readonly string[]).includes(e)) return 'playable';
  if ((UNPLAYABLE as readonly string[]).includes(e)) return 'unplayable';
  if ((PROTECTED as readonly string[]).includes(e)) return 'protected';
  return 'not-audio';
}

/** What the user is told about a file that was not added as a playable file. */
export function whyNot(name: string): string | null {
  switch (kindOf(name)) {
    case 'unplayable': return `${extOf(name).toUpperCase()} files can't be played on iPhone. Convert it to MP3, M4A or FLAC on a computer first.`;
    case 'protected': return extOf(name) === 'm4p'
      ? 'This is a copy-protected iTunes purchase (.m4p). Only Apple Music can play it.'
      : 'This is a copy-protected Audible book. Only the Audible app can play it.';
    case 'not-audio': return "This isn't an audio file.";
    default: return null;
  }
}

/**
 * A file name made safe to keep in the app's books folder: no folder separators, no characters the Files app or a
 * computer refuses, not hidden, at most 120 characters before the extension. Never empty.
 */
export function safeName(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? '').normalize('NFC');
  const e = extOf(base);
  let stem = (e ? base.slice(0, -(e.length + 1)) : base)
     
    .replace(/[\u0000-\u001f<>:"|?*]/g, '_').replace(/^[.\s]+/, '').trim();
  if (!stem) stem = 'Track';
  stem = Array.from(stem).slice(0, 120).join('');
  return e ? `${stem}.${e}` : stem;
}

/** "song.mp3" taken: "song 2.mp3", "song 3.mp3"... The comparison ignores case, as the iPhone's file system does. */
export function freeName(name: string, taken: Iterable<string>): string {
  const used = new Set(Array.from(taken, t => t.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  const e = extOf(name);
  const stem = e ? name.slice(0, -(e.length + 1)) : name;
  for (let n = 2; ; n++) {
    const c = e ? `${stem} ${n}.${e}` : `${stem} ${n}`;
    if (!used.has(c.toLowerCase())) return c;
  }
}

export type Guess = { title: string; artist: string | null; trackNo: number | null };

/**
 * Title, artist and track number from a file name, for files without tags. Understands the usual shapes:
 * "Artist - Title", "01 Title", "01. Title", "01 - Title", "1-03 Title" (disc-track), "Artist - 05 - Title".
 */
export function guessFromName(name: string): Guess {
  const base = name.split(/[\\/]/).pop() ?? name;
  const e = extOf(base);
  let s = (e ? base.slice(0, -(e.length + 1)) : base).replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  let trackNo: number | null = null;
  let artist: string | null = null;
  const lead = /^(?:\d{1,2}-)?(\d{1,3})(?:\s*[.\-)]\s*|\s+)(.+)$/.exec(s);
  if (lead) { trackNo = Number(lead[1]); s = lead[2]; }
  const parts = s.split(/\s+-\s+/);
  if (parts.length >= 2) {
    const mid = parts.length === 3 ? /^\d{1,3}$/.exec(parts[1]) : null;
    if (mid) { artist = parts[0]; trackNo ??= Number(mid[0]); s = parts[2]; }
    else { artist = parts[0]; s = parts.slice(1).join(' - '); }
  }
  return { title: s || base, artist: artist || null, trackNo };
}
