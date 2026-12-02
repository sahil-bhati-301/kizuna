/** Public API of the Gate 0 spot-check sheet (W04-5). */
export {
  SPOT_CHECK_COLUMNS,
  SPOT_CHECK_SIZE,
  parseSeed,
  sample,
  seededRng,
  spotCheckCsv,
  spotCheckRows,
} from './spot-check.ts';
export type { SpotRow, SpotTables } from './spot-check.ts';
