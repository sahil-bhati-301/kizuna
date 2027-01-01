// W05-6 AC1 to AC3: cruise a small fixture tree and check that each boundary rule fires on its
// deliberate violation (and only there), and that @kizuna/* imports resolve to package source.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const fixture = join(root, 'test/boundaries/fixture');
const depcruise = join(root, 'node_modules/.bin/depcruise');

const cruise = () => {
  const run = spawnSync(
    depcruise,
    [
      '--config',
      join(root, '.dependency-cruiser.cjs'),
      '--output-type',
      'json',
      'packages',
      'apps',
    ],
    { cwd: fixture, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  // depcruise exits non-zero when it finds errors, so check for a spawn failure or empty output instead.
  assert.ok(!run.error && run.stdout, `depcruise failed to run: ${run.error ?? run.stderr}`);
  return JSON.parse(run.stdout);
};
const result = cruise();

/** rule name -> sorted unique source files of its violations */
const fired = {};
for (const v of result.summary.violations) {
  (fired[v.rule.name] ??= new Set()).add(v.from);
}

const expected = {
  'module-public-api-only': ['packages/content/src/index.ts'],
  'domain-no-io': ['apps/pipeline/src/domain/diff/other.ts', 'packages/memory/src/domain/io.ts'],
  'domain-no-io-diff-hash': ['apps/pipeline/src/domain/diff/diff.ts'],
  'domain-not-to-infra': [
    'packages/account/src/identity/domain/impure.ts',
    'packages/memory/src/domain/layering.ts',
  ],
  'domain-not-to-app': ['packages/account/src/identity/domain/impure.ts'],
  'sub-module-domain-kernel-only': ['packages/account/src/identity/domain/impure.ts'],
  'drills-grading-wanakana-only': ['packages/drills/src/grading/impure.ts'],
  'drills-session-own-folder-only': ['packages/drills/src/session/impure.ts'],
  'contracts-imports-no-domain-module': ['packages/contracts/src/index.ts'],
  'sim-dev-and-ci-only': ['packages/memory/src/index.ts'],
  'sim-imports-kernel-memory-and-drills-only': ['packages/sim/src/stray.ts'],
  'no-app-to-app': ['apps/server/src/main.ts'],
  'web-allow-list': ['apps/web/src/page.ts'],
  'ui-web-only': ['apps/worker/src/main.ts'],
  // depcruise reports a cycle once, from one of its members.
  'no-circular': ['packages/kernel/src/a.ts'],
};

for (const [rule, files] of Object.entries(expected)) {
  test(`rule ${rule} fires on its deliberate violation`, () => {
    assert.deepEqual([...(fired[rule] ?? [])].sort(), files);
  });
}

test('the diff exception allows node:crypto in diff.ts only, and still bans other builtins there', () => {
  const diff = 'apps/pipeline/src/domain/diff/diff.ts';
  const hits = result.summary.violations.filter((v) => v.from === diff);
  assert.deepEqual(
    hits.map((v) => v.to),
    ['fs'],
  );
  const other = result.summary.violations.filter((v) => v.from.endsWith('diff/other.ts'));
  assert.deepEqual(
    other.map((v) => v.to),
    ['crypto'],
  );
});

test('a sub-folder domain (account identity/domain) imports nothing but kernel and itself (W06-2 AC1)', () => {
  const hits = (from) =>
    result.summary.violations
      .filter((v) => v.from === from && v.rule.name === 'sub-module-domain-kernel-only')
      .map((v) => v.to)
      .sort();
  assert.deepEqual(hits('packages/account/src/identity/domain/impure.ts'), [
    'fs',
    'packages/account/src/identity/app/service.ts',
    'packages/account/src/identity/infra/repo.ts',
    'packages/memory/src/index.ts',
  ]);
  const clean = 'packages/account/src/identity/domain/day.ts';
  assert.deepEqual(
    result.summary.violations.filter((v) => v.from === clean),
    [],
  );
  const deps = result.modules.find((m) => m.source === clean).dependencies.map((d) => d.resolved);
  assert.deepEqual(deps.sort(), [
    'packages/account/src/identity/domain/zone.ts',
    'packages/kernel/src/index.ts',
  ]);
});

test('drills/grading imports nothing but its own folder and wanakana; tests are exempt (W08-1 AC1)', () => {
  const from = (file) =>
    result.summary.violations.filter((v) => v.from === `packages/drills/src/grading/${file}`);
  assert.deepEqual(
    from('impure.ts')
      .map((v) => [v.rule.name, v.to])
      .sort(),
    ['drizzle-orm', 'fs', 'packages/drills/src/planner.ts', 'packages/memory/src/index.ts'].map(
      (to) => ['drills-grading-wanakana-only', to],
    ),
  );
  assert.deepEqual(from('index.ts'), []);
  assert.deepEqual(from('grade.test.ts'), []);
  const clean = result.modules.find((m) => m.source === 'packages/drills/src/grading/index.ts');
  assert.deepEqual(clean.dependencies.map((d) => d.resolved).sort(), [
    'packages/drills/src/grading/normalise.ts',
    'wanakana',
  ]);
});

test('drills/session imports nothing but its own folder; tests are exempt (W11-1)', () => {
  const from = (file) =>
    result.summary.violations.filter((v) => v.from === `packages/drills/src/session/${file}`);
  assert.deepEqual(
    from('impure.ts')
      .map((v) => [v.rule.name, v.to])
      .sort(),
    ['fs', 'packages/drills/src/grading/index.ts', 'packages/memory/src/index.ts', 'wanakana'].map(
      (to) => ['drills-session-own-folder-only', to],
    ),
  );
  assert.deepEqual(from('index.ts'), []);
  assert.deepEqual(from('pace.test.ts'), []);
  const clean = result.modules.find((m) => m.source === 'packages/drills/src/session/index.ts');
  assert.deepEqual(
    clean.dependencies.map((d) => d.resolved),
    ['packages/drills/src/session/pace.ts'],
  );
});

test('web may import drills/grading and drills/session (W11-1)', () => {
  const from = 'apps/web/src/session.ts';
  assert.deepEqual(
    result.summary.violations.filter((v) => v.from === from),
    [],
  );
  const deps = result.modules.find((m) => m.source === from).dependencies.map((d) => d.resolved);
  assert.deepEqual(deps.sort(), [
    'packages/drills/src/grading/index.ts',
    'packages/drills/src/session/index.ts',
  ]);
});

test('sim may import kernel, memory and drills, but no other package (W09-4 AC1)', () => {
  const of = (file) => {
    const from = `packages/sim/src/${file}`;
    return {
      violations: result.summary.violations.filter((v) => v.from === from).map((v) => v.to),
      deps: result.modules.find((m) => m.source === from).dependencies.map((d) => d.resolved),
    };
  };
  assert.deepEqual(of('stray.ts').violations, ['packages/content/src/index.ts']);
  const clean = of('day.ts');
  assert.deepEqual(clean.violations, []);
  assert.deepEqual(clean.deps.sort(), [
    'packages/drills/src/index.ts',
    'packages/kernel/src/index.ts',
    'packages/memory/src/index.ts',
  ]);
});

test('no other rule fires in the fixture', () => {
  assert.deepEqual(Object.keys(fired).sort(), Object.keys(expected).sort());
});

test('@kizuna/<pkg> and @kizuna/<pkg>/<subpath> resolve to package source', () => {
  const deps = (from) =>
    result.modules.find((m) => m.source === from).dependencies.map((d) => d.resolved);
  assert.deepEqual(deps('packages/content/src/index.ts'), ['packages/memory/src/internal.ts']);
  assert.deepEqual(deps('packages/contracts/src/index.ts'), ['packages/content/src/index.ts']);
  assert.deepEqual(deps('apps/web/src/page.ts'), ['packages/memory/src/index.ts']);
});
