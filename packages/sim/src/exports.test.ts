import { describe, expect, it } from 'vitest';
import * as sim from './index.js';

// W04-2: runtime export list of the public surface (types are erased).
const EXPECTED = [
  'DEFAULT_SIM_CONFIG',
  'drawItemDifficulty',
  'drawLatencyMs',
  'drawLearner',
  'forgettingCurve',
  'growStability',
  'recallProbability',
  'reviewGroundTruth',
  'simulateAdherence',
  'simulateAnswer',
  'startGroundTruth',
];

describe('public surface', () => {
  it('exports exactly these runtime names', () => {
    expect(Object.keys(sim).sort()).toEqual(EXPECTED);
  });
});
