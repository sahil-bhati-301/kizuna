/** `pnpm --filter @kizuna/pipeline authoring:check`: machine-checks keywords.draft.yaml; exits 1 on flags. */
import { runCheck } from './run.ts';

const { checked, lines } = await runCheck();
for (const line of lines) console.log(line);
console.log(`authoring: checked ${checked} drafts, ${lines.length} flagged`);
if (lines.length > 0) process.exitCode = 1;
