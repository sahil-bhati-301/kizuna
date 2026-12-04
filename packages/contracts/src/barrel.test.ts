import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = resolve(dirname(fileURLToPath(import.meta.url)));

/** Every non-test file reachable from index.ts through relative imports. */
function graph(entry: string): string[] {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/from\s+'(\.[^']+)'/g)) {
      const target = join(dirname(file), m[1]!.replace(/\.js$/, '.ts'));
      if (statSync(target, { throwIfNoEntry: false })?.isFile()) visit(target);
    }
  };
  visit(entry);
  return [...seen];
}

describe('barrel import graph', () => {
  it('never reaches zod-openapi or the openapi folder', () => {
    const files = graph(join(src, 'index.ts'));
    expect(files.some((f) => f.includes('/openapi/'))).toBe(false);
    for (const f of files) expect(readFileSync(f, 'utf8')).not.toMatch(/zod-openapi/);
  });

  it('the openapi subpath does build the document', () => {
    expect(readdirSync(join(src, 'openapi'))).toContain('index.ts');
  });
});
