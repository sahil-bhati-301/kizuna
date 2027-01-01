import { grade, type AnswerResponse } from '@kizuna/drills/grading';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { StudySession } from '../../shared/api';
import type { KeptAnswer } from './answer-store';
import { resumeSession } from './resume-session';
import {
  againKanji,
  againWord,
  choiceSpec,
  dueItem,
  newKanji,
  newWord,
  readingSpec,
  sessionWith,
  typedSpec,
} from './session-fixture';
import {
  exercisesLeft,
  initialState,
  sessionReducer,
  type ExerciseStep,
  type SessionAction,
  type SessionState,
  type Step,
} from './session-machine';

// W11-3 AC 2: after a reload the session stands where it was.

/** The time limit also ends the search for a smaller example after a failure. */
const RUNS = { numRuns: 300, interruptAfterTimeLimit: 10_000 };
const TIMEOUT_MS = 20_000;

type Item = StudySession['items'][number];
type Progress = StudySession['progress'];
type Kind = 'right' | 'wrong' | 'other' | 'unknown';
interface Turn {
  readonly kind: Kind;
  /** What the server says: nothing, the same as the browser, or the opposite. */
  readonly server: 'silent' | 'same' | 'opposite';
  /** So many actions later; with 0 it comes before the learner goes on. */
  readonly delay: number;
}

const text = (value: string): AnswerResponse => ({ kind: 'text', text: value });
function responseTo({ exercise }: ExerciseStep, kind: Kind): AnswerResponse {
  const { key } = exercise.spec;
  if (kind === 'unknown') return { kind: 'dont_know' };
  if (key.kind === 'choice')
    return { kind: 'choice', optionId: kind === 'right' ? key.correctOptionId : 'none' };
  if (kind === 'right') return text(key.accept[0]!);
  const other = key.kind === 'reading' ? key.altValid?.[0] : undefined;
  return text(kind === 'other' && other ? other : 'nonsense');
}
const nameOf = (step: Step) =>
  step.kind === 'lesson'
    ? `card ${step.item.itemId}`
    : `${step.exercise.id}${step.repeat ? ' again' : ''}`;
const stepsOf = (state: SessionState): readonly Step[] =>
  state.phase === 'loading' || state.phase === 'summary' ? [] : [state.step, ...state.rest];
const names = (state: SessionState) => stepsOf(state).map(nameOf);
const load = (session: StudySession) =>
  sessionReducer(initialState, { type: 'loaded', session: { ...session, progress: {} } });

/** One open page with the session, doing what the screen does. */
class Page {
  state: SessionState;
  /** The learner has just left a card: after a reload it is shown again. */
  isAfterCard = false;
  readonly #verdicts: { in: number; key: string; correct: boolean }[] = [];
  #count = 0;

  constructor(
    session: StudySession,
    readonly kept: KeptAnswer[] = [],
    private readonly tab = 'k',
  ) {
    this.state = load(session);
  }

  #do(action: SessionAction) {
    this.isAfterCard = action.type === 'continued' && this.state.phase === 'lesson';
    this.state = sessionReducer(this.state, action);
    for (const verdict of this.#verdicts) verdict.in--;
    this.#deliver();
  }
  #deliver() {
    for (const verdict of this.#verdicts.filter((v) => v.in <= 0)) {
      this.#verdicts.splice(this.#verdicts.indexOf(verdict), 1);
      const { key, correct } = verdict;
      const next = sessionReducer(this.state, { type: 'confirmed', answerKey: key, correct });
      const at = this.kept.findIndex((k) => k.answer.idempotencyKey === key);
      const changed = next !== this.state;
      this.kept[at] = { ...this.kept[at]!, saved: true, ...(changed && { verdict: correct }) };
      this.state = next;
    }
  }

  act({ kind, server, delay }: Turn) {
    const { state } = this;
    if (state.phase !== 'answering' && state.phase !== 'retrying')
      return this.#do({ type: 'continued' });
    const { step } = state;
    const key = `${this.tab}${++this.#count}`;
    const response = responseTo(step, kind);
    const attempt = state.phase === 'retrying' ? 2 : 1;
    const exerciseId = step.exercise.id;
    const isSecond = this.kept.some((k) => k.answer.exerciseId === exerciseId);
    this.kept.push({
      answer: {
        idempotencyKey: key,
        exerciseId,
        occurredAt: new Date(Date.UTC(2027, 0, 1, 8, 0, this.kept.length)).toISOString(),
        response,
        attempt,
        hints: 0,
        latencyMs: 1000,
        // As the store does for an answer of another tab.
        repeat: step.repeat || (attempt === 1 && isSecond),
      },
      saved: false,
    });
    const local = grade(step.exercise.spec.key, response).result === 'correct';
    if (server !== 'silent')
      this.#verdicts.push({ in: delay + 1, key, correct: local === (server === 'same') });
    this.#do({ type: 'answered', answerKey: key, response });
  }
}

/** The state with an answer on the screen counted as read. */
const asRead = (state: SessionState) =>
  state.phase === 'feedback' ? sessionReducer(state, { type: 'continued' }) : state;

/** What the server has of the first `count` answers. */
function progressOf(session: StudySession, kept: readonly KeptAnswer[], count: number): Progress {
  const keys = new Map(
    session.items.flatMap((item) => item.exercises.map((e) => [e.id, e.spec.key] as const)),
  );
  const progress: Progress = {};
  for (const { answer, verdict } of kept.slice(0, count)) {
    const { exerciseId, response } = answer;
    const correct = verdict ?? grade(keys.get(exerciseId)!, response).result === 'correct';
    const before = progress[exerciseId];
    progress[exerciseId] = {
      answers: (before?.answers ?? 0) + 1,
      firstTryCorrect: before?.firstTryCorrect ?? correct,
      correct: correct || (before?.correct ?? false),
    };
  }
  return progress;
}

const turn: fc.Arbitrary<Turn> = fc.record({
  kind: fc.constantFrom<Kind[]>('right', 'right', 'wrong', 'other', 'unknown'),
  server: fc.constantFrom<Turn['server'][]>('silent', 'same', 'same', 'opposite'),
  delay: fc.nat(4),
});
const turns = (maxLength: number) => fc.array(turn, { maxLength, size: 'max' });

const due = fc.record({
  kind: fc.constantFrom('typed', 'typed', 'choice', 'reading'),
  recall: fc.double({ min: 0, max: 1, noNaN: true }),
});
/** As `readingSpec`, for another word. */
const otherReading = (word: string) => ({
  ...{ version: 1 as const, type: 'E4' as const, input: 'typed' as const },
  prompt: { text: word, gloss: 'it' },
  key: { kind: 'reading' as const, accept: ['あした'], altValid: ['みょうにち'] },
});
const LETTERS = '犬猫鳥魚馬牛羊虫花草木林森川';
const withRecall = (item: Item, recall: number | null): Item => ({ ...item, recall });

/** A random plan; its questions are mixed, but those of one item keep their order. */
const plan: fc.Arbitrary<StudySession> = fc
  .record({
    fresh: fc.subarray(['日', '一', '人', '海']),
    again: fc.subarray(['年', '大']),
    word: fc.constantFrom('none', 'new', 'new, card on the meaning', 'again', 'half again'),
    due: fc.array(due, { maxLength: LETTERS.length, size: 'max' }),
    ranks: fc.option(fc.array(fc.nat(1000), { minLength: 40, maxLength: 40 })),
  })
  .map(({ fresh, again, word, due: reviews, ranks }) => {
    const words = (): Item[] =>
      word === 'none'
        ? []
        : word === 'again'
          ? againWord('context')
          : word === 'half again'
            ? againWord('word_meaning', ['word_meaning'])
            : newWord(word === 'new' ? 'context' : 'word_meaning');
    const session = sessionWith(() => [
      ...fresh.map((k) => withRecall(newKanji(k), null)),
      ...reviews.map(({ kind, recall }, i) => {
        const letter = [...LETTERS][i]!;
        if (kind === 'choice')
          return withRecall({ ...dueItem(choiceSpec('十')), itemId: letter }, recall);
        if (kind === 'typed') return withRecall(dueItem(typedSpec(letter, ['it'])), recall);
        const item = dueItem(otherReading(`${letter}日`));
        return withRecall({ ...item, itemId: `w${i}` }, recall);
      }),
      ...again.map((k) => withRecall(againKanji(k), 0.4)),
      ...words().map((item) => withRecall(item, item.reason === 'CONTEXT_UNLOCK' ? null : 0.5)),
    ]);
    if (!ranks) return session;
    const all = session.items.flatMap((item) => item.exercises.map((e) => ({ item, id: e.id })));
    const mixed = all
      .map((e, i) => ({ ...e, rank: ranks[i % ranks.length]! }))
      .sort((a, b) => a.rank - b.rank);
    const waiting = new Map(session.items.map((item) => [item, item.exercises.map((e) => e.id)]));
    return { ...session, order: mixed.map(({ item }) => waiting.get(item)!.shift()!) };
  });

const play = (session: StudySession, list: readonly Kind[]) => {
  const page = new Page(session);
  for (const kind of list) {
    while (page.state.phase === 'lesson' || page.state.phase === 'feedback')
      page.act({ kind, server: 'silent', delay: 0 });
    page.act({ kind, server: 'silent', delay: 0 });
  }
  return page;
};
const ids = (state: SessionState) =>
  stepsOf(state).flatMap((step) => (step.kind === 'exercise' ? [step.exercise.id] : []));
const words = (...list: string[]) => list.map((kanji) => dueItem(typedSpec(kanji)));

describe('resumeSession: a reload at a random moment (AC 2)', () => {
  it(
    'stands where it was, and goes on in the same way',
    () => {
      fc.assert(
        fc.property(plan, turns(70), turns(70), fc.nat(), (session, before, later, more) => {
          const page = new Page(session);
          before.forEach((t) => page.act(t));
          const { kept } = page;
          const confirmed = kept.findLastIndex((k) => k.saved) + 1;
          const onServer = confirmed + (more % (kept.length - confirmed + 1));
          const progress = progressOf(session, kept, onServer);
          let resumed = resumeSession({ ...session, progress }, structuredClone(kept));

          let live = asRead(page.state);
          const isCardAgain = page.isAfterCard && live.phase === 'answering';
          if (isCardAgain) {
            expect(resumed.phase).toBe('lesson');
            resumed = sessionReducer(resumed, { type: 'continued' });
          }
          const expectSame = () => {
            expect(names(resumed)).toEqual(names(live));
            expect(resumed.phase).toBe(live.phase);
            if (live.phase === 'retrying')
              expect(resumed).toMatchObject({ firstTry: live.firstTry });
            if (live.phase === 'feedback')
              expect(resumed).toMatchObject({
                feedback: {
                  ...{ answerKey: live.feedback.answerKey, correct: live.feedback.correct },
                  ...{ first: live.feedback.first, returns: live.feedback.returns },
                },
              });
          };
          expectSame();

          const both = (action: SessionAction) => {
            live = sessionReducer(live, action);
            resumed = sessionReducer(resumed, action);
            expectSame();
          };
          later.forEach(({ kind, server }, i) => {
            if (live.phase !== 'answering' && live.phase !== 'retrying')
              return both({ type: 'continued' });
            const response = responseTo(live.step, kind);
            const local = grade(live.step.exercise.spec.key, response).result === 'correct';
            both({ type: 'answered', answerKey: `later${i}`, response });
            if (server !== 'silent')
              both({
                ...{ type: 'confirmed', answerKey: `later${i}` },
                correct: local === (server === 'same'),
              });
          });
        }),
        RUNS,
      );
    },
    TIMEOUT_MS,
  );

  it('remembers the misses that bring an easier question forward', () => {
    const recall = [0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.2, 0.8, 0.9, 0.95];
    const session = sessionWith(() =>
      recall.map((r, i) => withRecall(dueItem(typedSpec([...LETTERS][i]!, ['it'])), r)),
    );
    const list: Kind[] = ['right', 'right', 'right', 'right', 'right', 'wrong', 'wrong'];
    const page = play(session, list);
    const resumed = resumeSession(session, page.kept);
    expect(names(resumed)).toEqual(names(asRead(page.state)));
    expect(names(resumed)[0]).toBe('x8');
    const wrong = { type: 'answered', answerKey: 'z', response: text('nonsense') } as const;
    // 5 of 8 right. x11 and x12 are the easiest two and stay; x10 comes before x9.
    expect(names(asRead(sessionReducer(resumed, wrong)))[0]).toBe('x10');
  });

  it('while the second try is open: the same question again, and it comes back', () => {
    const session = sessionWith(() => [dueItem(readingSpec), ...words('一')]);
    const page = play(session, ['other']);
    const resumed = resumeSession(session, page.kept);
    expect(resumed).toMatchObject({
      phase: 'retrying',
      step: { exercise: { id: 'x1' } },
      firstTry: { answerKey: 'k1', response: text('みょうにち'), graded: { result: 'alt_valid' } },
    });
    expect(exercisesLeft(resumed)).toBe(2);
    const done = sessionReducer(resumed, {
      ...{ type: 'answered', answerKey: 'k2' },
      response: text('あした'),
    });
    expect(done).toMatchObject({
      phase: 'feedback',
      feedback: { correct: true, secondTry: true, returns: true },
    });
    expect(names(asRead(done))).toEqual(['x2', 'x1 again']);
  });

  it('the verdict of the server counts, not the grade of the browser', () => {
    const session = sessionWith(() => words('一', '人'));
    const { kept } = play(session, ['wrong']);
    expect(names(resumeSession(session, kept))).toEqual(['x2', 'x1 again']);
    expect(names(resumeSession(session, [{ ...kept[0]!, saved: true, verdict: true }]))).toEqual([
      'x2',
    ]);
  });
});

describe('resumeSession: answers from elsewhere', () => {
  const once = { answers: 1, firstTryCorrect: true, correct: true };
  const missed = { answers: 1, firstTryCorrect: false, correct: false };

  it('without kept answers the progress of the server decides, as before', () => {
    const session = sessionWith(() => [newKanji('日'), newKanji('大'), ...words('一', '人')], {
      progress: { x1: missed, x3: once, x5: missed },
    });
    const today = sessionReducer(initialState, { type: 'loaded', session });
    expect(names(today)).toEqual(['card 日', 'x1 again', 'x2', 'x4', 'x6']);
    const resumed = resumeSession(session, []);
    expect(names(resumed)).toEqual(names(today));
    expect(resumed.phase).toBe(today.phase);
    const ordered = { ...session, order: ['x3', 'x1', 'x5', 'x4', 'x2', 'x6'] };
    expect(names(resumeSession(ordered, []))).toEqual(['x1 again', 'x4', 'x2', 'x6']);
  });

  it('some answers here and others on another device: neither is asked again', () => {
    const plain = sessionWith(() => words('一', '人', '年', '大'));
    const { kept } = play(plain, ['right']);
    const resumed = resumeSession({ ...plain, progress: { x1: once, x3: once } }, kept);
    expect(names(resumed)).toEqual(['x2', 'x4']);
  });

  it('a question with more answers there than here stands as it does there', () => {
    const order = ['x1', 'x3', 'x2', 'x4'];
    const session = sessionWith(() => [newKanji('日'), ...words('一', '人')], { order });
    const { kept } = play(session, ['wrong']);
    const right = { answers: 2, firstTryCorrect: false, correct: true };
    const gone = resumeSession({ ...session, progress: { x1: right } }, kept);
    expect(names(gone)).toEqual(['x3', 'x2', 'x4']);
    const wrongAgain = { answers: 2, firstTryCorrect: false, correct: false };
    const still = resumeSession({ ...session, progress: { x1: wrongAgain } }, kept);
    expect(names(still)).toContain('x1 again');
    expect(ids(still).sort()).toEqual(['x1', 'x2', 'x3', 'x4']);
  });

  it('as many or fewer answers there than here change nothing', () => {
    const session = sessionWith(() => words('一', '人', '年'));
    const { kept } = play(session, ['wrong', 'right']);
    // The server calls the first one right, but that came too late for the learner to see.
    const progress = { x1: once };
    expect(names(resumeSession({ ...session, progress }, kept))).toEqual(['x3', 'x1 again']);
  });

  it('a kept answer to what is no longer in the plan is left out', () => {
    const session = sessionWith(() => [newKanji('日'), ...words('一', '人')]);
    const { kept } = play(session, ['right', 'right', 'right']);
    const without = { ...session, items: session.items.slice(1) };
    expect(names(resumeSession(without, kept))).toEqual(['x4']);
    expect(names(resumeSession(without, kept.slice(0, 1)))).toEqual(['x3', 'x4']);
  });

  it('a completed session shows its summary', () => {
    const session = sessionWith(() => words('一', '人'));
    const { kept } = play(session, ['right']);
    const completed = {
      ...{ ...session, status: 'completed' as const },
      completedAt: '2026-12-31T08:10:00.000Z',
    };
    expect(resumeSession(completed, kept)).toEqual({ phase: 'summary' });
    expect(resumeSession(completed, [])).toEqual({ phase: 'summary' });
  });

  it('all answered but not completed: the summary too', () => {
    const session = sessionWith(() => words('一', '人'));
    const { kept } = play(session, ['right', 'right']);
    expect(resumeSession(session, kept)).toEqual({ phase: 'summary' });
  });
});

describe('resumeSession: answers of two tabs mixed (AC 3)', () => {
  it('a right answer given in the other tab closes the question', () => {
    const session = sessionWith(() => words('一', '人', '年'));
    const kept: KeptAnswer[] = [];
    const [one, two] = [new Page(session, kept, 'a'), new Page(session, kept, 'b')];
    const say = (kind: Kind): Turn => ({ kind, server: 'silent', delay: 0 });
    one.act(say('wrong'));
    two.act(say('right'));
    expect(names(resumeSession(session, kept))).toEqual(['x2', 'x3']);
    // And a miss after a right answer does not open it again.
    expect(names(resumeSession(session, [...kept].reverse()))).toEqual(['x2', 'x3']);
  });

  it(
    'never throws, loses no question and asks no right one again',
    () => {
      fc.assert(
        fc.property(
          plan,
          fc.array(fc.tuple(fc.boolean(), turn), { maxLength: 90, size: 'max' }),
          (session, list) => {
            const kept: KeptAnswer[] = [];
            const [one, two] = [new Page(session, kept, 'a'), new Page(session, kept, 'b')];
            for (const [isFirst, t] of list) (isFirst ? one : two).act(t);
            const progress = progressOf(session, kept, kept.length);
            const waiting = ids(resumeSession({ ...session, progress }, kept));
            expect(new Set(waiting).size).toBe(waiting.length);

            for (const { id, spec } of session.items.flatMap((item) => item.exercises)) {
              // A second try never closes a question.
              const first = kept.filter(
                (k) => k.answer.exerciseId === id && k.answer.attempt === 1,
              );
              const isRight = first.some(
                (k) => k.verdict ?? grade(spec.key, k.answer.response).result === 'correct',
              );
              if (isRight) expect(waiting).not.toContain(id);
              // A typed question comes back only once, so two misses may be the end of it.
              else if (spec.input === 'choice' || first.length < 2) expect(waiting).toContain(id);
            }
          },
        ),
        RUNS,
      );
    },
    TIMEOUT_MS,
  );
});
