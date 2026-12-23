/**
 * The resolver's cache mount, run on the real unstorage drivers Nitro mounts,
 * next to the production build's other mounts: `cache`, where the channel
 * markets and the category tree live, and the root memory driver.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Storage } from 'unstorage';
import {
  RESOLVE_URL_CACHE_BASE,
  RESOLVE_URL_CACHE_MAX_ENTRIES,
  resolveUrlCacheMount,
} from '../../server/utils/resolve-url-cache';
import { productionStorage, testClock, type TestClock } from './storage-mounts';

// The storage key Nitro's defineCachedEventHandler writes an entry under
// (nitropack runtime/internal/cache.mjs: [base, group, name, key].join(':')).
const handlerKey = (base: string, key: string) =>
  `${base}:nitro/handlers:_:${key}.json`;
const resolverKey = (i: number) =>
  handlerKey(RESOLVE_URL_CACHE_BASE, `hostsesvlpath${i}`);
const marketsKey =
  '/cache:nitro/functions:channel-markets:736f6e6f72616c61623a317c7365.json';
const rootKey = 'other:entry';
const HOUR = 60 * 60 * 1000;

const fillResolver = async (storage: Storage, from: number, to: number) => {
  for (let i = from; i < to; i++) {
    await storage.setItem(resolverKey(i), { value: { body: `{"i":${i}}` } });
  }
};

describe('resolve-url cache mount', () => {
  let storage: Storage;
  let clock: TestClock;

  beforeEach(async () => {
    clock = testClock();
    storage = await productionStorage(clock);
  });

  it('evicts the oldest entry once the cap is reached', async () => {
    await fillResolver(storage, 0, RESOLVE_URL_CACHE_MAX_ENTRIES + 1);

    expect(await storage.getItem(resolverKey(0))).toBeNull();
    expect(
      await storage.getItem(resolverKey(RESOLVE_URL_CACHE_MAX_ENTRIES)),
    ).not.toBeNull();
    expect(await storage.getKeys(RESOLVE_URL_CACHE_BASE)).toHaveLength(
      RESOLVE_URL_CACHE_MAX_ENTRIES,
    );
  });

  it('keeps an entry that was read and evicts the least recently used one', async () => {
    await fillResolver(storage, 0, RESOLVE_URL_CACHE_MAX_ENTRIES);
    await storage.getItem(resolverKey(0));
    await fillResolver(
      storage,
      RESOLVE_URL_CACHE_MAX_ENTRIES,
      RESOLVE_URL_CACHE_MAX_ENTRIES + 1,
    );

    expect(await storage.getItem(resolverKey(0))).not.toBeNull();
    expect(await storage.getItem(resolverKey(1))).toBeNull();
  });

  it('drops an entry not rewritten for longer than an hour', async () => {
    await fillResolver(storage, 0, 1);
    clock.pass(HOUR);
    expect(await storage.getItem(resolverKey(0))).not.toBeNull();

    clock.pass(1);

    expect(await storage.getItem(resolverKey(0))).toBeNull();
  });

  it('leaves entries on the root and the cache mount alone when the resolver fills up', async () => {
    await storage.setItem(marketsKey, { value: ['m'] });
    await storage.setItem(rootKey, 'kept');
    await fillResolver(storage, 0, RESOLVE_URL_CACHE_MAX_ENTRIES * 2);

    expect(await storage.getItem(marketsKey)).not.toBeNull();
    expect(await storage.getKeys('cache')).toHaveLength(1);
    expect(await storage.getItem(rootKey)).toBe('kept');
  });
});

describe('nuxt.config.ts mounts the resolver cache', () => {
  it('puts resolveUrlCacheMount on the resolver base under nitro.storage', async () => {
    vi.stubGlobal('defineNuxtConfig', (config: unknown) => config);
    const { default: nuxtConfig } =
      (await import('../../nuxt.config')) as unknown as {
        default: { nitro: { storage: Record<string, unknown> } };
      };

    expect(nuxtConfig.nitro.storage[RESOLVE_URL_CACHE_BASE]).toBe(
      resolveUrlCacheMount,
    );
  });
});
