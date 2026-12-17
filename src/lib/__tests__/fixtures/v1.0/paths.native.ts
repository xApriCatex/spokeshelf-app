// Where things live on the phone. The books go in Documents, which the Files app and Finder show as "Spokeshelf", so
// the audio files are always the user's own. The app's own bookkeeping (database, cover pictures) goes in
// Library/Application Support: backed up with the phone, never purged by iOS, and not cluttering the Files app.
import { Directory, Paths } from 'expo-file-system';

export const shelf = (): Directory => Paths.document;
export const support = (): Directory => new Directory(Paths.document.parentDirectory, 'Library', 'Application Support');
export const covers = (): Directory => new Directory(support(), 'covers');

/** A file:// address with its trailing slash removed (expo-sqlite takes either a path or a file:// address). */
export const dirUri = (d: Directory) => d.uri.replace(/\/+$/, '');
