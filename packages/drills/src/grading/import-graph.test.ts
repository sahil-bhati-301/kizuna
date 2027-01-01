// W08-1 AC1: everything the grading entry reaches, followed through the source files.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, test } from 'vitest';

const folder = dirname(fileURLToPath(import.meta.url));

/** Source files reached from `entry`, and the bare specifiers they import (type imports too). */
const walk = (entry: string) => {
  const files = new Set<string>();
  const external = new Set<string>();
  const queue = [entry];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (files.has(file)) continue;
    files.add(file);
    const { importedFiles } = ts.preProcessFile(readFileSync(file, 'utf8'), true, true);
    for (const { fileName } of importedFiles) {
      if (!fileName.startsWith('.')) {
        external.add(fileName);
        continue;
      }
      const target = resolve(dirname(file), fileName.replace(/\.js$/, '.ts'));
      if (!existsSync(target)) throw new Error(`${file} imports ${fileName}: no source file`);
      queue.push(target);
    }
  }
  return { files: [...files], external: [...external].sort() };
};

const graph = walk(resolve(folder, 'index.ts'));

test('the grading entry reaches wanakana and no other package (no drizzle-orm, no pg)', () => {
  expect(graph.external).toEqual(['wanakana']);
});

test('the grading entry reaches no source file outside its folder', () => {
  expect(graph.files.map((f) => relative(folder, f)).filter((f) => f.startsWith('..'))).toEqual([]);
});

test('the session entry reaches only its own folder and no package (W11-1)', () => {
  const session = resolve(folder, '../session');
  const { files, external } = walk(resolve(session, 'index.ts'));
  expect(external).toEqual([]);
  expect(files.map((f) => relative(session, f)).filter((f) => f.startsWith('..'))).toEqual([]);
});

test('wanakana itself brings in no further package', () => {
  const main = createRequire(import.meta.url).resolve('wanakana');
  const source = readFileSync(main, 'utf8');
  const { importedFiles } = ts.preProcessFile(source, true, true);
  expect(importedFiles.map((f) => f.fileName).filter((f) => !f.startsWith('.'))).toEqual([]);
});
