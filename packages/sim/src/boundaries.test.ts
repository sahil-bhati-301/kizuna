import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

// W04-2 AC5 (no wall clock, no Math.random) and AC6 (own CLAUDE.md, dev and CI only, nothing imports
// sim, sim may import only kernel and memory, repo boundary rules apply).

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
  (file.startsWith('cli/') && spec.startsWith('node:'));

describe('package (AC6)', () => {
  const pkg = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8'));

  it('is private and exports only "." (src/index.ts)', () => {
    expect(pkg.name).toBe('@kizuna/sim');
    expect(pkg.private).toBe(true);
    expect(Object.keys(pkg.exports)).toEqual(['.']);
  });

  it('depends at runtime on kernel and memory only', () => {
    for (const dep of Object.keys(pkg.dependencies ?? {})) {
      expect(['@kizuna/kernel', '@kizuna/memory'], dep).toContain(dep);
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
    ]) {
      expect(files).toContain(f);
    }
  });

  it('sources import only kernel, memory or relative paths (plus node: builtins in src/cli/)', () => {
    expect(simSources.length).toBeGreaterThan(0);
    for (const { file, text } of simSources) {
      for (const spec of importsOf(text)) {
        expect(importAllowed(file, spec), `${file} imports ${spec}`).toBe(true);
      }
    }
  });

  it('allows node: builtins only under src/cli/ (W04-3 CLI reads the snapshot)', () => {
    expect(importAllowed('cli/workload.ts', 'node:fs')).toBe(true);
    expect(importAllowed('cli/workload.ts', 'node:zlib')).toBe(true);
    expect(importAllowed('domain/workload.ts', 'node:fs')).toBe(false);
    expect(importAllowed('domain/planner.ts', 'node:zlib')).toBe(false);
    expect(importAllowed('index.ts', 'node:fs')).toBe(false);
    // Bare builtins and other packages stay rejected, even in src/cli/.
    expect(importAllowed('cli/workload.ts', 'fs')).toBe(false);
    expect(importAllowed('cli/workload.ts', '@kizuna/content')).toBe(false);
  });
});

describe('nothing imports sim (AC6)', () => {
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

  it('no source outside packages/sim imports it', () => {
    for (const f of others.filter(isSource)) {
      for (const spec of importsOf(readFileSync(f, 'utf8'))) {
        expect(
          /^@kizuna\/sim(\/|$)|packages\/sim\//.test(spec),
          `${relative(repoRoot, f)}: ${spec}`,
        ).toBe(false);
      }
    }
  });

  // dependency-cruiser rule evaluation for plain path regexes (with $n back-references in to.*).
  type PathSpec = string | string[] | undefined;
  interface Rule {
    name: string;
    severity: string;
    from: { path?: PathSpec; pathNot?: PathSpec };
    to: { path?: PathSpec; pathNot?: PathSpec; [k: string]: unknown };
  }
  const list = (p: PathSpec) => (p === undefined ? [] : Array.isArray(p) ? p : [p]);
  function forbids(rule: Rule, from: string, to: string): boolean {
    const fromPaths = list(rule.from.path);
    const groups = fromPaths.length ? new RegExp(fromPaths[0]!).exec(from) : [from];
    if (!groups) return false;
    if (list(rule.from.pathNot).some((p) => new RegExp(p).test(from))) return false;
    const sub = (p: string) => p.replace(/\$(\d)/g, (_, i: string) => groups[Number(i)] ?? '');
    const toPaths = list(rule.to.path).map(sub);
    if (toPaths.length && !toPaths.some((p) => new RegExp(p).test(to))) return false;
    if (
      list(rule.to.pathNot)
        .map(sub)
        .some((p) => new RegExp(p).test(to))
    )
      return false;
    return true;
  }

  const config = createRequire(import.meta.url)(join(repoRoot, '.dependency-cruiser.cjs')) as {
    forbidden: Rule[];
  };
  // A rule aimed at sim specifically, not only the generic public-API rule.
  const simRules = config.forbidden.filter(
    (r) =>
      r.severity === 'error' &&
      list(r.to.path).some((p) => /sim/.test(p)) &&
      r.name !== 'contracts-imports-no-domain-module',
  );

  it('dependency-cruiser has an error rule forbidding any import of packages/sim from outside it', () => {
    expect(simRules.length).toBeGreaterThan(0);
    for (const [from, to] of [
      ['apps/server/src/main.ts', 'packages/sim/src/index.ts'],
      ['apps/web/src/page.tsx', 'packages/sim/src/index.ts'],
      ['packages/drills/src/domain/planner.ts', 'packages/sim/src/index.ts'],
      ['packages/memory/src/index.ts', 'packages/sim/src/index.ts'],
      ['packages/kernel/src/index.ts', 'packages/sim/src/domain/memory.ts'],
    ]) {
      expect(
        simRules.some((r) => forbids(r, from!, to!)),
        `${from} → ${to}`,
      ).toBe(true);
    }
  });

  it('the sim rule does not forbid sim importing itself, kernel or memory', () => {
    for (const [from, to] of [
      ['packages/sim/src/index.ts', 'packages/sim/src/domain/memory.ts'],
      ['packages/sim/src/domain/memory.ts', 'packages/memory/src/index.ts'],
      ['packages/sim/src/domain/memory.ts', 'packages/kernel/src/index.ts'],
    ]) {
      expect(
        simRules.some((r) => forbids(r, from!, to!)),
        `${from} → ${to}`,
      ).toBe(false);
    }
  });
});

describe('purity (AC5)', () => {
  it('no sim source uses Math.random, Date.now or new Date()', () => {
    for (const { file, text } of simSources) {
      expect(/\bMath\.random\b/.test(text), file).toBe(false);
      expect(/\bDate\.now\b/.test(text), file).toBe(false);
      expect(/\bnew Date\(\s*\)/.test(text), file).toBe(false);
    }
  });

  it('the repo ESLint domain rules apply to packages/sim/src/domain', async () => {
    const eslint = new ESLint({ cwd: repoRoot });
    const code = ['export const a = Date.now();', 'export const b = Math.random();', ''].join('\n');
    const [result] = await eslint.lintText(code, {
      filePath: join(pkgRoot, 'src/domain/__fixture__.ts'),
    });
    expect(result!.messages.map((m) => `${m.line}:${m.ruleId}`)).toEqual(
      expect.arrayContaining(['1:no-restricted-properties', '2:no-restricted-properties']),
    );
  }, 30_000);
});
