/**
 * Resolver aliases for dependency-cruiser (read through its webpackConfig option; webpack itself is not used).
 * '@kizuna/x' resolves to packages/x/src/index.ts and '@kizuna/x/sub' to packages/x/src/sub, because
 * package exports point at dist/, which the boundary config excludes.
 * '@kizuna/kernel/db' resolves to packages/kernel/src/infra/index.ts (its package export).
 * Relative to the working directory, so the fixture trees under test/boundaries resolve the same way.
 */
const { existsSync, readdirSync } = require('node:fs');
const { join } = require('node:path');

const packagesDir = join(process.cwd(), 'packages');
const alias = {};
// Subpath entries that are not src/<subpath>: listed first, so they win over the package alias.
const kernelDb = join(packagesDir, 'kernel', 'src', 'infra', 'index.ts');
if (existsSync(kernelDb)) alias['@kizuna/kernel/db'] = kernelDb;
if (existsSync(packagesDir)) {
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (entry.isDirectory()) alias[`@kizuna/${entry.name}`] = join(packagesDir, entry.name, 'src');
  }
}

module.exports = { resolve: { alias } };
