// What the app stores besides the audio files themselves: one row per file (the index of the files), where you are in
// each book, bookmarks and settings. The files are the truth; every file row can be rebuilt from them.
import type { Bookmark, Chapter, Progress, Track } from './library';

export type Theme = 'paper' | 'night' | 'moss' | 'ember';

export type Settings = {
  theme: Theme;
  /** 0.5 to 2 (the most the iPhone audio engine plays at). Free. */
  speed: number;
  /** Seconds the skip buttons jump (Pro to change from 15 back / 30 forward). */
  skipBack: number;
  skipForward: number;
  /** The part (file id) of the book last played, so the app reopens on it. */
  current: string | null;
  /** Pro: a speed remembered for each book, by the id of its first part. */
  bookSpeed: Record<string, number>;
  /** Five minutes of a book were listened to in this version (rate.ts). Missing until then. */
  listened?: true;
  /** How many of the rating prompt's moments are used up (rate.ts). Missing until it is known. */
  rateAsked?: number;
};

export const SKIPS = [5, 10, 15, 30, 45, 60, 90] as const;
export const SPEED_MIN = 0.5;
export const SPEED_MAX = 2;
export const DEFAULT_SETTINGS: Settings = { theme: 'paper', speed: 1, skipBack: 15, skipForward: 30, current: null, bookSpeed: {} };

/**
 * What Pro decides, in one place, so the screens, the player and the store never disagree after a refund: the theme
 * shown, whether a book's own speed is in use, and whether a setting may be changed without Pro.
 */
export const themeInUse = (s: Pick<Settings, 'theme'>, pro: boolean): Theme => (pro ? s.theme : 'paper');
export const ownSpeedActive = (firstPart: string, s: Pick<Settings, 'bookSpeed'>, pro: boolean) => pro && s.bookSpeed[firstPart] !== undefined;
/** The Pro feature a setting change needs, or null when it is free (the free theme and the standard skips always are). */
export function needsPro<K extends keyof Settings>(key: K, value: Settings[K]): 'theme' | 'skips' | null {
  if (key === 'theme' && value !== 'paper') return 'theme';
  if ((key === 'skipBack' || key === 'skipForward') && value !== DEFAULT_SETTINGS[key]) return 'skips';
  return null;
}

export type Data = { tracks: Track[]; missing?: Track[]; progress: Progress[]; bookmarks: Bookmark[]; settings: Settings };

export const blank = (): Data => ({ tracks: [], progress: [], bookmarks: [], settings: { ...DEFAULT_SETTINGS, bookSpeed: {} } });

export function newId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

const str = (v: unknown): v is string => typeof v === 'string';
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const optStr = (v: unknown) => v === null || str(v);
const optNum = (v: unknown) => v === null || num(v);

const isChapter = (c: unknown): c is Chapter => !!c && str((c as Chapter).title) && num((c as Chapter).start) && (c as Chapter).start >= 0;

export function isTrack(t: unknown): t is Track {
  const x = t as Track;
  return !!x && str(x.id) && str(x.file) && !!x.file && num(x.size) && str(x.title) && optStr(x.artist) && optStr(x.albumArtist)
    && optStr(x.album) && optNum(x.trackNo) && optNum(x.discNo) && optNum(x.year) && optStr(x.genre) && optNum(x.duration)
    && optStr(x.art) && typeof x.playable === 'boolean' && num(x.addedAt)
    && (x.mtime === undefined || optNum(x.mtime)) && (x.tagsOk === undefined || typeof x.tagsOk === 'boolean')
    && (x.chapters === undefined || x.chapters === null || (Array.isArray(x.chapters) && x.chapters.every(isChapter)));
}

export function isProgress(p: unknown): p is Progress {
  const x = p as Progress;
  return !!x && str(x.id) && str(x.part) && num(x.at) && x.at >= 0 && num(x.updatedAt) && num(x.startedAt) && typeof x.finished === 'boolean';
}

export function isBookmark(m: unknown): m is Bookmark {
  const x = m as Bookmark;
  return !!x && str(x.id) && str(x.part) && num(x.at) && x.at >= 0 && str(x.note) && num(x.createdAt)
    && (x.editedAt === undefined || num(x.editedAt));
}

const THEMES: Theme[] = ['paper', 'night', 'moss', 'ember'];
const okSkip = (v: unknown): v is number => num(v) && (SKIPS as readonly number[]).includes(v);
export const okSpeed = (v: unknown): v is number => num(v) && v >= SPEED_MIN && v <= SPEED_MAX;

/** Settings with every damaged or missing value put back to its default. */
export function cleanSettings(raw: Record<string, unknown>): Settings {
  const s: Settings = { ...DEFAULT_SETTINGS, bookSpeed: {} };
  if (THEMES.includes(raw.theme as Theme)) s.theme = raw.theme as Theme;
  if (okSpeed(raw.speed)) s.speed = raw.speed;
  if (okSkip(raw.skipBack)) s.skipBack = raw.skipBack;
  if (okSkip(raw.skipForward)) s.skipForward = raw.skipForward;
  if (str(raw.current)) s.current = raw.current;
  const bs = raw.bookSpeed;
  if (bs && typeof bs === 'object' && !Array.isArray(bs)) for (const [k, v] of Object.entries(bs)) if (okSpeed(v)) s.bookSpeed[k] = v;
  if (raw.listened === true) s.listened = true;
  if (Number.isInteger(raw.rateAsked) && (raw.rateAsked as number) >= 0) s.rateAsked = raw.rateAsked as number;
  return s;
}

/** Keeps only rows that make sense, and counts the rest (a damaged file) so the app can say so. */
export function checkData(raw: { tracks?: unknown[]; progress?: unknown[]; bookmarks?: unknown[]; settings?: Record<string, unknown> }) {
  const tracks = (raw.tracks ?? []).filter(isTrack);
  const progress = (raw.progress ?? []).filter(isProgress);
  const bookmarks = (raw.bookmarks ?? []).filter(isBookmark);
  const rawSettings = raw.settings ?? {};
  const settings = cleanSettings(rawSettings);
  // A saved setting that had to be put back to its default counts as damage too, so the repair notice tells the truth.
  const resetSettings = (Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[])
    .filter(k => rawSettings[k] !== undefined && JSON.stringify(rawSettings[k]) !== JSON.stringify(settings[k])).length;
  const bad = (raw.tracks?.length ?? 0) - tracks.length + (raw.progress?.length ?? 0) - progress.length
    + (raw.bookmarks?.length ?? 0) - bookmarks.length + resetSettings;
  return { data: { tracks, progress, bookmarks, settings } as Data, bad };
}
