// W10-1 AC 1-5: the track of new kanji, its lessons, and what the planner offers of it. The rules
// are worked out here again from the rows, and not taken from the curriculum.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { parseSimSnapshot, type ReleaseRows } from '@kizuna/content';
import { sessionItemSchema } from '@kizuna/contracts';
import type { SnapshotTrace } from '@kizuna/memory';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  defaultTrack,
  LOOK_ALIKE_SCORE,
  offerNew,
  planSession,
  type PlannerConfig,
  type TrackKanji,
} from '../src/index.js';
import { fixtureRows, indexOf } from './fixture.js';
import { anyLearner, release as ix } from './learners.js';

const rows = fixtureRows();

interface Small {
  /** Kanji, rank (or -) and grade (8 when left out): "木1 林2 森-:1". */
  readonly kanji: string;
  /** Kanji, part and depth (1 when left out): "森林 林木 森木2". What is not in `kanji` is a shape. */
  readonly parts?: string;
  /** Two kanji and the weight (1 when left out): "土士 丁七0.89". */
  readonly alike?: string;
  readonly notSchool?: string;
}
const words = (list: string) => list.split(' ').filter((word) => word !== '');
const smallRows = ({ kanji, parts = '', alike = '', notSchool = '' }: Small): ReleaseRows => {
  const kanjiRows = words(kanji).map((word) => {
    const [literal] = [...word] as [string];
    const [rank, grade = 8] = word.slice(literal.length).split(':');
    const own = { literal, freqRank: rank === '-' ? null : Number(rank), grade: Number(grade) };
    return { ...rows.kanji[0]!, ...own, isJoyo: !notSchool.includes(literal) };
  });
  const isKanji = new Set(kanjiRows.map((k) => k.literal));
  return {
    ...{ radical: [], reading: [], word: [], wordKanji: [], featureTag: [], idRedirect: [] },
    itemKeyword: [],
    kanji: kanjiRows,
    component: [...new Set(words(parts).map((word) => word[1]!))].map((part) => ({
      ...rows.component[0]!,
      ...{ slug: `slug-${part}`, glyph: part, kanjiLiteral: isKanji.has(part) ? part : null },
    })),
    kanjiComponent: words(parts).map((word, ord) => ({
      ...rows.kanjiComponent[0]!,
      ...{ kanjiLiteral: word[0]!, componentSlug: `slug-${word[1]!}`, ord },
      depth: Number(word[2] ?? 1),
    })),
    relation: words(alike).map((word) => ({
      ...rows.relation[0]!,
      ...{ fromId: word[0]!, toId: word[1]!, weight: Number(word.slice(2) || 1) },
    })),
  };
};
const smallTrack = (small: Small) => defaultTrack(indexOf(smallRows(small)));

const text = (track: readonly Pick<TrackKanji, 'literal'>[]) =>
  track.map((k) => k.literal).join('');
const lessonsOf = (track: readonly TrackKanji[]) => {
  const lessons: TrackKanji[][] = [];
  for (const k of track) (lessons[k.lesson.number - 1] ??= []).push(k);
  return lessons;
};
/** Kanji without parts, the most common first. */
const PLAIN = Array.from({ length: 60 }, (_, i) => String.fromCodePoint(0x4e00 + i));
const plain = (count: number) =>
  Array.from({ length: count }, (_, i) => `${PLAIN[i]!}${i + 1}`).join(' ');

const strongPairs = (rows: ReleaseRows): Map<string, Set<string>> => {
  const school = new Set(rows.kanji.filter((k) => k.isJoyo).map((k) => k.literal));
  const pairs = new Map([...school].map((k) => [k, new Set<string>()]));
  for (const { kind, fromId, toId, weight } of rows.relation) {
    if (kind !== 'visual_similar' || weight < 0.9) continue;
    if (!school.has(fromId) || !school.has(toId)) continue;
    pairs.get(fromId)!.add(toId);
    pairs.get(toId)!.add(fromId);
  }
  return pairs;
};

/** Everything a track must keep, whatever the release. */
function checkTrack(rows: ReleaseRows, track: readonly TrackKanji[]): void {
  const placeOf = new Map(track.map((k, i) => [k.literal, i]));
  const school = rows.kanji.filter((k) => k.isJoyo).map((k) => k.literal);
  expect([...placeOf.keys()].sort()).toEqual(school.sort());
  expect(track).toHaveLength(school.length);

  const kanjiOfSlug = new Map(rows.component.map((c) => [c.slug, c.kanjiLiteral]));
  const partsOf = new Map<string, string[]>(school.map((k) => [k, []]));
  for (const { kanjiLiteral, componentSlug } of rows.kanjiComponent) {
    const part = kanjiOfSlug.get(componentSlug);
    if (part && part !== kanjiLiteral && placeOf.has(part)) partsOf.get(kanjiLiteral)?.push(part);
  }
  const early = track.filter((k, i) => partsOf.get(k.literal)!.some((p) => placeOf.get(p)! > i));
  expect(text(early), 'come before one of their parts').toBe('');

  const pairs = strongPairs(rows);
  for (const { literal, lookAlikes } of track) {
    const inOrder = [...pairs.get(literal)!].sort((a, b) => placeOf.get(a)! - placeOf.get(b)!);
    if (inOrder.length > 0 || lookAlikes.length > 0) expect(lookAlikes).toEqual(inOrder);
  }

  const lessons = lessonsOf(track);
  const places = lessons.flatMap((lesson, n) =>
    lesson.map((_, i) => ({ number: n + 1, position: i + 1, size: lesson.length })),
  );
  expect(track.map((k) => k.lesson)).toEqual(places);
  let end = 0;
  for (const lesson of lessons) {
    end += lesson.length;
    expect(lesson.length).toBeLessThanOrEqual(8);
    const clashes = (k: string) => lesson.some((other) => pairs.get(k)!.has(other.literal));
    expect(text(lesson.filter((k) => clashes(k.literal))), 'look-alikes in one lesson').toBe('');
    if (lesson.length >= 5) continue;
    // Too short: then nothing that is left may go in.
    const from = end;
    const canGoIn = track.slice(end).filter(({ literal }) => {
      const missing = partsOf.get(literal)!.filter((p) => placeOf.get(p)! >= from);
      return ![literal, ...missing].some(clashes);
    });
    expect(text(canGoIn), `lesson ${lesson[0]!.lesson.number} has room for`).toBe('');
  }
}

/** What may start, by the rule itself. */
const mayStart = (unmet: readonly TrackKanji[], notYetYoung: ReadonlySet<string>) => {
  const holding = new Set(notYetYoung);
  return unmet.filter(({ literal, lookAlikes }) => {
    const waits = lookAlikes.some((l) => holding.has(l));
    holding.add(literal);
    return !waits;
  });
};

describe('the order of the track (AC1)', () => {
  it('goes by rank, then grade, then code unit; kanji without a rank come last', () => {
    // Code units: 丙 4e19, U+20B9F d842, U+FA11 fa11.
    const kanji = '\ufa11- \u{20b9f}- 丙- 乙-:1 丁9 戊9:2 己2';
    expect(text(smallTrack({ kanji }))).toBe('己戊丁乙丙\u{20b9f}\ufa11');
  });

  it('puts the parts of a kanji before it, at every depth', () => {
    const kanji = '人1 森2 日3 明4 林50 木60 月90';
    const parts = '森林 森木2 林木 明日 明月';
    expect(text(smallTrack({ kanji, parts }))).toBe('人木林森日月明');
  });

  it('counts a part inside a part that is no kanji, and leaves out other than school kanji', () => {
    const small = { kanji: '国1 語2 口80 乚3', parts: '語⺀ 語口2 国乚', notSchool: '乚' };
    expect(text(smallTrack(small))).toBe('国口語');
  });

  it('passes over a kanji that is listed as its own part', () => {
    expect(text(smallTrack({ kanji: '甲1 乙2', parts: '乙乙 甲乙' }))).toBe('乙甲');
  });

  it('stops with an error that names the kanji of a loop', () => {
    const kanji = '一1 甲2 乙3 丙4';
    expect(() => smallTrack({ kanji, parts: '甲乙 乙甲' })).toThrow(/甲.*乙|乙.*甲/);
    const three = () => smallTrack({ kanji, parts: '甲乙 乙丙 丙甲' });
    for (const literal of '甲乙丙') expect(three).toThrow(literal);
  });
});

describe('lessons (AC2)', () => {
  it('cuts unrelated kanji into lessons of 5 to 8, in their order; only the last is shorter', () => {
    for (let count = 0; count <= 30; count++) {
      const small = smallRows({ kanji: plain(count) });
      const track = defaultTrack(indexOf(small));
      expect(text(track)).toBe(PLAIN.slice(0, count).join(''));
      checkTrack(small, track);
    }
  });

  it('brings a kanji with the same part forward into the lesson, but not from far away', () => {
    const [first, near, far] = [PLAIN[0]!, PLAIN[12]!, PLAIN[44]!];
    const parts = `${first}氵 ${near}氵 ${far}氵`;
    const lesson = text(lessonsOf(smallTrack({ kanji: plain(45), parts }))[0]!);
    expect([first, near, far].map((k) => lesson.includes(k))).toEqual([true, true, false]);
  });

  it('keeps a strong pair apart, even if a lesson is then short', () => {
    const small = smallRows({ kanji: plain(12), alike: PLAIN[1]! + PLAIN[0]! });
    const track = defaultTrack(indexOf(small));
    checkTrack(small, track);
    const lessonOf = (literal: string) => track.find((k) => k.literal === literal)!.lesson.number;
    expect([PLAIN[0]!, PLAIN[1]!].map(lessonOf)).toEqual([1, 2]);

    expect(smallTrack({ kanji: '未1 末2', alike: '未末' })).toEqual([
      { literal: '未', lesson: { number: 1, position: 1, size: 1 }, lookAlikes: ['末'] },
      { literal: '末', lesson: { number: 2, position: 1, size: 1 }, lookAlikes: ['未'] },
    ]);
  });

  it('counts pairs of school kanji from 0.9 on, in either direction, in track order', () => {
    expect(LOOK_ALIKE_SCORE).toBe(0.9);
    const track = smallTrack({
      kanji: '本1 末2 未3 丁4 七5 朩6',
      alike: '未末0.9 末本 本未 本末 丁七0.89 本朩',
      notSchool: '朩',
    });
    const alike = Object.fromEntries(track.map((k) => [k.literal, k.lookAlikes.join('')]));
    expect(alike).toEqual({ 本: '末未', 末: '本未', 未: '本末', 丁: '', 七: '' });
  });
});

describe('what may start (AC3)', () => {
  const k = (literal: string, lookAlikes = '') => ({ literal, lookAlikes: [...lookAlikes] });
  const offered = (unmet: readonly ReturnType<typeof k>[], notYetYoung = '') =>
    text(offerNew(unmet, new Set(notYetYoung)));

  it('holds back the second of a pair until the first is Young; the next ones move up', () => {
    expect(offered([k('土', '士'), k('一'), k('士', '土'), k('二')])).toBe('土一二');
    expect(offered([k('一'), k('士', '土'), k('二')], '土')).toBe('一二');
    expect(offered([k('一'), k('士', '土'), k('二')], '一')).toBe('一士二');
    expect(offered([k('士', '土')])).toBe('士');
  });

  it('a kanji that is held back itself still holds back a later one', () => {
    expect(offered([k('甲', '乙'), k('乙', '甲丙'), k('丙', '乙')])).toBe('甲');
  });
});

/** Any acyclic release; which kanji are parts has nothing to do with how common they are. */
const anyRows = fc
  .array(
    fc.record({
      freqRank: fc.option(fc.integer({ min: 1, max: 60 }), { freq: 5 }),
      grade: fc.integer({ min: 1, max: 8 }),
      parts: fc.array(fc.nat({ max: 60 }), { maxLength: 3 }),
      /** Parts that are no kanji. */
      shapes: fc.subarray(['氵', '⺀', '艹']),
      alike: fc.array(fc.tuple(fc.nat(), fc.constantFrom(0.5, 0.89, 0.9, 1)), { maxLength: 2 }),
    }),
    { maxLength: 60, size: 'max' },
  )
  .map((list) => {
    const literals = list.map((_, i) => String.fromCodePoint(0x4e00 + ((i * 37) % 101)));
    // Kanji i has parts from before it in the list, now and then itself, and all of their parts.
    const direct = list.map(({ parts }, i) => parts.map((p) => p % (i + 1)));
    const deeper: Set<number>[] = [];
    direct.forEach((own, i) => {
      deeper.push(new Set(own.filter((p) => p < i).flatMap((p) => [...direct[p]!, ...deeper[p]!])));
    });
    const each = (words: (i: number) => readonly string[]) => list.flatMap((_, i) => words(i));
    const name = (i: number) => literals[i]!;
    return smallRows({
      kanji: list.map((k, i) => `${name(i)}${k.freqRank ?? '-'}:${k.grade}`).join(' '),
      parts: each((i) => [
        ...[...list[i]!.shapes, ...direct[i]!.map(name)].map((part) => name(i) + part),
        ...[...deeper[i]!].map((part) => `${name(i)}${name(part)}2`),
      ]).join(' '),
      alike: each((i) =>
        list[i]!.alike.map(([j, weight]) => [j % list.length, weight] as const)
          .filter(([j]) => j !== i)
          .map(([j, weight]) => `${name(i)}${name(j)}${weight}`),
      ).join(' '),
    });
  });
const mixed = (rows: ReleaseRows): ReleaseRows => ({
  ...rows,
  kanji: rows.kanji.toReversed(),
  component: rows.component.toReversed(),
  kanjiComponent: rows.kanjiComponent.toReversed(),
  relation: rows.relation.toReversed(),
});

/** Starts a few kanji a day; each is Young the next day. Returns the kanji never met. */
function learnAll(track: readonly TrackKanji[], perDay: number, notYetYoung: Set<string>) {
  let unmet = track.filter((k) => !notYetYoung.has(k.literal));
  for (;;) {
    const started = new Set(offerNew(unmet, notYetYoung).slice(0, perDay));
    if (started.size === 0 && notYetYoung.size === 0) return unmet;
    unmet = unmet.filter((k) => !started.has(k));
    notYetYoung = new Set([...started].map((k) => k.literal));
  }
}

describe('random releases (AC1-3)', () => {
  it('a track keeps every rule, and the order of the rows does not matter', () => {
    const keepsRules = fc.property(anyRows, (rows) => {
      const track = defaultTrack(indexOf(rows));
      checkTrack(rows, track);
      expect(defaultTrack(indexOf(mixed(rows)))).toEqual(track);
    });
    fc.assert(keepsRules, { numRuns: 200 });
  });

  it('only look-alikes wait, and nothing waits for ever', () => {
    const stage = fc.constantFrom('unmet', 'unmet', 'learning', 'young');
    const state = fc.array(stage, { minLength: 60, maxLength: 60 });
    const keepsRules = fc.property(anyRows, state, fc.integer({ min: 1, max: 8 }), (rows, s, n) => {
      const track = defaultTrack(indexOf(rows));
      const unmet = track.filter((_, i) => s[i] === 'unmet');
      const learning = new Set(track.filter((_, i) => s[i] === 'learning').map((k) => k.literal));
      expect(offerNew(unmet, learning)).toEqual(mayStart(unmet, learning));
      expect(text(learnAll(track, n, learning))).toBe('');
    });
    fc.assert(keepsRules, { numRuns: 200 });
  });
});

describe('the track of the real release (AC1-2)', () => {
  it('keeps every rule; only the last lesson is short', () => {
    const track = defaultTrack(ix);
    checkTrack(rows, track);
    const { number: last } = track.at(-1)!.lesson;
    expect(track.filter((k) => k.lesson.size < 5 && k.lesson.number !== last)).toEqual([]);
    expect(defaultTrack(indexOf(mixed(rows)))).toEqual(track);
    expect(text(learnAll(track, 5, new Set()))).toBe('');
  });

  it('has common kanji first', () => {
    const byRank = rows.kanji.toSorted((a, b) => (a.freqRank ?? 1e9) - (b.freqRank ?? 1e9));
    const common = new Set(byRank.slice(0, 600).map((k) => k.literal));
    const early = defaultTrack(ix).slice(0, 600);
    expect(early.filter((k) => common.has(k.literal)).length).toBeGreaterThanOrEqual(500);
  });

  it('the simulation has the same track: rerun `pnpm sim:snapshot` after a change (AC6)', () => {
    const file = new URL(`../../../content/sim/curriculum-${ix.semver}.json.gz`, import.meta.url);
    const { kanji } = parseSimSnapshot(JSON.parse(gunzipSync(readFileSync(file)).toString()));
    expect(kanji.map((k) => [k.literal, k.lookAlikes ?? []])).toEqual(
      defaultTrack(ix).map((k) => [k.literal, k.lookAlikes]),
    );
  });

  it('golden: the first 20 lessons', async () => {
    const lessons = lessonsOf(defaultTrack(ix)).slice(0, 20).map(text);
    const golden = JSON.stringify({ release: ix.semver, lessons }, null, 2);
    await expect(golden).toMatchFileSnapshot('__golden__/track.json');
  });
});

const DAY = 86_400_000;
const NOW = new Date('2026-12-31T12:00:00.000Z');
const later = (days: number) => new Date(NOW.getTime() + days * DAY);
const known = (literals: Iterable<string>, over: Partial<SnapshotTrace> = {}): SnapshotTrace[] =>
  [...literals].map((itemId) => ({
    ...{ id: `t-${itemId}`, itemType: 'kanji', itemId, facet: 'meaning', stage: 'young' },
    ...{ state: 'graduated', step: 'typed', startedAt: later(-40), dueAt: later(60) },
    ...{ reviewAt: later(60), missedDays: 0 },
    belief: { recall: 0.9, alpha: 1, beta: 1, low: 0, high: 1, sd: 0.1 },
    ...over,
  }));
/** The goal "clear all due", so only the daily limit stops new kanji. */
const plan = (traces: readonly SnapshotTrace[], newPerDayMax = 5, release = ix) => {
  const config: PlannerConfig = {
    ...{ budgetSeconds: null, dailyGoalSeconds: null, newPerDayMax, speeds: [], retention: 0.9 },
    learningDay: (from, n) => new Date((Math.floor(from.getTime() / DAY) + n) * DAY),
  };
  return planSession({ traces }, release, config, NOW, 1).items;
};
const newIn = (items: ReturnType<typeof plan>) =>
  items.filter((i) => i.reason === 'NEW').map((i) => i.itemId);
const allBut = (track: readonly TrackKanji[], ...left: string[]) =>
  track.map((k) => k.literal).filter((k) => !left.includes(k));

describe('the planner follows the track (AC3-5)', () => {
  const track = () => defaultTrack(ix);

  it.each(['土士', '馬鳥', '上下'])('%s: the second waits until the first is Young', (pair) => {
    const [first, second] = track()
      .filter((k) => pair.includes(k.literal))
      .map((k) => k.literal);
    const others = track()
      .slice(-3)
      .map((k) => k.literal);
    const young = known(allBut(track(), first!, second!, ...others));
    const starts = (...traces: SnapshotTrace[]) => newIn(plan([...young, ...traces]));
    expect(starts()).toEqual([first, ...others]);
    expect(starts(...known([first!], { stage: 'learning' }))).toEqual(others);
    expect(starts(...known([first!]))).toEqual([second, ...others]);
    expect(starts(...known([second!], { stage: 'learning' }))).toEqual(others);
  });

  it('never starts two look-alikes in the same session', () => {
    const groups = ['土士', '未末本', '由甲申', '上下', '馬鳥'];
    const firsts = groups.map((g) => track().find((k) => g.includes(k.literal))!.literal);
    const unmet = groups.join('');
    const started = newIn(plan(known(allBut(track(), ...unmet)), 12));
    expect(started).toEqual(allBut(track()).filter((k) => firsts.includes(k)));
  });

  it('a look-alike that the release cannot ask about holds nothing back', () => {
    const [first, second] = track().filter((k) => '馬鳥'.includes(k.literal));
    const without = indexOf({
      ...rows,
      kanji: rows.kanji.map((k) => (k.literal === first!.literal ? { ...k, meanings: [] } : k)),
      itemKeyword: rows.itemKeyword.filter((k) => k.itemId !== first!.literal),
    });
    const young = known(allBut(track(), first!.literal, second!.literal));
    expect(newIn(plan(young, 5, without))).toEqual([second!.literal]);
    const met = known([first!.literal], { stage: 'learning' });
    expect(newIn(plan([...young, ...met], 5, without))).toEqual([second!.literal]);
  });

  it('a learner of the old order keeps every trace and goes on with the first unmet kanji', () => {
    const old = rows.kanji
      .toSorted((a, b) => a.grade! - b.grade! || (a.freqRank ?? 1e9) - (b.freqRank ?? 1e9))
      .slice(0, 100)
      .map((k) => k.literal);
    const due = known(old.slice(0, 20), { reviewAt: later(-1) });
    const traces = [...due, ...known(old.slice(20))];
    const before = structuredClone(traces);
    const items = plan(traces);
    expect(traces).toEqual(before);
    const reviewed = items.flatMap((i) => i.traceId ?? []);
    expect(reviewed.sort()).toEqual(due.map((t) => t.id).sort());
    const unmet = track().filter((k) => !old.includes(k.literal));
    expect(newIn(items)[0]).toBe(unmet[0]!.literal);
    expect(newIn(items).join('')).toBe(text(mayStart(unmet, new Set()).slice(0, 5)));
  });

  it('only a new kanji names its lesson, also when others have a card', () => {
    const review = { reviewAt: later(-1) };
    const [a, b, ...rest] = track()
      .slice(0, 7)
      .map((k) => k.literal);
    const items = plan([...known([a!], review), ...known([b!], { ...review, missedDays: 3 })]);
    expect(items.map((i) => i.reason).sort()).toEqual(['DUE', ...Array(5).fill('NEW'), 'RETEACH']);
    expect(newIn(items)).toEqual(rest);
    for (const item of items) {
      const place = track().find((k) => k.literal === item.itemId)!.lesson;
      if (item.reason === 'NEW') expect(item.lesson).toEqual(place);
      else expect(item).not.toHaveProperty('lesson');
      expect(sessionItemSchema.parse(item).lesson).toEqual(item.lesson);
    }
  });

  it('random learners start the next ones that may start, with their place', () => {
    const followsTrack = fc.property(anyLearner, ({ traces, config, now }) => {
      const { items } = planSession({ traces }, ix, config, now, 1);
      const met = traces.filter((t) => t.facet === 'meaning');
      const metIds = new Set(met.map((t) => t.itemId));
      const learning = new Set(met.filter((t) => t.stage === 'learning').map((t) => t.itemId));
      const unmet = track().filter((k) => !metIds.has(k.literal));
      const started = items.filter((i) => i.reason === 'NEW');
      const next = mayStart(unmet, learning).slice(0, started.length);
      expect(started.map((i) => i.itemId)).toEqual(next.map((k) => k.literal));
      expect(started.map((i) => i.lesson)).toEqual(next.map((k) => k.lesson));
      expect(items.filter((i) => 'lesson' in i)).toHaveLength(started.length);
    });
    fc.assert(followsTrack, { numRuns: 40 });
  });
});
