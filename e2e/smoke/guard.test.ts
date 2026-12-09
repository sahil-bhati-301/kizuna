import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveSmokeBase } from './guard.ts';

test('accepts staging hosts and localhost', () => {
  assert.equal(
    resolveSmokeBase('https://staging.kizuna.example/path'),
    'https://staging.kizuna.example',
  );
  assert.equal(resolveSmokeBase('http://localhost:3100'), 'http://localhost:3100');
  assert.equal(resolveSmokeBase('http://127.0.0.1:3100'), 'http://127.0.0.1:3100');
});

test('refuses unset, malformed, production-like and non-https hosts', () => {
  assert.throws(() => resolveSmokeBase(undefined), /SMOKE_BASE_URL/);
  assert.throws(() => resolveSmokeBase('not a url'), /valid URL/);
  assert.throws(() => resolveSmokeBase('https://kizuna.example'), /Refusing/);
  assert.throws(() => resolveSmokeBase('https://www.kizuna.example'), /Refusing/);
  assert.throws(() => resolveSmokeBase('https://staging.evil.example@kizuna.example'), /Refusing/);
  assert.throws(() => resolveSmokeBase('http://staging.kizuna.example'), /https/);
});
