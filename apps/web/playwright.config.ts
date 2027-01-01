import { defineConfig, devices } from '@playwright/test';
import { NETWORK_HOST, WEB_PORT } from './e2e/addresses';

// Local stack (Testcontainers Postgres, API, Next dev server) is started by e2e/global-setup.ts.
// Needs Docker. Set E2E_CHROME_PATH to use an installed Chrome instead of Playwright's download.
const chromium = {
  launchOptions: process.env.E2E_CHROME_PATH
    ? { executablePath: process.env.E2E_CHROME_PATH, args: ['--no-sandbox'] }
    : {},
};
const phoneUrl = `http://${NETWORK_HOST}:${WEB_PORT}`;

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
  },
  projects: [
    { name: 'desktop', testIgnore: '**/phone.spec.ts', use: chromium },
    // W11-4: the browser engines of phones, over the network address as from a real phone.
    {
      name: 'android',
      testMatch: '**/phone.spec.ts',
      use: { ...devices['Pixel 7'], ...chromium, baseURL: phoneUrl },
    },
    {
      name: 'iphone',
      testMatch: '**/phone.spec.ts',
      use: { ...devices['iPhone 15'], baseURL: phoneUrl },
    },
  ],
});
