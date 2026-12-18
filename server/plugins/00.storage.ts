import redisDriver from 'unstorage/drivers/redis';
import { logger } from '../utils/logger';
import { parseRedisConnectionString } from '../utils/redis-connection';

/**
 * Prefix of every key the app writes to Redis. The Redis of an environment can
 * be shared with other apps (in Litium Cloud every app of the environment may
 * use it), so `keys()` and `clear()` on `kv` must never reach beyond this.
 */
const KV_REDIS_BASE = 'sales-portal';

/**
 * Mounts `kv` on Redis when `NUXT_STORAGE_DRIVER=redis` (connection string in
 * `NUXT_STORAGE_REDIS_URL`, password in `NUXT_STORAGE_REDIS_PASSWORD` or the
 * URL). `memory`, or no driver at all, keeps `kv` on the root memory driver,
 * per instance. Runs before the other plugins, so no request reaches `kv`
 * first.
 *
 * A misconfiguration throws and stops the server from starting: an unknown
 * driver, `redis` without a connection string, or one that does not parse. A
 * silent fallback to memory looks like a working deployment until a restart
 * wipes everything written to `kv`. Nothing connects here, though: the driver
 * connects on the first `kv` call, so a wrong password or an unreachable host
 * starts fine and fails there (and in `/api/health`).
 */
export default defineNitroPlugin(() => {
  // Runs once at startup, before any request: there is no event to pass.
  // eslint-disable-next-line sales-portal/require-runtime-config-event
  const { storage } = useRuntimeConfig();
  const driver = storage.driver || 'memory';
  if (driver === 'memory') return;

  if (driver !== 'redis') {
    throw new Error(
      `Unknown NUXT_STORAGE_DRIVER "${driver}": expected "memory" or "redis"`,
    );
  }

  if (!storage.redisUrl) {
    throw new Error(
      'NUXT_STORAGE_DRIVER is redis but NUXT_STORAGE_REDIS_URL is empty: set the connection string, or the driver to memory',
    );
  }

  const options = parseRedisConnectionString(
    storage.redisUrl,
    storage.redisPassword,
  );
  useStorage().mount('kv', redisDriver({ ...options, base: KV_REDIS_BASE }));

  logger.info('KV storage on Redis', {
    mode: options.sentinels ? 'sentinel' : 'standalone',
    ...(options.name && { sentinelMaster: options.name }),
    endpoints: options.url
      ? new URL(options.url).host
      : options.sentinels
        ? options.sentinels.map((s) => `${s.host}:${s.port}`).join(',')
        : `${options.host}:${options.port}`,
  });
});
