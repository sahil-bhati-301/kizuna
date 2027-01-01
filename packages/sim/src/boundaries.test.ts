import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// W04-2 AC6 parts that dependency-cruiser cannot express: package.json shape, own CLAUDE.md, npm
// imports, and manifests. Import-graph rules (nothing imports sim; sim imports only kernel, memory
// and drills, W09-4 AC1) are covered by test/boundaries (W05-6).

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(here, '..');
const repoRoot = resolve(pkgRoot, '../..');
const SKIP = new Set(['node_modules', 'dist', '.turbo', '__golden__']);

function walk(dir: string, keep: (f: string) => boolean): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, keep));
    else if (keep(full)) out.push(full);
  }
  return out;
}

const isSource = (f: string) => /\.(ts|tsx|js|mjs|cjs)$/.test(f);
const simSources = walk(here, (f) => isSource(f) && !f.endsWith('.test.ts')).map((f) => ({
  file: relative(here, f).replace(/\\/g, '/'),
  text: readFileSync(f, 'utf8'),
}));
const importsOf = (text: string) =>
  [...text.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g)].map(
    (m) => m[1]!,
  );
/** `file` is relative to src/. Node builtins (`node:` prefix only) are allowed in src/cli/ only. */
const importAllowed = (file: string, spec: string) =>
  spec.startsWith('.') ||
  spec === '@kizuna/kernel' ||
  spec === '@kizuna/memory' ||
  spec === '@kizuna/drills' ||
  (file.startsWith('cli/') && spec.startsWith('node:'));

describe('package (AC6)', () => {
  const pkg = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8'));

  it('is private and exports only "." (src/index.ts)', () => {
    expect(pkg.name).toBe('@kizuna/sim');
    expect(pkg.private).toBe(true);
    expect(Object.keys(pkg.exports)).toEqual(['.']);
  });

  it('depends at runtime on kernel, memory and drills only', () => {
    expect(Object.keys(pkg.dependencies ?? {})).toContain('@kizuna/drills');
    for (const dep of Object.keys(pkg.dependencies ?? {})) {
      expect(['@kizuna/kernel', '@kizuna/memory', '@kizuna/drills'], dep).toContain(dep);
    }
  });

  it('has its own CLAUDE.md, marked dev and CI only', () => {
    const file = join(pkgRoot, 'CLAUDE.md');
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, 'utf8')).toMatch(/dev and CI only/i);
  });

  it('has the expected source files', () => {
    const files = simSources.map((s) => s.file);
    for (const f of [
      'index.ts',
      'domain/memory.ts',
      'domain/answer.ts',
      'domain/latency.ts',
      'domain/adherence.ts',
      'domain/population.ts',
      'domain/curriculum.ts',
    ]) {
      expect(files).toContain(f);
    }
    // Its own copy of the choosing rules is gone (W09-4 AC1).
    expect(files).not.toContain('domain/planner.ts');
  });

  it('sources import only kernel, memory, drills or relative paths (plus node: builtins in src/cli/)', () => {
    expect(simSources.length).toBeGreaterThan(0);
    for (const { file, text } of simSources) {
      for (const spec of importsOf(text)) {
        expect(importAllowed(file, spec), `${file} imports ${spec}`).toBe(true);
      }
    }
  });

  it("the simulated day uses the app's planner, order and practice rule (W09-4 AC1)", () => {
    const text = simSources
      .filter((s) => importsOf(s.text).includes('@kizuna/drills'))
      .map((s) => s.text)
      .join('\n');
    for (const name of ['selectItems', 'sequence', 'isPractice', 'putBack', 'returns'])
      expect(text).toContain(name);
  });

  it('the rule that puts a missed question back exists once, in drills (W11-1 AC6)', () => {
    const web = walk(
      join(repoRoot, 'apps/web/src'),
      (f) => isSource(f) && !/\.test\.tsx?$/.test(f),
    );
    const sources = [...simSources.map((s) => join(here, s.file)), ...web];
    const copies = sources.filter((f) =>
      /function (putBack|freePlace)\b|(putBack|returns|REPEAT_AFTER)\s*=(?!=)/.test(
        readFileSync(f, 'utf8'),
      ),
    );
    expect(copies.map((f) => relative(repoRoot, f))).toEqual([]);
  });

  it('allows node: builtins only under src/cli/ (W04-3 CLI reads the snapshot)', () => {
    expect(importAllowed('cli/workload.ts', 'node:fs')).toBe(true);
    expect(importAllowed('cli/workload.ts', 'node:zlib')).toBe(true);
    expect(importAllowed('domain/workload.ts', 'node:fs')).toBe(false);
    expect(importAllowed('domain/curriculum.ts', 'node:zlib')).toBe(false);
    expect(importAllowed('index.ts', 'node:fs')).toBe(false);
    // Bare builtins and other packages stay rejected, even in src/cli/.
    expect(importAllowed('cli/workload.ts', 'fs')).toBe(false);
    expect(importAllowed('cli/workload.ts', '@kizuna/content')).toBe(false);
  });
});

describe('manifests (AC6)', () => {
  const others = ['packages', 'apps'].flatMap((top) =>
    walk(join(repoRoot, top), () => true).filter(
      (f) => !relative(repoRoot, f).replace(/\\/g, '/').startsWith('packages/sim/'),
    ),
  );

  it('no other package.json depends on @kizuna/sim', () => {
    for (const f of others.filter((f) => f.endsWith('package.json'))) {
      const pkg = JSON.parse(readFileSync(f, 'utf8'));
      for (const field of [
        'dependencies',
        'devDependencies',
        'peerDependencies',
        'optionalDependencies',
      ]) {
        expect(Object.keys(pkg[field] ?? {}), `${relative(repoRoot, f)} ${field}`).not.toContain(
          '@kizuna/sim',
        );
      }
    }
  });
});
