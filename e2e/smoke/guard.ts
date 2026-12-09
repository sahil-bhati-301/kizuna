/**
 * Which URLs the smoke suite may run against. It sends a magic-link request and a Google sign-in
 * start, so it must never touch production: the host has to be localhost or start with `staging.`.
 */
export function resolveSmokeBase(raw: string | undefined): string {
  if (!raw) throw new Error('Set SMOKE_BASE_URL (for example https://staging.example.com).');
  if (!URL.canParse(raw)) throw new Error('SMOKE_BASE_URL is not a valid URL.');
  const url = new URL(raw);
  const host = url.hostname;
  const local = host === 'localhost' || host === '127.0.0.1';
  if (!local && !host.startsWith('staging.'))
    throw new Error(
      `Refusing to run the smoke suite against ${host}: the host must be localhost or start with "staging.".`,
    );
  if (!local && url.protocol !== 'https:') throw new Error('A staging URL must use https.');
  return url.origin;
}
