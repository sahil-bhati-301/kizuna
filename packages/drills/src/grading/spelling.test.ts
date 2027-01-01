// W11-5: the list of British and American spellings.
import { describe, expect, test } from 'vitest';
import { numberFormsOf } from './meaning.js';
import { AMERICAN_SPELLING, inAmerican, inBritish } from './spelling.js';

describe('the spelling list', () => {
  test('no American spelling is also a British one, so the order of conversion does not matter', () => {
    const both = [...AMERICAN_SPELLING.values()].filter((word) => AMERICAN_SPELLING.has(word));
    expect(both).toEqual([]);
    for (const [british, american] of AMERICAN_SPELLING) {
      expect(inAmerican(british)).toBe(american);
      expect(inBritish(british)).toBe(inBritish(american));
    }
  });

  test.each([
    ['fulfil', 'fulfill'],
    ['jewellery', 'jewelry'],
    ['centrepieces', 'centerpieces'],
    ['manoeuvring', 'maneuvering'],
    ['travelling', 'traveling'],
    ['organisation', 'organization'],
    ['desulphurisation', 'desulfurization'],
    ['desulphurization', 'desulfurization'],
    ['axe', 'ax'],
    ['pyjamas', 'pajamas'],
  ])('%s is %s', (british, american) => {
    expect(inBritish(american)).toBe(inBritish(british));
    expect(inAmerican(british)).toBe(american);
  });

  test.each(
    `metre meter tyre tire cheque check draught draft kerb curb programme program storey story licence
    license practise practice savoury savory arbour arbor rigour rigor disc disk analyses mum mom
    four for advertise exercise prise prize size constructor __proto__`.split(/\s+/),
  )('%s stays as it is', (word) => {
    expect([inBritish(word), inAmerican(word)]).toEqual([word, word]);
  });
});

test.each([
  ['ga', 'gas'],
  ['bu', 'bus'],
  ['glas', 'glass'],
  ['princes', 'princess'],
  ['car', 'cares'],
  ['day', 'daies'],
])('%s and %s are not one and many', (one, many) => {
  expect(numberFormsOf(one)).not.toContain(many);
  expect(numberFormsOf(many)).not.toContain(one);
});
