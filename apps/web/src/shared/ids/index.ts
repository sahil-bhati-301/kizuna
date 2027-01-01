/**
 * A random UUID (version 4). `crypto.randomUUID` exists only on secure pages, so not on a phone that
 * opens the app over plain HTTP in the home network (W11-4). `getRandomValues` exists everywhere and
 * draws from the same source: 122 random bits either way.
 */
export function newId(): string {
  // The types say that it is always there.
  const { randomUUID } = crypto as Partial<Crypto>;
  if (randomUUID) return randomUUID.call(crypto);
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // the variant of RFC 9562
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
