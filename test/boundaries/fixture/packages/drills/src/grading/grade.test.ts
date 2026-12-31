import { readFileSync } from 'node:fs'; // allowed: test files are exempt
import { grade } from './index.js';
export const checked = [readFileSync, grade];
