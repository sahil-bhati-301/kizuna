import { describe, expect, it } from 'vitest';
import { FACET_FAMILIES, FAMILY_PARAMS, type FamilyParams } from './params.js';

describe('FAMILY_PARAMS is deep-frozen', () => {
  it.each([...FACET_FAMILIES])('%s: object and weights reject assignment', (family) => {
    const params = FAMILY_PARAMS[family] as { w: number[] };
    expect(Object.isFrozen(FAMILY_PARAMS)).toBe(true);
    expect(Object.isFrozen(params)).toBe(true);
    expect(Object.isFrozen(params.w)).toBe(true);
    expect(() => {
      params.w = [];
    }).toThrow(TypeError);
    expect(() => {
      params.w[0] = 1;
    }).toThrow(TypeError);
    expect(() => {
      (FAMILY_PARAMS as Record<string, FamilyParams>)[family] = { w: [] };
    }).toThrow(TypeError);
  });
});
