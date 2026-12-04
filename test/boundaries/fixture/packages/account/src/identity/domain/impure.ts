import { readFileSync } from 'node:fs'; // sub-module-domain-kernel-only (deliberate)
import { memory } from '@kizuna/memory'; // sub-module-domain-kernel-only (deliberate)
import { service } from '../app/service.js'; // domain-not-to-app + kernel-only (deliberate)
import { repo } from '../infra/repo.js'; // domain-not-to-infra + kernel-only (deliberate)
export const impure = [readFileSync, memory, service, repo];
