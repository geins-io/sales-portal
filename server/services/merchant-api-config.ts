import type { H3Event } from 'h3';

/**
 * Reads the raw `merchantApiUrl` runtime key, unparsed. Its own module so a
 * test can mock it: under vitest `useRuntimeConfig` cannot be stubbed (see
 * `configurator-config.ts`).
 */
export function readMerchantApiUrl(event: H3Event): unknown {
  return useRuntimeConfig(event).merchantApiUrl;
}
