import { describe, expect, it } from 'vitest';
import { MemoryObjectStore, uploadRelease } from './upload.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const files = [
  { path: 'manifest.json', bytes: enc('{"semver":"0.1.1"}') },
  { path: 'web-index.json', bytes: enc('{"format":1}') },
  { path: 'kanji/a.1234.json', bytes: enc('[1]') },
  { path: 'strokes/x.svg', bytes: enc('<svg/>') },
];

describe('uploadRelease', () => {
  it('uses release keys, cache headers and puts the indexes last', async () => {
    const store = new MemoryObjectStore();
    const res = await uploadRelease(store, '0.1.1', files);
    expect(res.uploaded.slice(-2)).toEqual([
      'releases/0.1.1/web-index.json',
      'releases/0.1.1/manifest.json',
    ]);
    expect(store.objects.get('releases/0.1.1/web-index.json')?.cacheControl).toBe(
      'public, max-age=60',
    );
    expect(store.objects.get('releases/0.1.1/kanji/a.1234.json')?.cacheControl).toBe(
      'public, max-age=31536000, immutable',
    );
    expect(store.objects.get('releases/0.1.1/manifest.json')?.cacheControl).toBe(
      'public, max-age=60',
    );
    expect(store.objects.get('releases/0.1.1/strokes/x.svg')?.contentType).toBe('image/svg+xml');
  });

  it('skips unchanged objects and re-uploads changed ones', async () => {
    const store = new MemoryObjectStore();
    await uploadRelease(store, '0.1.1', files);
    const again = await uploadRelease(store, '0.1.1', [
      files[0]!,
      files[1]!,
      files[2]!,
      { path: 'strokes/x.svg', bytes: enc('<svg id="2"/>') },
    ]);
    expect(again.skipped).toHaveLength(3);
    expect(again.uploaded).toEqual(['releases/0.1.1/strokes/x.svg']);
  });

  it('rejects a bad semver', async () => {
    await expect(uploadRelease(new MemoryObjectStore(), '../x', files)).rejects.toThrow();
  });

  it('rejects absolute and parent-relative paths', async () => {
    for (const path of ['/etc/passwd', '../x.json', 'a/../../x', 'C:/x']) {
      await expect(
        uploadRelease(new MemoryObjectStore(), '0.1.1', [{ path, bytes: enc('x') }]),
      ).rejects.toThrow(/unsafe/);
    }
  });
});
