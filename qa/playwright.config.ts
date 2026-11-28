import { defineConfig, devices } from '@playwright/test';
import { ADMIN_URL, CLIENT_URL, IGNORE_TLS, assertStagingOnly } from './lib/env';

assertStagingOnly();

const dev = {
  desktop: { viewport: { width: 1920, height: 1080 } },
  laptop: { viewport: { width: 1366, height: 768 } },
  tablet: { viewport: { width: 820, height: 1180 }, hasTouch: true },
  mobile: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
} as const;

const ui = (app: 'admin' | 'client') =>
  (Object.keys(dev) as (keyof typeof dev)[]).map((d) => ({
    name: `${app}-${d}`,
    testMatch: /.*\.ui\.spec\.ts/,
    use: {
      ...devices['Desktop Chrome'], ...dev[d],
      baseURL: app === 'admin' ? ADMIN_URL : CLIENT_URL,
      ignoreHTTPSErrors: IGNORE_TLS,
      storageState: `.auth/${app}.json`,
    },
    metadata: { app },
  }));

/**
 * Projects:  api  | admin-{desktop,laptop,tablet,mobile} | client-{…}
 * Run:  npx playwright test -c qa/playwright.config.ts --project=api --grep @blocking
 */
export default defineConfig({
  testDir: './tests',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: process.env.CI ? 4 : 6,
  retries: 1,
  reporter: [['list'], ['./reporters/why-reporter.ts'], ['html', { outputFolder: 'reports/html', open: 'never' }]],
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  globalSetup: process.env.QA_SKIP_UI_LOGIN ? undefined : './lib/global-setup.ts',
  projects: [
    { name: 'api', testMatch: /.*\.api\.spec\.ts|.*\.unit\.spec\.ts/ },
    ...ui('admin'),
    ...ui('client'),
  ],
});
