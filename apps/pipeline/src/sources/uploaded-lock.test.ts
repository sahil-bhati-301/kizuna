/** W02-3: the `uploaded:` lock section (JmdictFurigana, owner upload) and its committed file. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { LockSchemaError, parseLock, parseUploaded, validateUploaded } from './lock.ts';

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

describe('uploaded lock entries', () => {
  const lockText = readFileSync(
    new URL('../../../../content/sources.lock.yaml', import.meta.url),
    'utf8',
  );

  it('pins jmdict-furigana under uploaded:, outside the fetched sources', () => {
    expect(parseLock(lockText).sources.map((s) => s.id)).not.toContain('jmdict-furigana');
    const [pin] = parseUploaded(lockText);
    expect(pin).toMatchObject({
      id: 'jmdict-furigana',
      version: 'release 2026-11-25',
      file: 'JmdictFurigana.txt.gz',
    });
    const gz = readFileSync(new URL(`../../../../content/sources/${pin!.file}`, import.meta.url));
    expect(sha256(gz)).toBe(pin!.sha256);
    expect(sha256(gunzipSync(gz))).toBe(pin!.upstream_sha256);
  });

  it('rejects an entry without upstream_sha256 or jmdict_version', () => {
    const entry = {
      id: 'x',
      url: 'https://example.org',
      version: 'v',
      fetched: '2026-11-27',
      file: 'x.gz',
      sha256: 'f'.repeat(64),
      license: 'CC BY-SA 4.0',
    };
    expect(validateUploaded({})).toEqual([]);
    expect(() => validateUploaded({ uploaded: [entry] })).toThrow(LockSchemaError);
    expect(() =>
      validateUploaded({ uploaded: [{ ...entry, upstream_sha256: 'a'.repeat(64) }] }),
    ).toThrow(/jmdict_version/u);
    expect(
      validateUploaded({
        uploaded: [{ ...entry, upstream_sha256: 'a'.repeat(64), jmdict_version: 'j' }],
      }),
    ).toHaveLength(1);
  });
});
