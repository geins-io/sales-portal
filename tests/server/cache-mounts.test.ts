/**
 * Nitro's `cache` storage in the production build, on the real unstorage
 * drivers Nitro mounts. Keys are written the way Nitro writes them
 * (`[base, group, name, key].join(':')`, nitropack runtime/internal/cache.mjs);
 * the shapes are the ones a production build's storage held.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Storage } from 'unstorage';
import {
  CACHE_MAX_AGE_MS,
  CACHE_MAX_ENTRIES,
  ICON_CACHE_BASE,
  ICON_CACHE_MAX_ENTRIES,
  cacheMount,
  iconCacheMount,
} from '../../server/utils/cache-mounts';
import { productionStorage, testClock, type TestClock } from './storage-mounts';

const HOUR = 60 * 60 * 1000;

const marketsKey =
  '/cache:nitro/functions:channel-markets:736f6e6f72616c61623a317c7365.json';
const treeKey =
  '/cache:nitro/functions:category-tree:tenant_config_store_1|se_categories_sv-SE_SE|SEK.json';
const iconKey = (i: number) => `/cache:nuxt:icon:lucide_i${i}_2_hash${i}.json`;
const functionKey = (i: number) =>
  `/cache:nitro/functions:category-tree:store${i}.json`;

const entry = (value: unknown) => ({ value, mtime: 0, integrity: 'i' });

describe('the production cache mounts', () => {
  let storage: Storage;
  let clock: TestClock;

  beforeEach(async () => {
    clock = testClock();
    storage = await productionStorage(clock);
  });

  it('keeps the icon store at its limit and the channel markets and category tree in place', async () => {
    await storage.setItem(marketsKey, entry(['m']));
    await storage.setItem(treeKey, entry([]));

    for (let i = 0; i < 3000; i++) {
      await storage.setItem(iconKey(i), entry({ icons: {} }));
    }

    expect(await storage.getKeys(ICON_CACHE_BASE)).toHaveLength(
      ICON_CACHE_MAX_ENTRIES,
    );
    expect(await storage.getItem(iconKey(2999))).not.toBeNull();
    expect(await storage.getItem(marketsKey)).not.toBeNull();
    expect(await storage.getItem(treeKey)).not.toBeNull();
    expect(await storage.getKeys('cache')).toHaveLength(
      ICON_CACHE_MAX_ENTRIES + 2,
    );
  });

  it('evicts the least recently used cache entry past its limit', async () => {
    for (let i = 0; i <= CACHE_MAX_ENTRIES; i++) {
      await storage.setItem(functionKey(i), entry(i));
    }

    expect(await storage.getItem(functionKey(0))).toBeNull();
    expect(
      await storage.getItem(functionKey(CACHE_MAX_ENTRIES)),
    ).not.toBeNull();
    expect(await storage.getKeys('cache:nitro')).toHaveLength(
      CACHE_MAX_ENTRIES,
    );
  });

  // A failed SWR refresh reads the entry and writes nothing.
  it.each([
    ['cache', marketsKey],
    ['icon', iconKey(1)],
  ])(
    'drops an entry in the %s store not rewritten for longer than the maximum age, however often it was read',
    async (_store, key) => {
      await storage.setItem(key, entry(['m']));
      for (let hour = 0; hour < 24; hour++) {
        clock.pass(HOUR);
        if (hour < 23) expect(await storage.getItem(key)).not.toBeNull();
      }

      expect(await storage.getKeys('cache')).toHaveLength(1);
      clock.pass(1);

      expect(await storage.getItem(key)).toBeNull();
      expect(await storage.getKeys('cache')).toHaveLength(0);
    },
  );

  it('keeps an entry rewritten within the maximum age', async () => {
    await storage.setItem(marketsKey, entry(['old']));
    clock.pass(CACHE_MAX_AGE_MS - HOUR);
    await storage.setItem(marketsKey, entry(['new']));
    clock.pass(CACHE_MAX_AGE_MS - HOUR);

    expect(await storage.getItem(marketsKey)).toEqual(entry(['new']));

    clock.pass(HOUR + 1);
    expect(await storage.getItem(marketsKey)).toBeNull();
  });
});

describe('nuxt.config.ts mounts the cache stores', () => {
  it('puts them under $production, so `pnpm dev` keeps `cache` on disk', async () => {
    vi.stubGlobal('defineNuxtConfig', (config: unknown) => config);
    const { default: nuxtConfig } =
      (await import('../../nuxt.config')) as unknown as {
        default: {
          nitro: { storage: Record<string, unknown> };
          $production: { nitro: { storage: Record<string, unknown> } };
        };
      };

    expect(nuxtConfig.$production.nitro.storage.cache).toBe(cacheMount);
    expect(nuxtConfig.$production.nitro.storage[ICON_CACHE_BASE]).toBe(
      iconCacheMount,
    );
    expect(nuxtConfig.nitro.storage.cache).toBeUndefined();
    expect(nuxtConfig.nitro.storage[ICON_CACHE_BASE]).toBeUndefined();
  });
});
