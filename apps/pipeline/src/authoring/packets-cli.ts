/** `pnpm --filter @kizuna/pipeline authoring:packets`: writes content/authoring/packets/NNN.yaml. */
import { runPackets } from './run.ts';

const names = await runPackets();
console.log(`authoring: wrote ${names.length} packets (${names[0]} to ${names.at(-1)})`);
