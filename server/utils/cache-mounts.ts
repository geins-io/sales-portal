/**
 * Storage mounts for Nitro's `cache` in the production build. Without them it
 * sits on the root memory driver, which has no size limit and ignores every
 * TTL, while SWR serves an entry whose refresh keeps failing with no end.
 *
 * The age is the store's: a successful refresh rewrites an entry and restarts
 * it, a failed one only reads it, so nothing here is served more than 24 hours
 * after its source last answered.
 *
 * nuxt.config.ts imports this file: keep it free of Nitro auto-imports.
 */
export const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export const CACHE_MAX_ENTRIES = 2000;

export const cacheMount = {
  driver: 'lru-cache',
  max: CACHE_MAX_ENTRIES,
  ttl: CACHE_MAX_AGE_MS,
};

/**
 * `@nuxt/icon`'s route keys its answers on the caller's `?icons=` list and
 * has no `base` option, so its own store sits on the prefix it writes to
 * (group `nuxt`, name `icon`): those keys cannot push other entries out.
 */
export const ICON_CACHE_BASE = 'cache:nuxt:icon';

export const ICON_CACHE_MAX_ENTRIES = 200;

export const iconCacheMount = {
  driver: 'lru-cache',
  max: ICON_CACHE_MAX_ENTRIES,
  ttl: CACHE_MAX_AGE_MS,
};
