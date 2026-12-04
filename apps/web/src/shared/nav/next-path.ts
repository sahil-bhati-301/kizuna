/** The default place after sign-in. */
export const HOME_PATH = '/home';

/**
 * A `next` value is only followed when it is a path inside this site: it starts with one slash and
 * is not protocol-relative (`//evil`), a backslash trick or a sign-in/onboarding loop.
 */
export function safeNext(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return HOME_PATH;
  if (/^\/(sign-in|onboarding)(\/|\?|$)/.test(raw)) return HOME_PATH;
  return raw;
}

/** `/sign-in?next=<path>` for a guarded page. */
export function signInUrl(next: string): string {
  return `/sign-in?next=${encodeURIComponent(next)}`;
}

/** The browser's IANA zone; UTC where it cannot be read (the server also falls back to UTC). */
export function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}
