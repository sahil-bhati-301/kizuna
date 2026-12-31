import { defineConfig } from '@playwright/test';

// Local stack (Testcontainers Postgres, API, Next dev server) is started by e2e/global-setup.ts.
// Needs Docker. Set E2E_CHROME_PATH to use an installed Chrome instead of Playwright's download.
export const WEB_PORT = 3100;

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  globalSetup: './e2e/global-setup.ts',
  workers: 1,
  timeout: 60_000,
  // `next dev` compiles a page on its first visit.
  expect: { timeout: 15_000 },
  reporter: [['dot']],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'off',
    screenshot: 'only-on-failure',
    launchOptions: process.env.E2E_CHROME_PATH
      ? { executablePath: process.env.E2E_CHROME_PATH, args: ['--no-sandbox'] }
      : {},
  },
});
