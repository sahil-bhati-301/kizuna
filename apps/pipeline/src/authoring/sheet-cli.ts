/** `pnpm --filter @kizuna/pipeline authoring:sheet [batch]`: writes content/authoring/keyword-review.csv. */
import { runSheet } from './run.ts';

const batch = Number(process.argv[2] ?? '1');
if (!Number.isInteger(batch) || batch < 1) throw new Error('batch must be a positive integer');
console.log(
  `authoring: wrote ${await runSheet(batch)} rows to keyword-review.csv (batch ${batch})`,
);
