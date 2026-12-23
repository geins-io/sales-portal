import {
  builtinDrivers,
  createStorage,
  type Driver,
  type Storage,
} from 'unstorage';
import {
  cacheMount,
  ICON_CACHE_BASE,
  iconCacheMount,
} from '../../server/utils/cache-mounts';
import {
  RESOLVE_URL_CACHE_BASE,
  resolveUrlCacheMount,
} from '../../server/utils/resolve-url-cache';

/** What Nitro does with a `nitro.storage` entry: look the driver up by name. */
export const driverFor = async (mount: {
  driver?: string;
}): Promise<Driver> => {
  const path = builtinDrivers[mount.driver as keyof typeof builtinDrivers];
  const { default: driver } = (await import(path)) as {
    default: (opts: unknown) => Driver;
  };
  return driver(mount);
};

export interface TestClock {
  perf: { now: () => number };
  pass: (ms: number) => void;
}

/**
 * A clock for lru-cache's `perf` option. It starts above 0, because lru-cache
 * reads a start time of 0 as "no TTL".
 */
export function testClock(): TestClock {
  let now = 1_000_000_000;
  return {
    perf: { now: () => now },
    pass: (ms) => {
      now += ms;
    },
  };
}

/**
 * A root storage with the production build's mounts, on the real drivers.
 * With a clock, their ages run on it; `ttlResolution: 0` stops lru-cache from
 * reusing one reading of the clock for a millisecond of real time.
 */
export async function productionStorage(clock?: TestClock): Promise<Storage> {
  const timed = <T extends object>(mount: T) =>
    clock ? { ...mount, perf: clock.perf, ttlResolution: 0 } : mount;
  const storage = createStorage();
  storage.mount('cache', await driverFor(timed(cacheMount)));
  storage.mount(ICON_CACHE_BASE, await driverFor(timed(iconCacheMount)));
  storage.mount(
    RESOLVE_URL_CACHE_BASE,
    await driverFor(timed(resolveUrlCacheMount)),
  );
  return storage;
}
