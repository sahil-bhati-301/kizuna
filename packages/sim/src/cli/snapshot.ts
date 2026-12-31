import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { SimCurriculum } from '../domain/curriculum.js';

export class UsageError extends Error {}

export function readSnapshot(file: string): SimCurriculum {
  const data = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')) as SimCurriculum;
  if (data.format !== 'kizuna-sim-curriculum@1') {
    throw new UsageError(`${file}: not a kizuna-sim-curriculum@1 snapshot`);
  }
  return data;
}
