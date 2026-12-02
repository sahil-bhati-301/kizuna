import type { Rng } from '@kizuna/kernel';
import { logNormal, type SimConfig } from './population.js';

/** One answer's latency in ms (W04-2 AC3, Q2a): log-normal per exercise type, always > 0. */
export function drawLatencyMs(
  rng: Rng,
  mode: 'mc' | 'typed',
  latency: SimConfig['latency'],
): number {
  const { medianMs, sigma } = latency[mode];
  return logNormal(rng, medianMs, sigma);
}
