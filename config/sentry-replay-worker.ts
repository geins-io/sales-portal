import { createRequire } from 'node:module';

/**
 * Session Replay's compression worker, found through the packages that lead
 * from `@sentry/nuxt` to it, so it is always the version the SDK ships. Throws
 * when a step is missing: Replay itself would only fall back to sending
 * uncompressed recordings.
 */
export function resolveSentryReplayWorker(
  chain = [
    '@sentry/nuxt',
    '@sentry/vue',
    '@sentry/browser',
    '@sentry/replay/worker-bundler',
  ],
): string {
  return chain.reduce(
    (from, id) => createRequire(from).resolve(id),
    import.meta.url,
  );
}
