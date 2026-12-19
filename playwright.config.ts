import { defineConfig, devices, type Project } from '@playwright/test';
import { createHash, X509Certificate } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BASE_URL,
  EXPECTED_TENANT_ID,
  EXTERNAL_SERVER,
  PRODUCTION_BUILD,
  REMOTE_TARGET,
} from './tests/e2e/target';

/**
 * Playwright E2E Test Configuration
 *
 * Run E2E tests with:
 * - pnpm test:e2e         - Run all E2E tests
 * - pnpm test:e2e:ui      - Open Playwright UI
 * - pnpm test:e2e:debug   - Debug tests
 *
 * The target comes from the environment (tests/e2e/target.ts). One committed
 * default in every mode: `<tenant>.litium.test`, which the wildcard resolver
 * sends to 127.0.0.1 and the server looks up under `.litium.store`.
 *   PLAYWRIGHT_BASE_URL     origin under test (default: the team tenant)
 *   E2E_EXPECTED_TENANT_ID  tenant that origin must resolve to
 *   E2E_USERNAME/PASSWORD   test account; auth specs are out of scope without one
 *   E2E_PROD=1              build and test the production build (CI always does)
 *   E2E_EXTERNAL_SERVER=1   the target is already running; start nothing
 *   E2E_REMOTE=1            the target is a deployed environment on purpose
 *   E2E_ALLOW_ORDERS_FOR    tenant name the `orders` project may place a real
 *                           order on; see that project below
 *
 * Prerequisites (local development): `pnpm local:setup`, for the wildcard
 * resolver. Preflight L0 checks that the target resolves to this machine, so a
 * run cannot quietly test a deployed environment instead.
 *
 * The production build is served over https with a self-signed cert from
 * `infra/scripts/local-cert.sh` (`pnpm local:setup` runs it). It sets
 * `upgrade-insecure-requests` in its CSP and marks auth cookies Secure, so
 * over plain http no JavaScript loads and no session survives. The dev
 * server has neither behaviour and stays http.
 *
 * Preflight: five chained projects run before the browser projects and name
 * the layer that broke — reachability, liveness, identity, delivery,
 * session. Each lists every layer below it as a dependency, so when one
 * fails the scope reporter counts everything above it as blocked by that
 * layer. See docs/testing.md.
 *
 * The `orders` project is separate from all of this: it places a real order on
 * the tenant under test, so it runs only from e2e-order-placement.yml, by hand,
 * and the three browser projects ignore its folder. See docs/testing.md.
 *
 * @see https://playwright.dev/docs/test-configuration
 */

// Nitro's node-server preset serves TLS when NITRO_SSL_CERT / NITRO_SSL_KEY
// hold PEM *contents* (not paths). Read them here so `pnpm preview` started
// by Playwright gets them.
const CERT_DIR = resolve(import.meta.dirname, '.certs');
const CERT_FILE = resolve(CERT_DIR, 'local.crt');
const KEY_FILE = resolve(CERT_DIR, 'local.key');
function requireCertFiles() {
  if (!existsSync(CERT_FILE) || !existsSync(KEY_FILE)) {
    throw new Error(
      `Production-build e2e needs a TLS cert at ${CERT_DIR}. ` +
        'Run `infra/scripts/local-cert.sh` (or `pnpm local:setup`) first.',
    );
  }
}
function tlsEnv(): Record<string, string> {
  if (!PRODUCTION_BUILD) return {};
  requireCertFiles();
  return {
    NITRO_SSL_CERT: readFileSync(CERT_FILE, 'utf8'),
    NITRO_SSL_KEY: readFileSync(KEY_FILE, 'utf8'),
  };
}

// Chromium trusts the local cert by its public key instead of relying on
// ignoreHTTPSErrors, which overrides the cert error one request at a time:
// every new connection fails its handshake and the request restarts, and the
// pool hands each freed connection to the highest-priority waiter, the entry
// stylesheet. Behind a page's many module preloads it can restart 32 times,
// Chromium's limit, and the page renders unstyled (ERR_TOO_MANY_RETRIES).
// A deployed target (E2E_REMOTE) has a real cert and needs none of this.
function chromiumLaunchArgs(): string[] {
  if (!PRODUCTION_BUILD || REMOTE_TARGET) return [];
  requireCertFiles();
  const spki = new X509Certificate(readFileSync(CERT_FILE)).publicKey.export({
    type: 'spki',
    format: 'der',
  });
  const hash = createHash('sha256').update(spki).digest('base64');
  return [`--ignore-certificate-errors-spki-list=${hash}`];
}
const CHROMIUM_LAUNCH = { launchOptions: { args: chromiumLaunchArgs() } };

// The preview's keep-alive preload, appended to any NODE_OPTIONS already set.
// Why it exists: tests/e2e/preview-keepalive.mjs. Preflight L1 checks it.
function keepAliveEnv(): Record<string, string> {
  if (!PRODUCTION_BUILD) return {};
  const preload = resolve(
    import.meta.dirname,
    'tests/e2e/preview-keepalive.mjs',
  );
  return {
    NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import=${preload}`]
      .filter(Boolean)
      .join(' '),
  };
}

// Pre-accepted consent so CookieBanner never renders: it is fixed to the
// bottom (intercepting taps) and carries `role="dialog"` (colliding with every
// sheet a test selects). Key format from `useAnalyticsConsent`.
const CONSENT_STORAGE_STATE = {
  cookies: [],
  origins: [
    {
      origin: BASE_URL,
      localStorage: [
        {
          name: `analytics-consent-${EXPECTED_TENANT_ID}`,
          value: '"accepted"',
        },
      ],
    },
  ],
};

// Preflight layers, lowest first. Project names double as CI step names.
const PREFLIGHT_LAYERS = [
  { name: 'L0 reachability', file: 'l0-reachability', browser: false },
  { name: 'L1 liveness', file: 'l1-liveness', browser: false },
  { name: 'L2 identity', file: 'l2-identity', browser: false },
  { name: 'L3 delivery', file: 'l3-delivery', browser: true },
  { name: 'L4 session', file: 'l4-session', browser: true },
] as const;

const PREFLIGHT_PROJECT_NAMES = PREFLIGHT_LAYERS.map((l) => l.name);

// The scope reporter reads direct dependencies only, so every layer names
// all the layers below it; the first failed one in the list is the blocker.
const preflightProjects: Project[] = PREFLIGHT_LAYERS.map((layer, index) => ({
  name: layer.name,
  testMatch: new RegExp(`preflight/${layer.file}\\.spec\\.ts$`),
  dependencies: PREFLIGHT_PROJECT_NAMES.slice(0, index),
  ...(layer.browser
    ? { use: { ...devices['Desktop Chrome'], ...CHROMIUM_LAUNCH } }
    : {}),
}));

const PREFLIGHT_FILES = /preflight\//;

// The order-placement spec, which mutates the real backend. Its own project in
// its own folder is the structural half of the mutation gate: the three browser
// projects ignore the folder, and both workflows select projects by name, so no
// ordinary run can collect it whatever the environment says. Anchored on
// `e2e/orders/` rather than a bare `orders/` because Playwright matches these
// against the absolute file path.
const ORDERS_FILES = /e2e\/orders\//;

export default defineConfig({
  // Test directory
  testDir: './tests/e2e',

  // Test file pattern
  testMatch: '**/*.spec.ts',

  // Fail build on CI if tests are incomplete
  forbidOnly: !!process.env.CI,

  // No retries anywhere. A test that failed twice and passed on the third
  // attempt used to be reported green, which made "green in CI" a weaker
  // claim than "green locally". Retrying preflight was worse still: a
  // misconfigured tenant does not become correct on the second attempt, and
  // retrying a rate-limited sign-in makes the rate limit worse.
  retries: 0,

  // CI runners have 4 vCPUs. Measured on CI, two runs each, 4 workers against
  // 2: chromium −24 %, Mobile Chrome −14 %, webkit +3 % (webkit is capped
  // below). Locally, Playwright's default.
  workers: process.env.CI ? '100%' : undefined,

  // Reporter configuration
  // The scope reporter separates out-of-scope / blocked / unknown skips and
  // fails the run on an undeclared one (tests/e2e/reporters/scope-reporter.ts).
  reporter: process.env.CI
    ? [
        ['html', { outputFolder: 'playwright-report' }],
        ['github'],
        ['./tests/e2e/reporters/scope-reporter.ts'],
      ]
    : [
        ['html', { outputFolder: 'playwright-report' }],
        ['list'],
        ['./tests/e2e/reporters/scope-reporter.ts'],
      ],

  // Global timeout — extended for real API calls
  timeout: 60000,

  // As long as the server allows one Geins call (GEINS_REQUEST_TIMEOUT_MS).
  expect: {
    timeout: 20000,
  },

  // Shared settings for all tests
  use: {
    // Base URL for navigation — a tenant hostname, so the server resolves a tenant
    baseURL: BASE_URL,

    // Auth specs override this with the session layer's state, which inherits it.
    storageState: CONSENT_STORAGE_STATE,

    // The production build is served with a self-signed cert (see above).
    ignoreHTTPSErrors: PRODUCTION_BUILD,

    // Retries are zero, so `on-first-retry` would never record anything —
    // a red run would leave only the text log and a screenshot.
    trace: 'retain-on-failure',

    // Screenshot on failure
    screenshot: 'only-on-failure',

    // Off rather than `retain-on-failure`: the trace already carries the
    // screenshots, the DOM and the network for a failed test, and video is
    // the expensive half of that.
    video: 'off',

    // Extra HTTP headers
    extraHTTPHeaders: {
      'Accept-Language': 'en-US',
    },
  },

  projects: [
    ...preflightProjects,
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], ...CHROMIUM_LAUNCH },
      testIgnore: [PREFLIGHT_FILES, ORDERS_FILES],
      dependencies: PREFLIGHT_PROJECT_NAMES,
    },
    {
      name: 'Mobile Chrome',
      use: { ...devices['Pixel 5'], ...CHROMIUM_LAUNCH },
      testIgnore: [PREFLIGHT_FILES, ORDERS_FILES],
      dependencies: PREFLIGHT_PROJECT_NAMES,
    },
    // WebKit is Safari's engine. Some CSP/nonce defects (e.g. a duplicate
    // nonce attribute on an inline <style>) are tolerated by Chromium but
    // rejected by WebKit, so they are invisible to the Chromium projects.
    // Theme-color regressions must be caught here, against a production build
    // where the CSP is active (CI runs `pnpm preview`; locally use E2E_PROD=1).
    // Desktop Safari is DPR 2, which makes every srcset image and frame four
    // times the pixels and WebKit's suite about 1.3× slower; high-density
    // srcset stays covered by Mobile Chrome (2.75).
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'], deviceScaleFactor: 1 },
      testIgnore: [PREFLIGHT_FILES, ORDERS_FILES],
      dependencies: PREFLIGHT_PROJECT_NAMES,
      // On a 4-vCPU runner 4 webkit workers were no faster than 2: WebKit and
      // the preview server compete for the same cores.
      ...(process.env.CI ? { workers: 2 } : {}),
    },
    // Places a real order on the tenant under test. Never run by ci.yml or
    // e2e-full.yml — only by e2e-order-placement.yml, by hand, and only when
    // E2E_ALLOW_ORDERS_FOR names the tenant the origin resolves to.
    {
      name: 'orders',
      testMatch: /e2e\/orders\/.*\.spec\.ts$/,
      use: { ...devices['Desktop Chrome'], ...CHROMIUM_LAUNCH },
      dependencies: PREFLIGHT_PROJECT_NAMES,
      // Restated rather than inherited from the global zero: here a retry is a
      // second real order, so a later change to the global must not take this
      // project with it without someone reading this line.
      retries: 0,
      // The spec gives the platform 120s to make the order readable, and the
      // rest of the journey — discovering a product, the cart, checkout, the
      // confirmation, the list and the order detail — costs another 40 to 60s.
      // At 180000 Playwright would kill the test before the budget could be
      // exceeded, reporting its own timeout instead of the measured wait, which
      // is the one number the run exists to produce. Moves when the budget moves.
      timeout: 300000,
    },
  ],

  // Local server. CI starts the preview itself (E2E_EXTERNAL_SERVER=1) so the
  // preflight layers can run as separate steps against one server.
  // The strict production CSP (and thus the Safari theme-color bug) only exists
  // in a production build, so the webkit regression guard needs `pnpm preview`.
  webServer: EXTERNAL_SERVER
    ? undefined
    : {
        command: process.env.E2E_PROD
          ? 'pnpm build && pnpm preview'
          : PRODUCTION_BUILD
            ? 'pnpm preview'
            : 'pnpm dev',
        // A static file: it answers 200 whatever the tenant lookup or the
        // dev server's memory check say, and those are preflight's findings.
        url: `${BASE_URL}/favicon.ico`,
        ignoreHTTPSErrors: PRODUCTION_BUILD,
        // E2E=1 disables the dev overlays (see nuxt.config.ts). Only applies when
        // Playwright starts the server — otherwise use `E2E=1 pnpm dev`.
        // The TLS pair makes `pnpm preview` serve https (see tlsEnv above);
        // keepAliveEnv adds the preview's keep-alive preload.
        // The configurator fixture, whether the server is a dev boot or a
        // production build (E2E_PROD); every other environment runs
        // merchant-api.
        env: {
          E2E: '1',
          NUXT_CONFIGURATOR_BACKEND: 'fixture',
          ...tlsEnv(),
          ...keepAliveEnv(),
        },
        reuseExistingServer: !process.env.CI,
        // A local production build (E2E_PROD) needs much longer than a dev boot.
        timeout: process.env.E2E_PROD ? 360000 : 120000,
        stdout: 'pipe',
        stderr: 'pipe',
      },

  // Output folder for test artifacts
  outputDir: 'test-results',
});
