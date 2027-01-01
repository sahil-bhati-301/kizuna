import { describe, expect, it } from 'vitest';
import {
  finished,
  numberPlaces,
  opened,
  strokeReducer,
  strokeTime,
  type StrokeAction,
} from './stroke-player';

const after = (start: ReturnType<typeof opened>, ...actions: StrokeAction[]) =>
  actions.reduce(strokeReducer, start);

describe('strokeReducer', () => {
  it('plays every stroke once on opening, then rests', () => {
    const start = opened(3, false);
    expect(start).toMatchObject({ shown: 1, mode: 'playing' });
    expect(after(start, 'strokeDone')).toMatchObject({ shown: 2, mode: 'playing' });
    const end = after(start, 'strokeDone', 'strokeDone', 'strokeDone');
    expect(end).toEqual(finished(3));
    expect(after(end, 'strokeDone')).toBe(end);
    expect(after(end, 'play')).toEqual(start);
  });

  it('opens finished with reduced motion', () => {
    expect(opened(3, true)).toEqual(finished(3));
  });

  it('goes step by step: on from a playing one, and from the first after the last', () => {
    const second = after(opened(3, false), 'next');
    expect(second).toMatchObject({ shown: 2, mode: 'stepping' });
    expect(after(second, 'strokeDone')).toBe(second);
    expect(after(second, 'next', 'next')).toMatchObject({ shown: 1, mode: 'stepping' });
    expect(after(finished(3), 'next')).toMatchObject({ shown: 1, mode: 'stepping' });
  });

  it('shows all when told to', () => {
    expect(after(opened(3, false), 'stop')).toEqual(finished(3));
  });
});

describe('the drawing', () => {
  it('takes less time per stroke for a complex kanji', () => {
    expect([1, 16, 29].map(strokeTime)).toEqual([600, 500, 280]);
  });

  it('puts each number by the start of its stroke, inside the square', () => {
    expect(numberPlaces(['M49.42,14.25c0.1,1.11', 'm 2 108 c1,1', 'c1,1'])).toEqual([
      { x: 45.42, y: 11.25 },
      { x: 5, y: 104 },
      null,
    ]);
  });

  it('keeps the numbers of strokes with the same start apart', () => {
    const [a, b, c] = numberPlaces(['M50,50', 'M50,50', 'M50.5,51']);
    for (const [p, q] of [
      [a, b],
      [b, c],
      [a, c],
    ])
      expect(Math.hypot(p!.x - q!.x, p!.y - q!.y)).toBeGreaterThanOrEqual(7);
  });
});
