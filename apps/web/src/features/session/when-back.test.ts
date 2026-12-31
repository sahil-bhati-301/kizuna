import { expect, it } from 'vitest';
import { whenBack } from './when-back';

it('says when an item comes back, by the calendar', () => {
  const now = new Date(2026, 11, 31, 22, 0);
  const cases: [Date, string][] = [
    [new Date(2026, 11, 31, 21, 0), 'now'],
    [new Date(2026, 11, 31, 23, 5), 'today at 23:05'],
    [new Date(2027, 0, 1, 1, 0), 'tomorrow'],
    [new Date(2027, 0, 2, 1, 0), 'on Saturday 2 January'],
    [new Date(2027, 11, 2, 1, 0), 'on Thursday 2 December 2027'],
  ];
  for (const [at, text] of cases)
    expect(whenBack(at, now).replace(',', '').replace(',', '')).toBe(text);
});
