import { z } from 'zod';
import type { Route } from './route.js';

// GET /v1/content/release (W10-4; web.md §7.3): where the browser finds the kanji files.

export const contentReleaseSchema = z
  .object({
    semver: z.string(),
    /**
     * The address of the release's `web-index.json`: a full URL, or a path on the site's own
     * origin. The file names inside it are relative to it.
     */
    indexUrl: z.string(),
  })
  .meta({ id: 'ContentRelease' });

export const getContentReleaseRoute = {
  operationId: 'getContentRelease',
  method: 'get',
  path: '/v1/content/release',
  summary: 'The current content release and the address of its file index',
  response: contentReleaseSchema,
  successStatus: 200,
  // 503: no release is loaded, or its files are not published. Studying needs neither answer.
  errorStatuses: [401, 503],
} as const satisfies Route;
