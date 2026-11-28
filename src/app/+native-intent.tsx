import { importOpened } from '@/lib/importer';

/**
 * A book opened in Spokeshelf from the Files app or another app arrives as a file: address, not a screen. It is
 * brought in (copied, or picked up by the scan if iOS already put it in Spokeshelf's folder) and the app opens on
 * the library, where the result shows.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    if (path.startsWith('file:')) {
      void importOpened(path);
      return '/';
    }
  } catch (e) {
    console.warn('open in', e);
  }
  return path;
}
