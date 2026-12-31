import { readFileSync } from 'node:fs'; // drills-grading-wanakana-only (deliberate)
import { sql } from 'drizzle-orm'; // drills-grading-wanakana-only (deliberate)
import { memory } from '@kizuna/memory'; // drills-grading-wanakana-only (deliberate)
import { planner } from '../planner.js'; // drills-grading-wanakana-only (deliberate)
export const impure = [readFileSync, sql, memory, planner];
