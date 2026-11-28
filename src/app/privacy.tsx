// The privacy policy, inside the app, so it can be read without a connection.
import { Body, H2, Muted, Screen } from '@/components/ui';

export default function Privacy() {
  return (
    <Screen edges={['left', 'right', 'bottom']}>
      <H2>Spokeshelf collects no data</H2>
      <Body>Spokeshelf has no account, no sign-in, no adverts and no analytics, and needs no internet connection. The people who make it never see your books or your library.</Body>

      <H2>Where your books are kept</H2>
      <Body>Your audiobooks are files in Spokeshelf&apos;s own folder, which you can see in the Files app. Your place in each book, bookmarks and settings are saved in Spokeshelf&apos;s own storage on this phone. If your phone makes its own backup (for example iCloud Backup), that backup includes them, under your Apple account&apos;s privacy terms.</Body>

      <H2>When anything leaves the phone</H2>
      <Body>Spokeshelf itself sends your library nowhere. It leaves the phone in two ways only: in the phone&apos;s own backups (such as iCloud Backup), if you have them turned on, and in a library backup you choose to save, which goes wherever you pick in the share sheet.</Body>

      <H2>Files Spokeshelf makes</H2>
      <Body>Cover art read from your books is kept as small picture files in Spokeshelf&apos;s own storage, and removed when the book is gone. A library backup holds no audio, but it does hold your book names (titles, albums, file and folder names, lengths and sizes), your place in each and when you last listened, which books you finished, and your bookmarks with their notes and dates. It is first written to a temporary file for the share sheet; Spokeshelf deletes it when sharing ends, or at the next start if the app was closed first.</Body>

      <H2>Buying Pro</H2>
      <Body>Spokeshelf Pro is bought through Apple. Apple handles the payment; Spokeshelf only learns whether this Apple account owns Pro, and remembers that in the phone&apos;s keychain so Pro works offline. To check, the app asks Apple&apos;s store whether this account owns Pro, and for its price, when it starts and when you come back to it. Nothing about your books or listening goes with that check.</Body>

      <H2>Permissions</H2>
      <Body>Spokeshelf asks for no permissions. Importing and restoring use the phone&apos;s own file picker, which shows Spokeshelf only the files you choose. The lock screen controls show the book and chapter that are playing.</Body>

      <H2>Deleting your data</H2>
      <Body>Deleting a book from its menu deletes its files and bookmarks. Deleting the app removes your books, places, bookmarks and settings from this phone, except a small note in the phone&apos;s keychain saying whether this phone has Pro, which can stay until the phone is reset. Files you shared elsewhere, and your phone&apos;s own backups, are not touched.</Body>

      <Muted>Last updated 23 November 2026.</Muted>
    </Screen>
  );
}
