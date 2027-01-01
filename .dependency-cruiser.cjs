/** Module-boundary rules from docs/architecture-design.md §2.3 and §8.2. */
const { builtinModules } = require('node:module');
const { join } = require('node:path');

// Every Node builtin, with and without the node: prefix (fs/promises included).
const builtinPattern = builtinModules.join('|');

const diffHashFiles = '^apps/pipeline/src/domain/diff/diff(\\.test)?\\.ts$';
const ioTarget = {
  dependencyTypes: [
    'core',
    'npm',
    'npm-dev',
    'npm-peer',
    'npm-optional',
    'npm-bundled',
    'npm-no-pkg',
    'npm-unknown',
  ],
  path: `^(node:)?(${builtinPattern})$|node_modules/(pg|pg-boss|fastify|undici|axios)(/|$)`,
};

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      comment: 'The package graph has no cycles (arch 2.3).',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'module-public-api-only',
      comment: "A module's only import path is its src/index.ts (arch 2.3, 8.2).",
      severity: 'error',
      from: { path: '^(packages|apps)/([^/]+)/' },
      to: {
        path: '^packages/([^/]+)/(src/)?',
        pathNot: [
          '^$1/$2/',
          '^packages/[^/]+/src/index\\.ts$',
          // drills/grading and drills/session are separate public entries (also used by web).
          '^packages/drills/(src/)?(grading|session)/index\\.ts$',
          // @kizuna/kernel/db is kernel's server-only entry (W05-3 Q4a).
          '^packages/kernel/src/infra/index\\.ts$',
        ],
      },
    },
    {
      name: 'domain-not-to-infra',
      comment:
        'domain/ imports nothing from infra/ (arch 8.2), also in a sub-folder such as identity/.',
      severity: 'error',
      from: { path: ['/src/domain/', '/src/[^/]+/domain/'] },
      to: { path: ['/src/infra/', '/src/[^/]+/infra/'] },
    },
    {
      name: 'domain-not-to-app',
      comment:
        'domain/ is the innermost layer; it does not reach into app/ (sub-folders included).',
      severity: 'error',
      from: { path: ['/src/domain/', '/src/[^/]+/domain/'] },
      to: { path: ['/src/app/', '/src/[^/]+/app/'] },
    },
    {
      name: 'domain-no-io',
      comment:
        'domain/ is pure: no I/O modules (arch 2.3). Date.now and Math.random are caught by ESLint.',
      severity: 'error',
      from: { path: '/src/domain/', pathNot: diffHashFiles },
      to: ioTarget,
    },
    {
      name: 'domain-no-io-diff-hash',
      comment:
        'Exception: apps/pipeline diff.ts (and its test) may import node:crypto to hash; every other I/O module stays banned there. See docs/plan/backlog.md (W05-6).',
      severity: 'error',
      from: { path: diffHashFiles },
      to: { ...ioTarget, pathNot: '^(node:)?crypto$' },
    },
    {
      name: 'sub-module-domain-kernel-only',
      comment:
        'A sub-folder domain (e.g. packages/account/src/identity/domain/) is pure and imports only its own folder and @kizuna/kernel: no I/O, no npm, no app/infra (account.md 2.2, W06-2 AC1). Tests may import their runners.',
      severity: 'error',
      from: { path: '^packages/([^/]+)/src/([^/]+)/domain/', pathNot: '\\.test\\.ts$' },
      to: { pathNot: ['^packages/$1/src/$2/domain/', '^packages/kernel/src/index\\.ts$'] },
    },
    {
      name: 'drills-grading-wanakana-only',
      comment:
        'drills/grading runs in the browser and on the server: it imports only its own folder and wanakana (arch 8.2, W08-1 AC1). Tests may import their runners.',
      severity: 'error',
      from: { path: '^packages/drills/src/grading/', pathNot: '\\.test\\.ts$' },
      to: {
        pathNot: [
          '^packages/drills/src/grading/',
          // Bare when unresolved (the fixture tree), else its real path in the pnpm store.
          '^wanakana$',
          '(^|/)node_modules/wanakana/',
        ],
      },
    },
    {
      name: 'drills-session-own-folder-only',
      comment:
        'drills/session runs in the browser, on the server and in sim: it imports nothing but its own folder (W11-1 Q3). Tests may import their runners.',
      severity: 'error',
      from: { path: '^packages/drills/src/session/', pathNot: '\\.test\\.ts$' },
      to: { pathNot: '^packages/drills/src/session/' },
    },
    {
      name: 'contracts-imports-no-domain-module',
      comment: 'contracts imports only kernel types and Zod (arch 2.3).',
      severity: 'error',
      from: { path: '^packages/contracts/' },
      to: { path: '^packages/(content|memory|insights|drills|account|ui|sim)/' },
    },
    {
      name: 'kernel-db-server-only',
      comment:
        '@kizuna/kernel/db (src/infra, uses pg) is server-only: contracts and apps/web may not import it (W05-3 Q4a).',
      severity: 'error',
      from: { path: '^(packages/contracts|apps/web)/' },
      to: { path: '^packages/kernel/src/infra/' },
    },
    {
      name: 'sim-dev-and-ci-only',
      comment: 'packages/sim is dev and CI only: no app or other module may import it (arch 8.2).',
      severity: 'error',
      from: { pathNot: '^packages/sim/' },
      to: { path: '^packages/sim/' },
    },
    {
      name: 'sim-imports-kernel-memory-and-drills-only',
      comment:
        'packages/sim may import only kernel, memory and drills (for the planner, W09-4) among the workspace packages.',
      severity: 'error',
      from: { path: '^packages/sim/' },
      to: { path: '^packages/', pathNot: '^packages/(sim|kernel|memory|drills)/' },
    },
    {
      name: 'no-app-to-app',
      comment: 'An app may not import another app (arch 8.2).',
      severity: 'error',
      from: { path: '^apps/([^/]+)/' },
      to: { path: '^apps/([^/]+)/', pathNot: '^apps/$1/' },
    },
    {
      name: 'web-allow-list',
      comment:
        'apps/web may import only contracts, drills/grading, drills/session, content types and ui (arch 8.2).',
      severity: 'error',
      from: { path: '^apps/web/' },
      to: {
        path: '^packages/',
        pathNot: [
          '^packages/(contracts|content|ui)/',
          '^packages/drills/(src/)?(grading|session)/',
        ],
      },
    },
    {
      name: 'ui-web-only',
      comment: 'packages/ui is web-only: nothing but apps/web imports it (arch 8.2).',
      severity: 'error',
      from: { pathNot: ['^apps/web/', '^packages/ui/'] },
      to: { path: '^packages/ui/' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    exclude: { path: '(^|/)(dist|\\.turbo)/' },
    // Resolves @kizuna/<pkg> to packages/<pkg>/src (package exports point at dist/, excluded above).
    webpackConfig: { fileName: join(__dirname, '.dependency-cruiser.resolve.cjs') },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json'],
    },
  },
};
