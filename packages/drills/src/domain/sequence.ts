import { createSeededRng } from '@kizuna/kernel';
import type { ExerciseInput } from './select.js';

/** Others between two exercises about the same kanji or word, where the session allows it (§6.6). */
const GAP = 5;
/**
 * The search counts its steps, not the time, so a plan never depends on the machine. It first tries
 * a few steps with the best-looking exercise at each place; if that is not enough, more steps with
 * the hardest exercise to place first. `EASY_ENDS_STEPS` is for all four easy places together. Up
 * to `EXACT_SIZE` exercises there is no limit: the gap and the easy places are the best possible.
 */
const EXACT_SIZE = 10;
const QUICK_STEPS = 1000;
const THOROUGH_STEPS = 4000;
const EASY_ENDS_STEPS = 12_000;

export interface SequenceItem {
  readonly itemType: 'kanji' | 'word';
  readonly itemId: string;
  /** The kanji of a word; none for a kanji. */
  readonly kanji: readonly string[];
  /** The chance of a right answer now; null for a new item. */
  readonly recall: number | null;
  /** A choice, if any, comes first. */
  readonly exercises: readonly {
    readonly id: string;
    /** Exercise type and input: `E1 typed`. */
    readonly kind: string;
    readonly input: ExerciseInput;
  }[];
}

/** One exercise and what its place depends on. */
interface Entry {
  readonly id: string;
  readonly kind: string;
  readonly item: SequenceItem;
  /** Position in the input. */
  readonly index: number;
  /** The exercise of the same item that must come first. */
  readonly before: Entry | undefined;
  /** How many exercises of the same item come before it, and after it. */
  readonly earlier: number;
  readonly later: number;
  /** Its place in an order drawn from the seed. */
  readonly drawn: number;
  /** The exercises to keep away from it. */
  readonly related: Set<Entry>;
}

interface Session {
  readonly entries: readonly Entry[];
  /** Every entry once, in groups whose members are all related to each other. */
  readonly groups: readonly (readonly Entry[])[];
  /** The steps taken so far. */
  steps: number;
  /** With this gap the quick search gave up once, so it is not tried again. */
  isHard: boolean;
}

/** Entries that have their place already. */
type Fixed = ReadonlyMap<number, Entry>;

/**
 * The order to show the exercises of a session in, as their IDs. When not everything is possible,
 * the first of these wins: a choice before its typed exercise; the largest gap between related
 * exercises, up to `GAP`; the easiest reviews at both ends; new items spread through the middle and
 * kinds mixed. Pure: the same input and seed give the same order.
 */
export function sequence(items: readonly SequenceItem[], seed: number): string[] {
  const session = sessionOf(items, seed);
  for (let gap = GAP; gap >= 0; gap--) {
    session.isHard = false;
    const order = findOrder(session, gap, new Map());
    if (order) return withEasyEnds(session, gap, order).map((e) => e.id);
  }
  // Not reached: without a gap, any order with the choices first will do.
  throw new Error('sequence: no order found');
}

function sessionOf(items: readonly SequenceItem[], seed: number): Session {
  const rng = createSeededRng(seed);
  const entries: Entry[] = [];
  const kanji = new Map<string, Entry[]>();
  const words = new Map<string, Entry[]>();
  for (const item of items) {
    const byId = item.itemType === 'kanji' ? kanji : words;
    const same = byId.get(item.itemId) ?? [];
    byId.set(item.itemId, same);
    let before: Entry | undefined;
    for (const [earlier, { id, kind }] of item.exercises.entries()) {
      const later = item.exercises.length - 1 - earlier;
      const drawn = rng.nextUint32();
      const index = entries.length;
      before = { id, kind, item, index, before, earlier, later, drawn, related: new Set() };
      entries.push(before);
      same.push(before);
    }
  }

  const relate = (some: readonly Entry[], others: readonly Entry[]) => {
    for (const a of some)
      for (const b of others)
        if (a !== b) {
          a.related.add(b);
          b.related.add(a);
        }
  };
  // A word and one of its kanji make one group: a kanji joins the first word that has it.
  const groups: Entry[][] = [];
  const alone = new Map(kanji);
  for (const word of words.values()) {
    relate(word, word);
    const parts = new Set(word.flatMap((e) => e.item.kanji));
    for (const k of parts) relate(word, kanji.get(k) ?? []);
    const joins = [...parts].find((k) => alone.has(k));
    groups.push([...word, ...(joins === undefined ? [] : alone.get(joins)!)]);
    if (joins !== undefined) alone.delete(joins);
  }
  for (const same of kanji.values()) relate(same, same);
  return { entries, groups: [...groups, ...alone.values()], steps: 0, isHard: false };
}

/**
 * Gives the first, last, second and second-last place to the easiest review with which an order is
 * still possible, one after the other. Where none can stand, the place stays free for anything.
 */
function withEasyEnds(session: Session, gap: number, order: Entry[]): Entry[] {
  const last = session.entries.length - 1;
  const reviews = session.entries
    .filter((e) => e.item.recall !== null)
    .sort((a, b) => b.item.recall! - a.item.recall!);
  const maxSteps = last < EXACT_SIZE ? Infinity : session.steps + EASY_ENDS_STEPS;
  let best = order;
  let fixed: Fixed = new Map();
  for (const place of [0, last, 1, last - 1]) {
    if (place < 0 || place > last || fixed.has(place)) continue;
    const taken = new Set(fixed.values());
    const failed = new Set<string>();
    for (const review of reviews) {
      if (taken.has(review) || !canStand(review, place, last, gap, fixed)) continue;
      const twins = twinKey(review, taken);
      if (failed.has(twins)) continue;
      if (session.steps > maxSteps) return best;
      const withReview: Fixed = new Map([...fixed, [place, review]]);
      const found = findOrder(session, gap, withReview);
      if (found) {
        [best, fixed] = [found, withReview];
        break;
      }
      failed.add(twins);
    }
  }
  return best;
}

/** Whether the rules leave this place to the entry, looking only at its item and the fixed ones. */
function canStand(e: Entry, place: number, last: number, gap: number, fixed: Fixed): boolean {
  if (place < e.earlier * (gap + 1) || place > last - e.later * (gap + 1)) return false;
  return [...fixed].every(([p, f]) => Math.abs(p - place) > gap || !e.related.has(f));
}

/**
 * The same for entries that can change places without breaking a rule. When one of them leads
 * nowhere, the others need no try.
 */
function twinKey({ index, item, earlier, later, related }: Entry, taken: ReadonlySet<Entry>) {
  const outside: number[] = [];
  for (const r of related) {
    if (r.item !== item) outside.push(r.index);
    else if (taken.has(r)) return `only ${index}`;
  }
  return `${earlier} ${later} ${outside.sort((a, b) => a - b).join()}`;
}

/**
 * Looks for an order with the fixed entries at their places and at least `gap` others between
 * related ones: fills place after place with what suits it best, and goes back when stuck. Null
 * means there is none, or it would take too long to find.
 */
function findOrder(session: Session, gap: number, fixed: Fixed): Entry[] | null {
  if (!session.isHard) {
    const quick = new Search(session, gap, fixed, false, QUICK_STEPS).run();
    if (quick !== 'gave up') return quick;
    session.isHard = true;
  }
  const maxSteps = session.entries.length <= EXACT_SIZE ? Infinity : THOROUGH_STEPS;
  const thorough = new Search(session, gap, fixed, true, maxSteps).run();
  return thorough === 'gave up' ? null : thorough;
}

class Search {
  private readonly size: number;
  /** The order so far, with the fixed entries already in it. */
  private readonly order: (Entry | undefined)[];
  private readonly placeOf = new Map<Entry, number>();
  private readonly taken: ReadonlySet<Entry>;
  /** The last place for each entry: a fixed related one at the end leaves no room behind it. */
  private readonly latest: readonly number[];
  private readonly twinKeys: readonly string[];
  /** The places where a new item should start, evenly spread. */
  private readonly starts: readonly number[];
  private steps = 0;

  constructor(
    private readonly session: Session,
    private readonly gap: number,
    private readonly fixed: Fixed,
    private readonly hardestFirst: boolean,
    private readonly maxSteps: number,
  ) {
    const { entries } = session;
    this.size = entries.length;
    this.order = entries.map((_, place) => fixed.get(place));
    for (const [place, e] of fixed) this.placeOf.set(e, place);
    this.taken = new Set(fixed.values());
    this.latest = entries.map((e) =>
      Math.min(
        this.size - 1,
        ...[...fixed]
          .filter(([p, f]) => p + gap >= this.size - 1 && e.related.has(f))
          .map(([p]) => p - gap - 1),
      ),
    );
    this.twinKeys = entries.map((e) => twinKey(e, this.taken));
    const news = entries.filter(isStart).length;
    this.starts = Array.from({ length: news }, (_, i) =>
      Math.round(((i + 0.5) * (this.size - gap)) / news),
    );
  }

  run(): Entry[] | null | 'gave up' {
    const found = this.fillFrom(0);
    this.session.steps += this.steps;
    if (found) return this.order as Entry[];
    return this.steps > this.maxSteps ? 'gave up' : null;
  }

  private fillFrom(place: number): boolean {
    if (place === this.size) return true;
    if (++this.steps > this.maxSteps) return false;
    if (this.fixed.has(place)) return this.fillFrom(place + 1);
    const failed = new Set<string>();
    for (const e of this.candidates(place)) {
      const twins = this.twinKeys[e.index]!;
      if (failed.has(twins)) continue;
      this.order[place] = e;
      this.placeOf.set(e, place);
      if (this.fillFrom(place + 1)) return true;
      this.order[place] = undefined;
      this.placeOf.delete(e);
      if (this.steps > this.maxSteps) return false;
      failed.add(twins);
    }
    return false;
  }

  /** What may stand at this place, the best first. */
  private candidates(place: number): Entry[] {
    if (this.lacksOthers(place)) return [];
    const urgent = this.urgentGroups(place);
    const near = this.around(place, this.gap);
    const possible = urgent
      .flat()
      .filter(
        (e) =>
          !this.placeOf.has(e) &&
          (!e.before || (this.placeOf.get(e.before) ?? this.size) < place) &&
          !near.some((n) => e.related.has(n)),
      );
    return this.byPreference(possible, place);
  }

  /** The entries at most `distance` places away, as far as they are known. */
  private around(place: number, distance: number): Entry[] {
    return this.order
      .slice(Math.max(0, place - distance), place + distance + 1)
      .filter((e) => e !== undefined);
  }

  /**
   * Whether too few unrelated exercises are left to stand around one of those that wait: a kanji of
   * many words has to come before the others are used up.
   */
  private lacksOthers(place: number): boolean {
    const after = this.size - place - 1;
    const needed = Math.min(this.gap, after);
    return this.session.entries.some(
      (e) =>
        !this.placeOf.has(e) &&
        after - count(e.related, (r) => (this.placeOf.get(r) ?? place) >= place) < needed,
    );
  }

  /**
   * The groups one of which must have this place: all of them, unless time runs out for some. None
   * if it is too late already. The members of a group stand at least `gap + 1` places apart, so
   * counted from the end each has a last possible place.
   */
  private urgentGroups(place: number): readonly (readonly Entry[])[] {
    const due = new Array<number>(this.size).fill(0);
    const firstDue = this.session.groups.map((group) => {
      const latest = group
        .filter((e) => !this.placeOf.has(e))
        .map((e) => this.latest[e.index]!)
        .sort((a, b) => b - a);
      let deadline = Infinity;
      for (const l of latest) {
        deadline = Math.min(l, deadline - this.gap - 1);
        if (deadline < place) return -1;
        due[deadline]!++;
      }
      return deadline;
    });
    if (firstDue.includes(-1)) return [];
    let free = 0;
    for (let p = place; p < this.size; p++) {
      if (!this.fixed.has(p)) free++;
      free -= due[p]!;
      if (free < 0) return [];
      if (free === 0) return this.session.groups.filter((_, i) => firstDue[i]! <= p);
    }
    return this.session.groups;
  }

  private byPreference(possible: Entry[], place: number): Entry[] {
    const { entries } = this.session;
    const waiting = entries.filter((e) => !this.placeOf.has(e));
    const kindsLeft = new Map<string, number>();
    for (const { item, kind } of waiting)
      if (item.recall !== null) kindsLeft.set(kind, (kindsLeft.get(kind) ?? 0) + 1);
    const started = this.starts.length - waiting.filter(isStart).length;
    const isTimeForNew = place >= (this.starts[started] ?? Infinity);
    const previousKind = this.order[place - 1]?.kind;
    const wide = this.gap < GAP ? this.around(place, GAP) : [];

    const scoreOf = (e: Entry): number[] => {
      const hardest = this.hardestFirst ? -count(e.related, (r) => !this.placeOf.has(r)) : 0;
      const tooNear = wide.some((n) => e.related.has(n)) ? 1 : 0;
      if (e.before) return [hardest, tooNear, 0, this.placeOf.get(e.before)!];
      if (isStart(e)) return [hardest, tooNear, isTimeForNew ? 1 : 3, e.index];
      const sameKind = e.kind === previousKind ? 1 : 0;
      return [hardest, tooNear, 2, sameKind, -kindsLeft.get(e.kind)!, e.drawn];
    };
    return possible
      .map((e) => ({ e, score: scoreOf(e) }))
      .sort((a, b) => {
        const i = a.score.findIndex((s, k) => s !== b.score[k]);
        return i < 0 ? 0 : a.score[i]! - b.score[i]!;
      })
      .map(({ e }) => e);
  }
}

/** The first exercise of a new item. */
const isStart = (e: Entry) => e.item.recall === null && !e.before;

function count<T>(all: Iterable<T>, test: (one: T) => boolean): number {
  let n = 0;
  for (const one of all) if (test(one)) n++;
  return n;
}
