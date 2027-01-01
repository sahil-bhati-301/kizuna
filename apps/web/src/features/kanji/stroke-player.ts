// Which strokes of a kanji show, as a typed reducer: no clock, no drawing, no styling.

export interface StrokePlayer {
  readonly count: number;
  /** The strokes that show, from the first. */
  readonly shown: number;
  /** `playing`: the next stroke follows by itself. `stepping`: it waits for the learner. */
  readonly mode: 'playing' | 'stepping' | 'finished';
}

export type StrokeAction = 'play' | 'next' | 'stop' | 'strokeDone';

export const finished = (count: number): StrokePlayer => ({
  count,
  shown: count,
  mode: 'finished',
});

const playing = (count: number): StrokePlayer => ({ count, shown: 1, mode: 'playing' });

/** Plays at once, unless nothing may move by itself. */
export const opened = (count: number, reducedMotion: boolean): StrokePlayer =>
  reducedMotion ? finished(count) : playing(count);

export function strokeReducer(state: StrokePlayer, action: StrokeAction): StrokePlayer {
  const { count, shown, mode } = state;
  switch (action) {
    case 'play':
      return playing(count);
    case 'stop':
      return finished(count);
    case 'next':
      // After the last stroke it begins again.
      return { count, shown: shown < count ? shown + 1 : 1, mode: 'stepping' };
    case 'strokeDone':
      if (mode !== 'playing') return state;
      return shown < count ? { ...state, shown: shown + 1 } : finished(count);
  }
}

/** The time for one stroke: about 8 seconds for a complex kanji, never hurried or slow. */
export const strokeTime = (count: number): number =>
  Math.round(Math.min(600, Math.max(280, 8000 / count)));

export interface Place {
  readonly x: number;
  readonly y: number;
}

/** Around the start of a stroke, the best place first. */
const OFFSETS = [
  [-4, -3],
  [3, -6],
  [-6, 4],
  [6, -2],
  [-8, -1],
  [4, 6],
] as const;
/** Two numbers this far apart can both be read. */
const CLEAR = 7;

/** Where the numbers of the strokes go: by their starts, apart, inside the 109 by 109 drawing. */
export function numberPlaces(paths: readonly string[]): (Place | null)[] {
  const inside = (n: number) => Math.min(104, Math.max(5, n));
  const taken: Place[] = [];
  return paths.map((path) => {
    const start = /^\s*[Mm]\s*(-?[\d.]+)[\s,]*(-?[\d.]+)/.exec(path);
    if (!start) return null;
    const places = OFFSETS.map(([dx, dy]) => {
      const x = inside(Number(start[1]) + dx);
      const y = inside(Number(start[2]) + dy);
      const gap = Math.min(...taken.map((t) => Math.hypot(t.x - x, t.y - y)));
      return { x, y, gap };
    });
    const { x, y } =
      places.find(({ gap }) => gap >= CLEAR) ?? places.reduce((a, b) => (b.gap > a.gap ? b : a));
    taken.push({ x, y });
    return { x, y };
  });
}
