import { createHash } from 'node:crypto'; // excepted
import { readFileSync } from 'node:fs'; // domain-no-io-diff-hash (deliberate)
export const h = [createHash, readFileSync];
