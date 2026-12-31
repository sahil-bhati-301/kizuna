// Where the browser finds the kanji files of a release (W10-4): a content network, or in development
// the folder `pnpm content:load` writes, served by the API itself.
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { Config } from './config.js';

export type ContentFilesConfig = Partial<
  Pick<Config, 'NODE_ENV' | 'CONTENT_BASE_URL' | 'CONTENT_FILES_DIR'>
>;

/** The API's own route, and its public address through the web app's `/api` proxy. */
export const DEV_CONTENT = '/dev/content/releases/:semver/*';
const DEV_CONTENT_BASE = '/api/dev/content';

const WEB_INDEX = 'web-index.json';
const SEMVER = /^\d+\.\d+\.\d+(-[0-9a-z.-]+)?$/;
/** The only files served: no other path can be asked for, so none can leave the folder. */
const HASHED_FILE =
  /^(kanji\/[0-9a-f]+\.[0-9a-f]{16}\.json|strokes\/[0-9a-f]+\.[0-9a-f]{16}\.svg)$/;

/** The folder to serve; only in development, whatever else is configured. */
function localDir(config: ContentFilesConfig): string | undefined {
  return config.NODE_ENV === 'development' ? config.CONTENT_FILES_DIR : undefined;
}

/** The address of the release's index, or null when its files are not published anywhere. */
export async function contentIndexUrl(
  config: ContentFilesConfig,
  semver: string,
): Promise<string | null> {
  const path = `releases/${semver}/${WEB_INDEX}`;
  if (config.CONTENT_BASE_URL) return `${config.CONTENT_BASE_URL.replace(/\/+$/, '')}/${path}`;
  const dir = localDir(config);
  if (!dir) return null;
  return access(join(dir, semver, WEB_INDEX)).then(
    () => `${DEV_CONTENT_BASE}/${path}`,
    () => null,
  );
}

/** Development only: serves the folder at `DEV_CONTENT`. Elsewhere it registers nothing. */
export function serveContentFiles(app: FastifyInstance, config: ContentFilesConfig): void {
  const dir = localDir(config);
  if (!dir) return;
  app.get<{ Params: { semver: string; '*': string } }>(DEV_CONTENT, async (request, reply) => {
    const { semver, '*': path } = request.params;
    const hashed = HASHED_FILE.test(path);
    if (!SEMVER.test(semver) || !(hashed || path === WEB_INDEX)) return reply.callNotFound();
    const bytes = await readFile(join(dir, semver, path)).catch(() => null);
    if (!bytes) return reply.callNotFound();
    return reply
      .type(path.endsWith('.svg') ? 'image/svg+xml' : 'application/json')
      .header('cache-control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache')
      .send(bytes);
  });
}
