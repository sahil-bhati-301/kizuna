import { createDocument } from 'zod-openapi';
import { PROBLEM_CONTENT_TYPE, problemSchema } from '../problem/problem.js';
import { routes, type Route } from '../routes/routes.js';

type Operation = Record<string, unknown>;

function operationFor(route: Route): Operation {
  const requestParams = {
    ...(route.params ? { path: route.params } : {}),
    ...(route.query ? { query: route.query } : {}),
    ...(route.headers ? { header: route.headers } : {}),
  };
  return {
    operationId: route.operationId,
    summary: route.summary,
    ...(Object.keys(requestParams).length > 0 ? { requestParams } : {}),
    ...(route.body
      ? { requestBody: { content: { 'application/json': { schema: route.body } } } }
      : {}),
    responses: {
      [route.successStatus]: {
        description: 'Success',
        content: { 'application/json': { schema: route.response } },
      },
      ...Object.fromEntries(
        (route.errorStatuses ?? []).map((status) => [
          status,
          {
            description: 'Error (RFC 9457 problem details)',
            content: { [PROBLEM_CONTENT_TYPE]: { schema: problemSchema } },
          },
        ]),
      ),
      default: {
        description: 'Error (RFC 9457 problem details)',
        content: { [PROBLEM_CONTENT_TYPE]: { schema: problemSchema } },
      },
    },
  };
}

/** Builds the OpenAPI 3.1 document from the route table. Pure and deterministic. */
export function buildOpenApiDocument(table: readonly Route[] = routes): object {
  const paths: Record<string, Record<string, Operation>> = {};
  for (const route of table) {
    (paths[route.path] ??= {})[route.method] = operationFor(route);
  }
  return createDocument({
    openapi: '3.1.0',
    info: { title: 'Kizuna API', version: '0.0.0' },
    paths,
  } as Parameters<typeof createDocument>[0]);
}
