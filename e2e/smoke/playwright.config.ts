import { defineConfig } from '@playwright/test';
import { resolveSmokeBase } from './guard.ts';

// Throws (and so stops the run) when SMOKE_BASE_URL is unset or does not look like staging.
const baseURL = resolveSmokeBase(process.env.SMOKE_BASE_URL);

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  timeout: 30_000,
  retries: 1,
  reporter: [['list']],
  use: {
    baseURL,
    launchOptions: process.env.E2E_CHROME_PATH
      ? { executablePath: process.env.E2E_CHROME_PATH, args: ['--no-sandbox'] }
      : {},
  },
});
