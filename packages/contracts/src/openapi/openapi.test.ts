import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generateArtefacts } from '../../scripts/generate.js';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('generated artefacts', () => {
  it('openapi.json is OpenAPI 3.1 with health, ready and the problem schema', () => {
    const doc = JSON.parse(read('../../openapi.json'));
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths)).toEqual([
      '/health',
      '/ready',
      '/v1/me',
      '/v1/me/settings',
      '/v1/sessions',
      '/v1/sessions/{id}',
      '/v1/sessions/{id}/answers',
      '/v1/sessions/{id}/complete',
      '/v1/items/{type}/{id}/actions',
      '/v1/content/release',
    ]);
    expect(doc.components.schemas.Problem.required).toEqual(
      expect.arrayContaining(['type', 'title', 'status', 'detail', 'instance', 'requestId']),
    );
    expect(doc.paths['/health'].get.responses.default.content).toHaveProperty(
      'application/problem+json',
    );
  });

  it('committed openapi.json matches a fresh generation (run pnpm --filter @kizuna/contracts openapi)', async () => {
    const fresh = await generateArtefacts();
    expect(read('../../openapi.json')).toBe(fresh.openapiJson);
  });

  it('committed client schema matches a fresh generation', async () => {
    const fresh = await generateArtefacts();
    expect(read('../client/schema.ts')).toBe(fresh.clientSchema);
  });
});
