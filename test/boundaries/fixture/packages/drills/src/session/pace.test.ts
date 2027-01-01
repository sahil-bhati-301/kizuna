import { readFileSync } from 'node:fs'; // allowed: test files are exempt
import { session } from './index.js';
export const checked = [readFileSync, session];
