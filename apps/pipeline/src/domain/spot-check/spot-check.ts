/**
 * Gate 0 spot-check sheet (W04-5 AC 4; owner task O-10). Pure: the seed is injected and the RNG is
 * a seeded mulberry32, so the same seed and release always give the same sheet.
 */

export type SpotRow = Readonly<Record<string, unknown>>;
export type SpotTables = Readonly<Record<string, readonly SpotRow[]>>;

export const SPOT_CHECK_SIZE = 100;
export const SPOT_CHECK_COLUMNS = [
  'kanji',
  'keyword',
  'keyword_status',
  'core_readings',
  'components',
  'strokes',
  'word_1',
  'word_2',
  'ok',
  'note',
] as const;

/** mulberry32: a small seeded generator giving floats in [0, 1). */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cp = (s: string): number => s.codePointAt(0)!;

/** `count` distinct items by a partial Fisher-Yates shuffle; the input must already be sorted. */
export function sample<T>(items: readonly T[], count: number, seed: number): T[] {
  const rng = seededRng(seed);
  const pool = [...items];
  const n = Math.min(count, pool.length);
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(rng() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, n);
}

function keywordStatus(sourceVersion: string, source: string): string {
  if (source === 'kizuna-keywords') return sourceVersion.replace('keywords-', '');
  return 'placeholder';
}

function gloss(word: SpotRow): string {
  const senses =
    (word.senses as readonly { glosses: readonly { lang: string; text: string }[] }[]) ?? [];
  for (const s of senses) {
    const g = s.glosses.find((x) => x.lang === 'eng' || x.lang === 'en');
    if (g) return g.text;
  }
  return '';
}

/** The sheet's rows: 100 Jōyō kanji drawn by the seed, sorted by code point, two words each. */
export function spotCheckRows(
  tables: SpotTables,
  seed: number,
  size = SPOT_CHECK_SIZE,
): string[][] {
  const t = (name: string): readonly SpotRow[] => tables[name] ?? [];
  const joyo = t('kanji')
    .filter((k) => k.isJoyo === true)
    .map((k) => String(k.literal))
    .sort((a, b) => cp(a) - cp(b));
  const chosen = sample(joyo, size, seed).sort((a, b) => cp(a) - cp(b));
  const kanji = new Map(t('kanji').map((k) => [String(k.literal), k]));
  const keywords = new Map(t('item_keyword').map((k) => [String(k.itemId), k]));
  const glyph = new Map(t('component').map((c) => [String(c.slug), String(c.glyph)]));
  const words = new Map(t('word').map((w) => [Number(w.entSeq), w]));
  const readingsOf = new Map<string, SpotRow[]>();
  for (const r of t('reading')) {
    if (r.isCore !== true) continue;
    const list = readingsOf.get(String(r.kanjiLiteral)) ?? [];
    list.push(r);
    readingsOf.set(String(r.kanjiLiteral), list);
  }
  const componentsOf = new Map<string, SpotRow[]>();
  for (const c of t('kanji_component')) {
    const list = componentsOf.get(String(c.kanjiLiteral)) ?? [];
    list.push(c);
    componentsOf.set(String(c.kanjiLiteral), list);
  }
  const wordsOf = new Map<string, Set<number>>();
  for (const r of t('word_kanji')) {
    const set = wordsOf.get(String(r.kanjiLiteral)) ?? new Set<number>();
    set.add(Number(r.wordEntSeq));
    wordsOf.set(String(r.kanjiLiteral), set);
  }
  const rank = (w: SpotRow): [number, number, number] => [
    w.isCommon === true ? 0 : 1,
    typeof w.freqRank === 'number' ? w.freqRank : Number.MAX_SAFE_INTEGER,
    Number(w.entSeq),
  ];
  return chosen.map((k) => {
    const kw = keywords.get(k);
    const core = [...(readingsOf.get(k) ?? [])]
      .sort((a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0))
      .map(
        (r) => `${String(r.kind)}:${String(r.kana)}${r.okurigana ? `.${String(r.okurigana)}` : ''}`,
      )
      .join(' ');
    const components = [...(componentsOf.get(k) ?? [])]
      .sort((a, b) => Number(a.ord) - Number(b.ord))
      .map((c) => glyph.get(String(c.componentSlug)) ?? String(c.componentSlug));
    const picked = [...(wordsOf.get(k) ?? [])]
      .map((e) => words.get(e))
      .filter((w): w is SpotRow => w !== undefined)
      .sort((a, b) => {
        const x = rank(a);
        const y = rank(b);
        return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
      })
      .slice(0, 2)
      .map((w) => `${String(w.headword)}(${String(w.kana)}) ${gloss(w)}`.trim());
    return [
      k,
      kw ? String(kw.keyword) : '',
      kw ? keywordStatus(String(kw.sourceVersion), String(kw.source)) : '',
      core,
      [...new Set(components)].join(' '),
      String(kanji.get(k)?.strokes ?? ''),
      picked[0] ?? '',
      picked[1] ?? '',
      '',
      '',
    ];
  });
}

const quote = (s: string): string => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** The sheet as CSV text (header, one line per kanji, trailing newline). */
export function spotCheckCsv(tables: SpotTables, seed: number, size = SPOT_CHECK_SIZE): string {
  const lines = [SPOT_CHECK_COLUMNS as readonly string[], ...spotCheckRows(tables, seed, size)];
  return `${lines.map((r) => r.map(quote).join(',')).join('\n')}\n`;
}

/** Parses a `--seed` value: an integer in 0..0xFFFFFFFF, else an error (no silent wrap-around). */
export function parseSeed(text: string | undefined): number {
  const n = text !== undefined && /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isSafeInteger(n) || n > 0xffffffff)
    throw new Error(`--seed must be an integer from 0 to 4294967295, got ${String(text)}`);
  return n;
}
