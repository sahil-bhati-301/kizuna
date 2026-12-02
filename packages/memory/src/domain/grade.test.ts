import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { gradeAnswer, type AnswerFacts } from './grade.js';

// W04-1 AC1, spec memory.md#43. Expected API (grade.ts):
//   type Grade = 'again' | 'good'            // Hard and Easy are not used in v1
//   interface AnswerFacts {
//     result: 'correct' | 'wrong' | 'dont_know';
//     hinted: boolean;                       // any hint shown before answering
//     attempt: number;                       // 1 = first try; 2+ = retry (e.g. after R_ALT_VALID)
//   }
//   gradeAnswer(facts: AnswerFacts): Grade

const firstTryClean: AnswerFacts = { result: 'correct', hinted: false, attempt: 1 };

describe('gradeAnswer (FSRS grade mapping, v1 two grades)', () => {
  it('wrong answer -> again', () => {
    expect(gradeAnswer({ result: 'wrong', hinted: false, attempt: 1 })).toBe('again');
  });

  it('"I don\'t know" -> again', () => {
    expect(gradeAnswer({ result: 'dont_know', hinted: false, attempt: 1 })).toBe('again');
  });

  it('correct but hinted -> again', () => {
    expect(gradeAnswer({ result: 'correct', hinted: true, attempt: 1 })).toBe('again');
  });

  it('correct on a second try (e.g. after a valid reading of the wrong kind) -> again', () => {
    expect(gradeAnswer({ result: 'correct', hinted: false, attempt: 2 })).toBe('again');
  });

  it('correct on the first try without help -> good', () => {
    expect(gradeAnswer(firstTryClean)).toBe('good');
  });

  it('never produces Hard or Easy; good iff correct, unhinted, first try (property)', () => {
    const facts = fc.record({
      result: fc.constantFrom('correct', 'wrong', 'dont_know') as fc.Arbitrary<
        AnswerFacts['result']
      >,
      hinted: fc.boolean(),
      attempt: fc.integer({ min: 1, max: 5 }),
    });
    fc.assert(
      fc.property(facts, (f) => {
        const g = gradeAnswer(f);
        expect(['again', 'good']).toContain(g);
        const clean = f.result === 'correct' && !f.hinted && f.attempt === 1;
        expect(g).toBe(clean ? 'good' : 'again');
      }),
    );
  });
});
