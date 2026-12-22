/**
 * `sentry.client.config.ts` initialises Sentry as a side effect of being
 * imported, so each test sets the runtime config and imports a fresh copy.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mockNuxtImport } from '@nuxt/test-utils/runtime';

const WORKER_URL = '/_nuxt/worker-bundler-test.js';

const { init, replayIntegration, runtimeConfig } = vi.hoisted(() => ({
  init: vi.fn(),
  replayIntegration: vi.fn((options: object) => ({ name: 'Replay', options })),
  runtimeConfig: {
    public: {
      environment: 'production',
      sentry: { dsn: '', environment: '' },
    },
  },
}));

vi.mock('@sentry/nuxt', () => ({
  init,
  replayIntegration,
  browserTracingIntegration: () => ({ name: 'BrowserTracing' }),
}));
vi.mock('#sentry-replay-worker', () => ({ default: WORKER_URL }));
mockNuxtImport('useRuntimeConfig', () => () => runtimeConfig);

async function loadConfig(environment: string, dsn: string) {
  runtimeConfig.public.sentry = { dsn, environment };
  vi.resetModules();
  await import('../../sentry.client.config');
}

const DSN = 'https://public@o0.ingest.sentry.io/0';

describe('sentry.client.config', () => {
  beforeEach(() => {
    init.mockClear();
    replayIntegration.mockClear();
  });

  it.each(['prod', 'staging', 'local'])(
    'records a replay only for a session with an error (%s)',
    async (environment) => {
      await loadConfig(environment, DSN);

      expect(init).toHaveBeenCalledWith(
        expect.objectContaining({
          environment,
          replaysSessionSampleRate: 0,
          replaysOnErrorSampleRate: 1,
        }),
      );
    },
  );

  // With the bundled worker left out of the build, a missing workerUrl means
  // uncompressed replays and no error to show for it.
  it('hands Replay the self-hosted compression worker', async () => {
    await loadConfig('prod', DSN);

    expect(replayIntegration).toHaveBeenCalledWith(
      expect.objectContaining({
        workerUrl: WORKER_URL,
        maskAllText: true,
        blockAllMedia: true,
      }),
    );
  });

  it('does not initialise without a DSN', async () => {
    await loadConfig('prod', '');

    expect(init).not.toHaveBeenCalled();
  });
});
