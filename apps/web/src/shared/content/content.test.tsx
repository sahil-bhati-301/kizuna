import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { problem } from '../../test-utils';
import { createContentLibrary, WrongFileError } from './library';
import { parseStrokes, type WebIndex } from './schemas';

// W10-4 AC 4 to 6: a small site of published files behind `fetch`, and a fake IndexedDB.

const BASE = 'https://cdn.test/releases';
const hash = (c: string) => c.repeat(16);
const detailOf = (literal: string, keyword = 'day') => ({
  kanji: { literal, grade: 1, radicalNumber: 72, meanings: [{ lang: 'en', text: 'day' }] },
  strokeSvg: null,
  readings: [
    { kind: 'on', kana: 'にち', okurigana: null, isCore: true, isPrimaryOfKind: true, id: 'x' },
  ],
  components: [{ componentSlug: '一', position: null, depth: 1, ord: 1 }],
  keywords: [{ keyword }],
  exampleWords: [{ entSeq: 1, headword: '日本', kana: 'にほん', gloss: 'Japan' }],
});
const SVG = '<svg><g><path id="s1" d="M1,2c3-4"/>\n<path id="s2" d="M5,6"/></g></svg>\n';
const DAY = { detail: `kanji/65e5.${hash('a')}.json`, strokes: `strokes/65e5.${hash('b')}.svg` };
const BOOK = { detail: `kanji/672c.${hash('c')}.json`, strokes: `strokes/672c.${hash('d')}.svg` };
const CREDIT = {
  name: 'KanjiVG',
  license: 'CC BY-SA 3.0',
  licenseUrl: null,
  url: null,
  attribution: 'KanjiVG, copyright (C) Ulrich Apel',
};
const indexOf = (semver: string, kanji: WebIndex['kanji']): WebIndex => ({
  format: 1,
  semver,
  kanji,
  credits: [CREDIT],
});

let site: Map<string, string>;
let asked: string[];
const publish = (semver: string, files: Record<string, unknown>) => {
  for (const [path, body] of Object.entries(files))
    site.set(`${BASE}/${semver}/${path}`, typeof body === 'string' ? body : JSON.stringify(body));
};
const urlOf = (semver: string) => `${BASE}/${semver}/web-index.json`;
const kept = async (): Promise<string[]> => {
  const db = await new Promise<IDBDatabase>((resolve) => {
    const open = indexedDB.open('kizuna-content', 1);
    open.onsuccess = () => resolve(open.result);
  });
  return new Promise((resolve) => {
    const keys = db.transaction('files').objectStore('files').getAllKeys();
    keys.onsuccess = () => resolve(keys.result.map(String));
  });
};
/** What a page does: load the index, then one kanji. A new library is a new visit. */
async function visit(semver: string, literal: string) {
  const library = createContentLibrary();
  const from = await library.loadIndex(semver, urlOf(semver));
  return library.loadKanji(from, literal, from.index.kanji[literal]!);
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  site = new Map();
  asked = [];
  publish('1.0.0', {
    'web-index.json': indexOf('1.0.0', { 日: DAY, 本: BOOK }),
    [DAY.detail]: detailOf('日'),
    [DAY.strokes]: SVG,
    [BOOK.detail]: detailOf('本', 'book'),
    [BOOK.strokes]: SVG,
  });
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url.replace(`${BASE}/`, ''));
    const body = site.get(url);
    return body === undefined ? new Response('', { status: 404 }) : new Response(body);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('content library', () => {
  it('reads a kanji once and then from storage', async () => {
    const first = await visit('1.0.0', '日');
    expect(first.keywords).toEqual([{ keyword: 'day' }]);
    expect(first.strokes).toEqual(['M1,2c3-4', 'M5,6']);
    expect(asked).toHaveLength(3);
    asked = [];
    expect(await visit('1.0.0', '日')).toEqual(first);
    expect(asked).toEqual([]);
  });

  it('fetches only changed files of a new release and removes the old ones', async () => {
    await visit('1.0.0', '日');
    await visit('1.0.0', '本');
    asked = [];
    // 本 gets new details with the same strokes; 日 stays as it was.
    const book = { ...BOOK, detail: `kanji/672c.${hash('e')}.json` };
    publish('1.1.0', {
      'web-index.json': indexOf('1.1.0', { 日: DAY, 本: book }),
      [book.detail]: detailOf('本', 'origin'),
    });
    expect((await visit('1.1.0', '本')).keywords).toEqual([{ keyword: 'origin' }]);
    await visit('1.1.0', '日');
    expect(asked).toEqual(['1.1.0/web-index.json', `1.1.0/${book.detail}`]);
    expect((await kept()).sort()).toEqual(
      ['index/1.1.0', DAY.detail, DAY.strokes, book.detail, BOOK.strokes].sort(),
    );
  });

  it('fetches a kept file again when it is broken', async () => {
    await visit('1.0.0', '日');
    const db = await new Promise<IDBDatabase>((resolve) => {
      const open = indexedDB.open('kizuna-content', 1);
      open.onsuccess = () => resolve(open.result);
    });
    await new Promise<void>((resolve) => {
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').put('{"kanji":', DAY.detail);
      tx.oncomplete = () => resolve();
    });
    asked = [];
    expect((await visit('1.0.0', '日')).kanji.literal).toBe('日');
    expect(asked).toEqual([`1.0.0/${DAY.detail}`]);
  });

  it('never keeps a broken file, and says that it is wrong', async () => {
    for (const body of ['<html>', '{}', JSON.stringify(detailOf('本'))]) {
      publish('1.0.0', { [DAY.detail]: body });
      await expect(visit('1.0.0', '日')).rejects.toThrow(WrongFileError);
      expect(await kept()).not.toContain(DAY.detail);
    }
  });

  it('gives the details without strokes when only the drawing is broken', async () => {
    publish('1.0.0', { [DAY.strokes]: SVG.slice(0, 40) });
    expect(await visit('1.0.0', '日')).toMatchObject({ kanji: { literal: '日' }, strokes: null });
  });

  it('refuses an index of another release or format', async () => {
    for (const index of [indexOf('9.9.9', {}), { ...indexOf('1.0.0', {}), format: 2 }]) {
      publish('1.0.0', { 'web-index.json': index });
      await expect(createContentLibrary().loadIndex('1.0.0', urlOf('1.0.0'))).rejects.toThrow();
    }
  });

  it('works without storage and with a full one', async () => {
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect((await visit('1.0.0', '日')).strokes).toHaveLength(2);
    expect(await kept()).toEqual([]);

    vi.stubGlobal('indexedDB', undefined);
    expect((await visit('1.0.0', '日')).strokes).toHaveLength(2);
  });
});

describe('parseStrokes', () => {
  it('knows which strokes belong to each group, also to one inside another', () => {
    const svg = `<svg><g id="k"><g id="k-g1"><path id="k-s1" d="M1,1"/></g>
      <g id="k-g2" kvg:element="x"><path d="M2,2"/><g id="k-g3"><path d="M3,3"/></g></g></g></svg>`;
    expect(parseStrokes(svg)?.groups).toEqual(
      new Map([
        ['k', [0, 1, 2]],
        ['k-g1', [0]],
        ['k-g2', [1, 2]],
        ['k-g3', [2]],
      ]),
    );
  });

  it('gives a part drawn in pieces all its strokes, under the first piece (W10-6)', () => {
    const g = (id: string, piece: string, inside: string) =>
      `<g id="${id}" kvg:element="弋" ${piece}>${inside}</g>`;
    const path = '<path d="M1,1"/>';
    // As in 武: another part is drawn in between. The second 弋 has a number of its own.
    const svg = `<svg><g id="k">${g('a1', 'kvg:part="1"', path + path)}
      <g id="b" kvg:element="止">${path}</g>
      ${g('c1', 'kvg:number="2" kvg:part="1"', path)}
      ${g('a2', 'kvg:part="2"', path)}${g('c2', 'kvg:number="2" kvg:part="2"', path)}
      ${g('a3', 'kvg:part="3"', `<g id="d">${path}</g>`)}</g></svg>`;
    expect(Object.fromEntries(parseStrokes(svg)!.groups)).toEqual({
      k: [0, 1, 2, 3, 4, 5, 6],
      a1: [0, 1, 4, 6],
      b: [2],
      c1: [3, 5],
      a2: [4],
      c2: [5],
      a3: [6],
      d: [6],
    });
  });

  it('takes only path data from a whole file', () => {
    expect(parseStrokes(SVG)).toEqual({ strokes: ['M1,2c3-4', 'M5,6'], groups: new Map() });
    for (const bad of ['', '<svg></svg>', SVG.slice(0, -8), '<svg><path d="url(x)"/></svg>'])
      expect(parseStrokes(bad)).toBeNull();
  });
});

describe('useKanjiDetail', () => {
  // The hook keeps one library per page, so each test loads the module anew: a new visit.
  async function show(kanji: string, release: () => Response | Promise<Response>) {
    vi.resetModules();
    const { useKanjiDetail } = await import('./use-kanji-detail');
    const { ApiProvider: Provider, createWebApiClient: client } = await import('../api');
    const Probe = () => {
      const { detail, loading, credits } = useKanjiDetail(kanji);
      if (loading) return <p>loading</p>;
      return <p>{detail ? `${detail.strokes?.length} ${credits[0]?.name}` : 'no details'}</p>;
    };
    const api = client({ baseUrl: 'http://localhost/api', fetch: async () => release() });
    render(
      <Provider client={api}>
        <Probe />
      </Provider>,
    );
    await waitFor(() => expect(screen.queryByText('loading')).toBeNull());
    const text = document.body.textContent;
    cleanup();
    return text;
  }
  const published = () => Response.json({ semver: '1.0.0', indexUrl: urlOf('1.0.0') });

  it('gives the details with the credits', async () => {
    expect(await show('日', published)).toBe('2 KanjiVG');
  });

  it('gives no details instead of an error', async () => {
    expect(await show('休', published)).toBe('no details'); // not a school kanji of the release
    expect(await show('日', () => problem(503))).toBe('no details');
    expect(await show('日', () => Promise.reject(new TypeError('offline')))).toBe('no details');
    site.clear();
    expect(await show('日', published)).toBe('no details');
  });

  it('reads the index again after it named a file that is gone', async () => {
    await show('本', published);
    site.delete(`${BASE}/1.0.0/${DAY.detail}`);
    expect(await show('日', published)).toBe('no details');
    const day = { ...DAY, detail: `kanji/65e5.${hash('f')}.json` };
    publish('1.0.0', {
      'web-index.json': indexOf('1.0.0', { 日: day }),
      [day.detail]: detailOf('日'),
    });
    expect(await show('日', published)).toBe('2 KanjiVG');
  });

  it('keeps the index when only the network failed', async () => {
    await show('本', published);
    const online = globalThis.fetch;
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
    expect(await show('日', published)).toBe('no details');
    expect(await kept()).toContain('index/1.0.0');
    vi.stubGlobal('fetch', online);
    asked = [];
    expect(await show('日', published)).toBe('2 KanjiVG');
    expect(asked).not.toContain('1.0.0/web-index.json');
  });
});
