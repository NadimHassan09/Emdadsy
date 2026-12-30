import { defineConfig, devices } from '@playwright/test';

/**
 * The browser flows with new orders in lira (J2 to J4), run by e2e-flows.sh after the dollar flows: real Chromium against the real running
 * application (Docker stack, demo-seeded database), through the admin and client portals.
 *
 *   ADMIN_URL=http://127.0.0.1:28080 CLIENT_URL=http://127.0.0.1:28081 npx playwright test -c playwright.lira.config.ts
 *
 * In CI the stack is started by .github/scripts/e2e-flows.sh. Each test creates its own data through
 * the API (unique names), so the flows also run against a demo database that already has data.
 * Never point this at staging or production.
 */
export default defineConfig({
  testDir: './e2e/flows-lira',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]] : 'list',
  use: {
    baseURL: process.env.ADMIN_URL ?? 'http://127.0.0.1:28080',
    viewport: { width: 1400, height: 1000 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1400, height: 1000 } } }],
});
