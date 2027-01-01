'use client';

import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiStatusError, useApiClient } from '../api';
import {
  createContentLibrary,
  WrongFileError,
  type ContentLibrary,
  type KanjiDetail,
  type LoadedIndex,
} from './library';
import type { ContentCredit } from './schemas';

let shared: ContentLibrary | undefined;
/** One per page, made on first use, in the browser only. */
const library = () => (shared ??= createContentLibrary());

const INDEX_KEY = ['content', 'index'] as const;

export interface KanjiDetailResult {
  /** Null while loading and when there are no details: study goes on without them. */
  readonly detail: KanjiDetail | null;
  readonly loading: boolean;
  /** The licence notices to show with the details. */
  readonly credits: readonly ContentCredit[];
}

/** The index of the current release, read once per page. */
function useContentIndex() {
  const api = useApiClient();
  return useQuery({
    queryKey: INDEX_KEY,
    staleTime: Infinity,
    gcTime: Infinity,
    queryFn: async () => {
      const { data, response } = await api.GET('/v1/content/release');
      if (!data) throw new ApiStatusError(response.status);
      return library().loadIndex(data.semver, new URL(data.indexUrl, window.location.href).href);
    },
  });
}

/** The index's entry of a kanji; null for a kanji that is no school kanji. */
const entryOf = (from: LoadedIndex | undefined, kanji: string) =>
  from && Object.hasOwn(from.index.kanji, kanji) ? from.index.kanji[kanji]! : null;

/**
 * The details of a school kanji (strokes, parts, readings, words) from the published files. The
 * browser keeps what it has read. Never an error: a failure gives `detail: null`, and the next
 * screen that asks tries again.
 */
export function useKanjiDetail(kanji: string): KanjiDetailResult {
  const queryClient = useQueryClient();
  const index = useContentIndex();
  const from = index.data;
  const entry = entryOf(from, kanji);
  const detail = useQuery({
    queryKey: ['content', 'kanji', kanji, entry?.detail, entry?.strokes],
    enabled: !!entry,
    staleTime: Infinity,
    queryFn: async () => {
      try {
        return await library().loadKanji(from!, kanji, entry!);
      } catch (error) {
        if (error instanceof WrongFileError) {
          // The kept index may name files that are gone: read a new one next time.
          await library().forgetIndex(from!.index.semver);
          void queryClient.invalidateQueries({ queryKey: INDEX_KEY, refetchType: 'none' });
        }
        throw error;
      }
    },
  });

  return {
    detail: detail.data ?? null,
    loading: index.isPending || (!!entry && detail.isPending),
    credits: from?.index.credits ?? [],
  };
}

/**
 * Our names for the school kanji among `literals`. A name is absent while it loads, when its file
 * cannot be read, and for every other shape.
 */
export function useKanjiNames(literals: readonly string[]): ReadonlyMap<string, string> {
  const from = useContentIndex().data;
  const known = [...new Set(literals)].flatMap((literal) => {
    const entry = entryOf(from, literal);
    return entry ? [{ literal, entry }] : [];
  });
  const names = useQueries({
    queries: known.map(({ literal, entry }) => ({
      queryKey: ['content', 'name', literal, entry.detail],
      staleTime: Infinity,
      queryFn: () => library().loadKeyword(from!, literal, entry),
    })),
  });
  return new Map(
    known.flatMap(({ literal }, i): [string, string][] => {
      const name = names[i]?.data;
      return name ? [[literal, name]] : [];
    }),
  );
}
