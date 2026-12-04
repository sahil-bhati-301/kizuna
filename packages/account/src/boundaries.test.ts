import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import * as account from './index.js';

// W06-2 AC1: package shape, the single public entry and identity/domain purity. The import-graph
// rule (domain imports only itself and kernel) is cruised in test/boundaries.

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(here, '..');
const repoRoot = resolve(pkgRoot, '../..');
const domainDir = join(here, 'identity/domain');
const domainSources = readdirSync(domainDir)
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
  .map((f) => ({ file: f, text: readFileSync(join(domainDir, f), 'utf8') }));
const importsOf = (text: string) =>
  [...text.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g)].map(
    (m) => m[1]!,
  );

describe('package (AC1)', () => {
  const pkg = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8'));

  it('is private, exports only "." (src/index.ts) and depends at runtime on kernel only', () => {
    expect(pkg.name).toBe('@kizuna/account');
    expect(pkg.private).toBe(true);
    expect(Object.keys(pkg.exports)).toEqual(['.']);
    expect(Object.keys(pkg.dependencies ?? {})).toEqual(['@kizuna/kernel']);
  });

  it('has its own CLAUDE.md and the identity domain, app and infra folders', () => {
    expect(existsSync(join(pkgRoot, 'CLAUDE.md'))).toBe(true);
    for (const layer of ['domain', 'app', 'infra']) {
      expect(statSync(join(here, 'identity', layer)).isDirectory(), layer).toBe(true);
    }
  });

  it('index re-exports the identity domain API', () => {
    for (const name of [
      'learningDayOf',
      'learningDayBounds',
      'changeSchedule',
      'defaultSettings',
      'validateTimezone',
      'validateDayStartHour',
      'validateDailyGoal',
      'validateDesiredRetention',
      'validateNewPerDayMax',
      'validateTrack',
    ]) {
      expect(account, name).toHaveProperty(name);
    }
  });
});

describe('identity/domain purity (AC1)', () => {
  it('imports only @kizuna/kernel or files in the same folder', () => {
    expect(domainSources.length).toBeGreaterThan(0);
    for (const { file, text } of domainSources) {
      for (const spec of importsOf(text)) {
        const ok = spec === '@kizuna/kernel' || /^\.\/[^/]+\.js$/.test(spec);
        expect(ok, `${file} imports ${spec}`).toBe(true);
      }
    }
  });

  it('never reads the clock or randomness', () => {
    for (const { file, text } of domainSources) {
      expect(text, file).not.toMatch(/\bDate\.now\b|\bMath\.random\b|new Date\(\)/);
    }
  });

  it('ESLint rejects Date.now, Math.random and new Date() under src/identity/domain/', async () => {
    const eslint = new ESLint({ cwd: repoRoot });
    const code = [
      'export const a = Date.now();',
      'export const b = Math.random();',
      'export const c = new Date();',
      '',
    ].join('\n');
    const [result] = await eslint.lintText(code, {
      filePath: join(here, 'identity/domain/__fixture__.ts'),
    });
    expect(result!.messages.map((m) => `${m.line}:${m.ruleId}`)).toEqual(
      expect.arrayContaining([
        '1:no-restricted-properties',
        '2:no-restricted-properties',
        '3:no-restricted-syntax',
      ]),
    );
  }, 30_000);

  it('dependency-cruiser applies the domain rules to sub-folder domains', async () => {
    const { createRequire } = await import('node:module');
    const config = createRequire(import.meta.url)(join(repoRoot, '.dependency-cruiser.cjs'));
    const rules = new Map<string, { from: { path: string | string[] } }>(
      config.forbidden.map((r: { name: string; from: { path: string | string[] } }) => [r.name, r]),
    );
    const file = 'packages/account/src/identity/domain/learning-day.ts';
    for (const name of [
      'domain-not-to-infra',
      'domain-not-to-app',
      'sub-module-domain-kernel-only',
    ]) {
      const from = [rules.get(name)?.from.path ?? []].flat();
      expect(
        from.some((p) => new RegExp(p).test(file)),
        name,
      ).toBe(true);
    }
  });
});
