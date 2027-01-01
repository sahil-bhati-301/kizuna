import { readFileSync } from 'node:fs'; // drills-session-own-folder-only (deliberate)
import { toHiragana } from 'wanakana'; // drills-session-own-folder-only (deliberate)
import { memory } from '@kizuna/memory'; // drills-session-own-folder-only (deliberate)
import { grade } from '../grading/index.js'; // drills-session-own-folder-only (deliberate)
export const impure = [readFileSync, toHiragana, memory, grade];
