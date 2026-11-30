/**
 * W03-1 unit tests: relations v1 (content.md §3.2; WP OPEN-Q Q1–Q4, all answered with option a).
 * Fixture: the 15-kanji golden input (mirrors src/import/__golden__/relations-fixture.json).
 * Also encodes Q5–Q7 and the 'Settled from the text' line (session 22).
 * Expected values are hand-computed (N = 15 Jōyō kanji in the fixture).
 */
import { describe, expect, it } from 'vitest';
import {
  PHONETIC_EXCEPTION_WEIGHT,
  RELATION_LICENSE,
  RELATION_SOURCE,
  RELATION_SOURCE_VERSION,
  SHARES_COMPONENT_THRESHOLD,
  SHARES_COMPONENT_TOP_K,
  VISUAL_THRESHOLD,
  VISUAL_TOP_K,
  componentIdf,
  computeRelations,
  positionJaccard,
  sameLayout,
  strokeCloseness,
  visualScore,
} from './index.ts';
import type { RelationInput, RelationRow, RelKanjiComponent } from './index.ts';

/** Same data as src/import/__golden__/relations-fixture.json (domain/ may not read files). */
type C = readonly [slug: string, position: string, role: string, depth: number];
const DECOMP: Record<string, readonly C[]> = {
  持: [
    ['扌', 'hen', 'semantic', 1],
    ['寺', 'tsukuri', 'phonetic', 1],
    ['土', 'none', 'unknown', 2],
    ['寸', 'none', 'unknown', 2],
  ],
  待: [
    ['彳', 'hen', 'semantic', 1],
    ['亻', 'none', 'unknown', 2],
    ['寺', 'tsukuri', 'phonetic', 1],
    ['土', 'kanmuri', 'unknown', 2],
    ['寸', 'ashi', 'unknown', 2],
  ],
  特: [
    ['牛', 'hen', 'semantic', 1],
    ['寺', 'tsukuri', 'phonetic', 1],
    ['土', 'kanmuri', 'unknown', 2],
    ['寸', 'ashi', 'unknown', 2],
  ],
  寺: [
    ['土', 'kanmuri', 'unknown', 1],
    ['寸', 'ashi', 'unknown', 1],
  ],
  青: [
    ['龶', 'kanmuri', 'unknown', 1],
    ['月', 'ashi', 'unknown', 1],
  ],
  清: [
    ['氵', 'hen', 'semantic', 1],
    ['青', 'tsukuri', 'phonetic', 1],
    ['龶', 'kanmuri', 'unknown', 2],
    ['月', 'ashi', 'unknown', 2],
  ],
  晴: [
    ['日', 'hen', 'semantic', 1],
    ['青', 'tsukuri', 'phonetic', 1],
    ['龶', 'none', 'unknown', 2],
    ['月', 'none', 'unknown', 2],
  ],
  精: [
    ['米', 'hen', 'semantic', 1],
    ['青', 'tsukuri', 'phonetic', 1],
    ['龶', 'kanmuri', 'unknown', 2],
    ['月', 'ashi', 'unknown', 2],
  ],
  請: [
    ['言', 'hen', 'semantic', 1],
    ['口', 'none', 'unknown', 2],
    ['青', 'tsukuri', 'phonetic', 1],
    ['龶', 'kanmuri', 'unknown', 2],
    ['月', 'ashi', 'unknown', 2],
  ],
  静: [
    ['青', 'hen', 'phonetic', 1],
    ['龶', 'kanmuri', 'unknown', 2],
    ['月', 'ashi', 'unknown', 2],
    ['争', 'tsukuri', 'unknown', 1],
  ],
  未: [
    ['木', 'none', 'unknown', 1],
    ['丿', 'none', 'unknown', 2],
  ],
  末: [
    ['木', 'none', 'unknown', 1],
    ['丿', 'none', 'unknown', 2],
  ],
};
const STROKES: Record<string, number> = {
  持: 9,
  待: 9,
  特: 10,
  寺: 6,
  青: 8,
  清: 11,
  晴: 12,
  精: 14,
  請: 15,
  静: 14,
  未: 5,
  末: 5,
  土: 3,
  士: 3,
  己: 3,
};
const READINGS: Record<string, readonly string[]> = {
  持: ['on:じ', 'kun:も'],
  待: ['on:たい', 'kun:ま'],
  特: ['on:とく'],
  寺: ['on:じ', 'kun:てら'],
  青: ['on:せい', 'on:しょう', 'kun:あお'],
  清: ['on:せい', 'on:しょう', 'kun:きよ'],
  晴: ['on:せい', 'kun:は'],
  精: ['on:せい', 'on:しょう'],
  請: ['on:せい', 'on:しん', 'kun:こ'],
  静: ['on:せい', 'on:じょう', 'kun:しず'],
  未: ['on:み'],
  末: ['on:まつ', 'on:ばつ', 'kun:すえ'],
  土: ['on:ど', 'on:と', 'kun:つち'],
  士: ['on:し'],
  己: ['on:こ', 'on:き', 'kun:おのれ'],
};
const LITERALS = Object.keys(STROKES);
const kanjiComponents: RelKanjiComponent[] = Object.entries(DECOMP).flatMap(([k, cs]) =>
  cs.map(([componentSlug, position, role, depth], i) => ({
    kanjiLiteral: k,
    componentSlug,
    position,
    role,
    depth,
    ord: i + 1,
  })),
);
const cur = (a: string, b: string) => ({
  a,
  b,
  reason: 'classic visual confusable',
  author: 'fixture',
});
const fixture: RelationInput = {
  kanji: LITERALS.map((literal) => ({ literal, strokes: STROKES[literal]!, isJoyo: true })),
  teachSet: LITERALS,
  components: [...new Set(kanjiComponents.map((c) => c.componentSlug))].map((slug) => ({
    slug,
    kanjiLiteral: slug in STROKES ? slug : null,
  })),
  kanjiComponents,
  readings: Object.entries(READINGS).flatMap(([kanjiLiteral, rs]) =>
    rs.map((x) => {
      const [kind, kana] = x.split(':') as [string, string];
      return { kanjiLiteral, kind, kana, isJoyo: true };
    }),
  ),
  curatedVisual: [
    cur('未', '末'),
    cur('土', '士'),
    cur('己', '已'),
    cur('已', '巳'),
    cur('己', '巳'),
  ],
};

const rows = computeRelations(fixture);
const ofKind = (rs: readonly RelationRow[], kind: string) => rs.filter((r) => r.kind === kind);
/** Undirected edges are stored once (Q: representation; see report); look up either orientation. */
const edge = (rs: readonly RelationRow[], kind: string, a: string, b: string) =>
  rs.filter(
    (r) =>
      r.kind === kind && ((r.fromId === a && r.toId === b) || (r.fromId === b && r.toId === a)),
  );
const directedEdge = (rs: readonly RelationRow[], kind: string, from: string, to: string) =>
  rs.find((r) => r.kind === kind && r.fromId === from && r.toId === to);
const compsOf = (k: string): readonly RelKanjiComponent[] =>
  fixture.kanjiComponents.filter((c) => c.kanjiLiteral === k);
const ln = Math.log;

describe('constants (Q1–Q4 a, §8.6)', () => {
  it('encodes the answered thresholds and provenance', () => {
    expect(SHARES_COMPONENT_THRESHOLD).toBe(0.15);
    expect(SHARES_COMPONENT_TOP_K).toBe(20);
    expect(VISUAL_THRESHOLD).toBe(0.5);
    expect(VISUAL_TOP_K).toBe(10);
    expect(PHONETIC_EXCEPTION_WEIGHT).toBe(0.25);
    expect(RELATION_SOURCE).toBe('kizuna-pipeline');
    expect(RELATION_SOURCE_VERSION).toBe('relations@1');
    expect(RELATION_LICENSE).toBe('CC BY-SA 4.0');
  });
});

describe('shares_component (AC 1, Q1 a)', () => {
  it('idf(c) = ln(N ÷ df(c))', () => {
    expect(componentIdf(2136, 1)).toBeCloseTo(ln(2136), 12);
    expect(componentIdf(15, 3)).toBeCloseTo(ln(5), 12);
    expect(componentIdf(15, 15)).toBe(0);
  });

  it('持 ↔ 待 is an undirected edge weighted by IDF Jaccard over all depths', () => {
    // shared {寺 df3, 土 df4, 寸 df4}; union adds 扌, 彳, 亻 (df1 each); N = 15.
    const shared = ln(15 / 3) + 2 * ln(15 / 4);
    const expected = shared / (shared + 3 * ln(15)); // 0.343614…
    const e = edge(rows, 'shares_component', '持', '待');
    expect(e).toHaveLength(1);
    expect(e[0]!.weight).toBeCloseTo(expected, 9);
    expect(e[0]!.weight).toBeCloseTo(0.34361437858, 9);
    expect(e[0]!.directed).toBe(false);
  });

  it('counts nested components (depth 2) once per kanji: 持 ↔ 寺 shares 土 and 寸', () => {
    const shared = 2 * ln(15 / 4);
    const expected = shared / (shared + ln(15) + ln(15 / 3)); // union adds 扌 and 寺
    const e = edge(rows, 'shares_component', '持', '寺');
    expect(e).toHaveLength(1);
    expect(e[0]!.weight).toBeCloseTo(expected, 9);
    expect(e[0]!.weight).toBeCloseTo(0.37976034455, 9);
  });

  it('names the shared components in evidence, sorted by code point', () => {
    const e = edge(rows, 'shares_component', '持', '待')[0]!;
    expect((e.evidence as { shared: string[] }).shared).toEqual(['土', '寸', '寺']);
  });

  it('has no edge between kanji with no shared component', () => {
    expect(edge(rows, 'shares_component', '持', '青')).toHaveLength(0);
    expect(edge(rows, 'shares_component', '土', '士')).toHaveLength(0);
  });

  it('drops edges with weight below 0.15', () => {
    // A {x, u1, u2, u3}, B {x, v1, v2, v3}; x in 10 of N = 20; u*, v* unique.
    // weight = ln2 / (ln2 + 6 ln20) ≈ 0.0365 < 0.15.
    const k = (i: number) => String.fromCodePoint(0x4e00 + i);
    const kanji = Array.from({ length: 20 }, (_, i) => ({
      literal: k(i),
      strokes: 5,
      isJoyo: true,
    }));
    const kc: RelKanjiComponent[] = [];
    for (let i = 0; i < 10; i++)
      kc.push({
        kanjiLiteral: k(i),
        componentSlug: 'x',
        position: 'none',
        role: 'unknown',
        depth: 1,
        ord: 1,
      });
    for (const [i, p] of [
      [0, 'u'],
      [1, 'v'],
    ] as const)
      for (let j = 1; j <= 3; j++)
        kc.push({
          kanjiLiteral: k(i),
          componentSlug: `${p}${j}`,
          position: 'none',
          role: 'unknown',
          depth: 2,
          ord: j + 1,
        });
    const out = computeRelations({
      kanji,
      teachSet: [k(0), k(1)],
      components: [],
      kanjiComponents: kc,
      readings: [],
      curatedVisual: [],
    });
    expect(edge(out, 'shares_component', k(0), k(1))).toHaveLength(0);
  });
});

describe('visual_similar terms (AC 2, Q2 a)', () => {
  it('position-aware Jaccard over depth-1 (component, position) pairs', () => {
    // 持 {(扌,hen),(寺,tsukuri)} vs 特 {(牛,hen),(寺,tsukuri)}: 1 shared of 3.
    expect(positionJaccard(compsOf('持'), compsOf('特'))).toBeCloseTo(1 / 3, 12);
    // depth-2 土/寸 ignored; 未/末 both {(木,none)}.
    expect(positionJaccard(compsOf('未'), compsOf('末'))).toBe(1);
    // 清 has 青 as tsukuri, 静 has 青 as hen: same component, different position.
    expect(positionJaccard(compsOf('清'), compsOf('静'))).toBe(0);
  });

  it('same layout = 1 when depth-1 position sequences are equal, else 0', () => {
    expect(sameLayout(compsOf('持'), compsOf('特'))).toBe(1);
    expect(sameLayout(compsOf('清'), compsOf('静'))).toBe(1); // hen, tsukuri both
    expect(sameLayout(compsOf('持'), compsOf('寺'))).toBe(0); // hen,tsukuri vs kanmuri,ashi
    expect(sameLayout(compsOf('寺'), compsOf('青'))).toBe(1); // kanmuri, ashi both
  });

  it('stroke closeness = 1 − |Δ| ÷ max', () => {
    expect(strokeCloseness(9, 10)).toBeCloseTo(0.9, 12);
    expect(strokeCloseness(10, 9)).toBeCloseTo(0.9, 12);
    expect(strokeCloseness(11, 14)).toBeCloseTo(11 / 14, 12);
    expect(strokeCloseness(5, 5)).toBe(1);
  });

  it('score = 0.5·J + 0.3·layout + 0.2·closeness', () => {
    expect(visualScore({ jaccard: 1 / 3, sameLayout: 1, strokeCloseness: 0.9 })).toBeCloseTo(
      0.6466666667,
      9,
    );
    expect(visualScore({ jaccard: 0, sameLayout: 0, strokeCloseness: 0 })).toBe(0);
    expect(visualScore({ jaccard: 1, sameLayout: 1, strokeCloseness: 1 })).toBeCloseTo(1, 12);
  });
});

describe('visual_similar edges (AC 2)', () => {
  it('持 ↔ 特 is computed with score 0.64667 and evidence naming each term', () => {
    const e = edge(rows, 'visual_similar', '持', '特');
    expect(e).toHaveLength(1);
    expect(e[0]!.origin).toBe('computed');
    expect(e[0]!.weight).toBeCloseTo(0.5 / 3 + 0.3 + 0.2 * 0.9, 9);
    expect(e[0]!.directed).toBe(false);
    const ev = e[0]!.evidence as Record<string, number>;
    expect(ev['jaccard']).toBeCloseTo(1 / 3, 9);
    expect(ev['sameLayout']).toBe(1);
    expect(ev['strokeCloseness']).toBeCloseTo(0.9, 9);
  });

  it('清 ↔ 晴 scores 0.65', () => {
    const e = edge(rows, 'visual_similar', '清', '晴');
    expect(e).toHaveLength(1);
    expect(e[0]!.weight).toBeCloseTo(0.5 / 3 + 0.3 + 0.2 * (1 - 1 / 12), 9);
  });

  it('清 ↔ 静 (0.457, below 0.5) gets no edge', () => {
    expect(edge(rows, 'visual_similar', '清', '静')).toHaveLength(0);
  });

  it('every computed edge is strictly above the threshold', () => {
    for (const r of ofKind(rows, 'visual_similar').filter((r) => r.origin === 'computed'))
      expect(r.weight).toBeGreaterThan(VISUAL_THRESHOLD);
  });

  it('a score of exactly 0.5 gets no edge: 土 ↔ 己 (Q5: each is itself at whole; J 0, layout 1, strokes 1)', () => {
    expect(edge(rows, 'visual_similar', '土', '己')).toHaveLength(0);
    expect(edge(rows, 'visual_similar', '士', '己')).toHaveLength(0);
  });

  it('curated pairs are added once with origin curated and weight 1.0, whatever the score (Q6)', () => {
    // 未 ↔ 末 also scores 1.0; 土 ↔ 士 scores 0.5 (Q5), below the threshold.
    for (const [a, b] of [
      ['未', '末'],
      ['土', '士'],
    ] as const) {
      const e = edge(rows, 'visual_similar', a, b);
      expect(e).toHaveLength(1);
      expect(e[0]!.origin).toBe('curated');
      expect(e[0]!.weight).toBe(1);
      expect(e[0]!.directed).toBe(false);
    }
  });

  it('keeps the computed score of a curated pair in evidence (Q5, Q6)', () => {
    const ev = (a: string, b: string) =>
      edge(rows, 'visual_similar', a, b)[0]!.evidence as Record<string, number>;
    // 土 and 士: no depth-1 components, so each is {(itself, whole)}: J 0, layout 1, strokes 1.
    expect(ev('土', '士')['jaccard']).toBe(0);
    expect(ev('土', '士')['sameLayout']).toBe(1);
    expect(ev('土', '士')['strokeCloseness']).toBe(1);
    expect(ev('土', '士')['score']).toBeCloseTo(0.5, 12);
    expect(ev('未', '末')['score']).toBeCloseTo(1, 12);
  });

  it('a curated pair listed twice (both orders) yields one row', () => {
    const out = computeRelations({
      ...fixture,
      curatedVisual: [
        ...fixture.curatedVisual,
        { a: '末', b: '未', reason: 'dup', author: 'test' },
        { a: '士', b: '土', reason: 'dup', author: 'test' },
      ],
    });
    expect(edge(out, 'visual_similar', '未', '末')).toHaveLength(1);
    expect(edge(out, 'visual_similar', '土', '士')).toHaveLength(1);
  });

  it('skips curated pairs with an endpoint outside the teach set (己 ↔ 已, 己 ↔ 巳, 已 ↔ 巳; Q7)', () => {
    expect(rows.some((r) => ['已', '巳'].includes(r.fromId) || ['已', '巳'].includes(r.toId))).toBe(
      false,
    );
  });

  it('caps at 10 per kanji, breaking score ties by code point', () => {
    // 13 kanji with identical depth-1 structure and strokes: every pair scores 1.0.
    const k = (i: number) => String.fromCodePoint(0x4e00 + i);
    const kanji = Array.from({ length: 13 }, (_, i) => ({
      literal: k(i),
      strokes: 8,
      isJoyo: true,
    }));
    const kc: RelKanjiComponent[] = kanji.flatMap(({ literal }) => [
      {
        kanjiLiteral: literal,
        componentSlug: 'a',
        position: 'hen',
        role: 'unknown',
        depth: 1,
        ord: 1,
      },
      {
        kanjiLiteral: literal,
        componentSlug: 'b',
        position: 'tsukuri',
        role: 'unknown',
        depth: 1,
        ord: 2,
      },
    ]);
    // Padding Jōyō kanji outside the teach set keep idf > 0 (N = 20, df = 13).
    const padding = Array.from({ length: 7 }, (_, i) => ({
      literal: k(100 + i),
      strokes: 1,
      isJoyo: true,
    }));
    const out = computeRelations({
      kanji: [...kanji, ...padding],
      teachSet: kanji.map((x) => x.literal),
      components: [],
      kanjiComponents: kc,
      readings: [],
      curatedVisual: [],
    });
    const vis = ofKind(out, 'visual_similar');
    const partners = (x: string) =>
      vis
        .filter((r) => r.fromId === x || r.toId === x)
        .map((r) => (r.fromId === x ? r.toId : r.fromId));
    for (const { literal } of kanji) expect(partners(literal).length).toBeLessThanOrEqual(10);
    // The lowest code point keeps its 10 lowest-code-point neighbours.
    expect([...partners(k(0))].sort()).toEqual(Array.from({ length: 10 }, (_, i) => k(i + 1)));
  });
});

describe('phonetic_series (AC 3, Q3 a)', () => {
  it('青 → 清 晴 精 請 静 are directed edges of weight 1 matched on せい', () => {
    for (const to of ['清', '晴', '精', '請', '静']) {
      const e = directedEdge(rows, 'phonetic_series', '青', to);
      expect(e, to).toBeDefined();
      expect(e!.directed).toBe(true);
      expect(e!.weight).toBe(1);
      expect(e!.origin).toBe('computed');
      const ev = e!.evidence as Record<string, unknown>;
      expect(ev['component']).toBe('青');
      expect(ev['matchedReading']).toBe('せい');
      expect(ev['exception']).toBeFalsy();
    }
    expect(directedEdge(rows, 'phonetic_series', '清', '青')).toBeUndefined();
  });

  it('寺 → 持 matches (じ); 寺 → 待 and 寺 → 特 are flagged exceptions of weight 0.25', () => {
    expect(directedEdge(rows, 'phonetic_series', '寺', '持')?.weight).toBe(1);
    for (const to of ['待', '特']) {
      const e = directedEdge(rows, 'phonetic_series', '寺', to);
      expect(e, to).toBeDefined();
      expect(e!.weight).toBe(0.25);
      expect((e!.evidence as Record<string, unknown>)['exception']).toBe(true);
    }
  });

  it('creates no series for non-phonetic roles', () => {
    // 土 is a component of 持 with role unknown.
    expect(directedEdge(rows, 'phonetic_series', '土', '持')).toBeUndefined();
  });

  const series = (
    memberReadings: { kana: string; isJoyo: boolean }[],
    headJoyo = true,
  ): RelationInput => ({
    kanji: [
      { literal: '青', strokes: 8, isJoyo: true },
      { literal: '清', strokes: 11, isJoyo: true },
    ],
    teachSet: ['青', '清'],
    components: [{ slug: '青', kanjiLiteral: '青' }],
    kanjiComponents: [
      {
        kanjiLiteral: '清',
        componentSlug: '青',
        position: 'tsukuri',
        role: 'phonetic',
        depth: 1,
        ord: 1,
      },
    ],
    readings: [
      { kanjiLiteral: '青', kind: 'on', kana: 'せい', isJoyo: headJoyo },
      ...memberReadings.map((r) => ({ kanjiLiteral: '清', kind: 'on', ...r })),
    ],
    curatedVisual: [],
  });

  it('ignores voicing: せい matches ぜい', () => {
    const e = directedEdge(
      computeRelations(series([{ kana: 'ぜい', isJoyo: true }])),
      'phonetic_series',
      '青',
      '清',
    );
    expect(e?.weight).toBe(1);
  });

  it("only the member's Jōyō on'yomi count", () => {
    const e = directedEdge(
      computeRelations(series([{ kana: 'せい', isJoyo: false }])),
      'phonetic_series',
      '青',
      '清',
    );
    expect(e?.weight).toBe(0.25);
    expect((e?.evidence as Record<string, unknown>)['exception']).toBe(true);
  });

  it("uses all of the head's on'yomi, Jōyō or not", () => {
    const e = directedEdge(
      computeRelations(series([{ kana: 'せい', isJoyo: true }], false)),
      'phonetic_series',
      '青',
      '清',
    );
    expect(e?.weight).toBe(1);
  });

  it('skips components with no kanji (no series head)', () => {
    const input = series([{ kana: 'せい', isJoyo: true }]);
    const out = computeRelations({ ...input, components: [{ slug: '青', kanjiLiteral: null }] });
    expect(ofKind(out, 'phonetic_series')).toHaveLength(0);
  });
});

describe('every row (AC 4)', () => {
  it('carries origin, evidence and provenance relations@1 / CC BY-SA 4.0', () => {
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(['computed', 'curated']).toContain(r.origin);
      expect(r.evidence).toBeTruthy();
      expect(r.source).toBe('kizuna-pipeline');
      expect(r.sourceVersion).toBe('relations@1');
      expect(r.license).toBe('CC BY-SA 4.0');
      expect(r.fromType).toBe('kanji');
      expect(r.toType).toBe('kanji');
      expect(r.fromId).not.toBe(r.toId);
      expect(fixture.teachSet).toContain(r.fromId);
      expect(fixture.teachSet).toContain(r.toId);
    }
  });

  it('stores undirected edges once, from the lower code point, directed false', () => {
    for (const r of rows.filter((r) => r.kind !== 'phonetic_series'))
      expect(r.directed).toBe(false);
    for (const r of rows.filter((r) => !r.directed))
      expect(r.fromId.codePointAt(0)!).toBeLessThan(r.toId.codePointAt(0)!);
  });

  it('only emits the three v1 kinds', () => {
    expect(new Set(rows.map((r) => r.kind))).toEqual(
      new Set(['shares_component', 'visual_similar', 'phonetic_series']),
    );
  });
});
