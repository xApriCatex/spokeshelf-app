import { getCalendars } from 'expo-localization';

/** The name of the time zone this phone is in now. Asked of the phone: JavaScript may go on with the zone it was started in. */
export function zone(): string {
  try { return getCalendars()[0]?.timeZone ?? ''; } catch { return ''; }
}
