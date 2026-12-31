import {
  kanjiFileSchema,
  parseStrokes,
  webIndexSchema,
  type KanjiFile,
  type WebIndex,
  type WebIndexEntry,
} from './schemas';
import { createFileStore, type FileStore } from './store';

/** A file that takes longer counts as missing. */
const FETCH_TIMEOUT_MS = 20_000;

/** The file is gone or not what the index promised, so the index itself may be out of date. */
export class WrongFileError extends Error {}

export interface KanjiDetail extends KanjiFile {
  /** Each stroke as SVG path data, in writing order; null when there is no usable drawing. */
  readonly strokes: readonly string[] | null;
}

export interface LoadedIndex {
  /** The full address of the index; file names are relative to it. */
  readonly url: string;
  readonly index: WebIndex;
}

export interface ContentLibrary {
  /** The index at `url`: the kept one, or a new one, after which files it does not name are removed. */
  loadIndex(semver: string, url: string): Promise<LoadedIndex>;
  /** The details of one kanji. Rejects when they cannot be read: `WrongFileError`, or no network. */
  loadKanji(from: LoadedIndex, literal: string, entry: WebIndexEntry): Promise<KanjiDetail>;
  /** Drops the kept index, so that the next `loadIndex` fetches it. */
  forgetIndex(semver: string): Promise<void>;
}

/** Hashed names never change their content. The index has none, so it is kept per release. */
const indexKey = (semver: string) => `index/${semver}`;

const parseIndex = (text: string): WebIndex => webIndexSchema.parse(JSON.parse(text));

function parseStrokeFile(text: string): string[] {
  const strokes = parseStrokes(text);
  if (!strokes) throw new Error('broken stroke file');
  return strokes;
}

export function createContentLibrary(store: FileStore = createFileStore()): ContentLibrary {
  /** The kept text if it still passes `parse`, else a fetched one, which is kept if it passes. */
  async function read<T>(
    key: string,
    url: string,
    parse: (text: string) => T,
  ): Promise<{ value: T; fetched: boolean }> {
    const kept = await store.get(key);
    if (kept !== undefined) {
      try {
        return { value: parse(kept), fetched: false };
      } catch {
        // Broken, or written for an older version of the app: fetch it again.
      }
    }
    const response = await fetch(url, {
      credentials: 'omit',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (response.status >= 500) throw new Error(`${url} answered ${response.status}`);
    if (!response.ok) throw new WrongFileError(`${url} answered ${response.status}`);
    const text = await response.text();
    let value: T;
    try {
      value = parse(text);
    } catch (cause) {
      throw new WrongFileError(`${url} is broken`, { cause });
    }
    await store.put(key, text);
    return { value, fetched: true };
  }

  return {
    async loadIndex(semver, url) {
      const key = indexKey(semver);
      const { value: index, fetched } = await read(key, url, (text) => {
        const parsed = parseIndex(text);
        if (parsed.semver !== semver) throw new Error('index of another release');
        return parsed;
      });
      if (fetched) {
        const files = Object.values(index.kanji).flatMap(({ detail, strokes }) => [
          detail,
          ...(strokes ? [strokes] : []),
        ]);
        await store.keepOnly(new Set([key, ...files]));
      }
      return { url, index };
    },

    async loadKanji({ url }, literal, entry) {
      const file = (path: string) => new URL(path, url).href;
      const [detail, strokes] = await Promise.all([
        read(entry.detail, file(entry.detail), (text) => {
          const parsed = kanjiFileSchema.parse(JSON.parse(text));
          if (parsed.kanji.literal !== literal) throw new Error('file of another kanji');
          return parsed;
        }),
        // The rest is still worth showing without the drawing.
        entry.strokes === null
          ? null
          : read(entry.strokes, file(entry.strokes), parseStrokeFile).catch(() => null),
      ]);
      return { ...detail.value, strokes: strokes?.value ?? null };
    },

    forgetIndex: (semver) => store.remove(indexKey(semver)),
  };
}
