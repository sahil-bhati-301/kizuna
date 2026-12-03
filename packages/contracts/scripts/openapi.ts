import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generateArtefacts } from './generate.js';

const root = new URL('../', import.meta.url);
const out = await generateArtefacts();
writeFileSync(fileURLToPath(new URL('openapi.json', root)), out.openapiJson);
writeFileSync(fileURLToPath(new URL('src/client/schema.ts', root)), out.clientSchema);
