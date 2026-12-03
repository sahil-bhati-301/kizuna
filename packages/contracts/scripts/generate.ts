import openapiTS, { astToString } from 'openapi-typescript';
import { buildOpenApiDocument } from '../src/openapi/document.js';

export interface Artefacts {
  openapiJson: string;
  clientSchema: string;
}

/** Fresh openapi.json text and the generated client schema. Shared by the script and freshness tests. */
export async function generateArtefacts(): Promise<Artefacts> {
  const openapiJson = `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`;
  const ast = await openapiTS(JSON.parse(openapiJson), { alphabetize: true });
  return { openapiJson, clientSchema: `${astToString(ast)}` };
}
