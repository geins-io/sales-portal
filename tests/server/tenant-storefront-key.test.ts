import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { H3Event } from 'h3';

import {
  refreshFromWebhook,
  resolveTenantOutcome,
  storefrontKey,
  tenantConfigKey,
  tenantIdKey,
} from '../../server/utils/tenant';
import { processConfigRefresh } from '../../server/utils/webhook-handler';
import { getTenantSDK, type TenantSDK } from '../../server/services/_sdk';
import { resolveTenantCacheKey } from '../../server/services/categories';
import '../../server/utils/channel-markets';
import type { TenantConfig } from '#shared/types/tenant-config';

// The registry answers the account name as `tenantId` for every channel of an
// account. Two channels on one account must still resolve, cache and
// invalidate as two storefronts.

// Hoisted: the modules under test read these Nitro auto-imports at load time.
const { mockUseStorage, mockUseRuntimeConfig, cachedFunctionOptions } =
  vi.hoisted(() => {
    const mocks = {
      mockUseStorage: vi.fn(),
      mockUseRuntimeConfig: vi.fn(() => ({
        geins: { tenantApiUrl: 'https://merchant.example/store-settings' },
      })),
      // Each cached function's options, so a test can read its own key.
      cachedFunctionOptions: [] as Array<{
        name?: string;
        getKey?: (event: H3Event) => string;
      }>,
    };
    vi.stubGlobal('useStorage', mocks.mockUseStorage);
    vi.stubGlobal('useRuntimeConfig', mocks.mockUseRuntimeConfig);
    vi.stubGlobal(
      'defineCachedFunction',
      (fn: unknown, options: (typeof mocks.cachedFunctionOptions)[number]) => {
        mocks.cachedFunctionOptions.push(options ?? {});
        return fn;
      },
    );
    return mocks;
  });
vi.mock('#imports', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    useRuntimeConfig: mockUseRuntimeConfig,
    useStorage: mockUseStorage,
  };
});
vi.mock('#app/nuxt', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, useRuntimeConfig: mockUseRuntimeConfig };
});
vi.mock('nitropack/runtime/internal/config', async (importOriginal) => {
  const actual = (await importOriginal().catch(() => ({}))) as Record<
    string,
    unknown
  >;
  return { ...actual, useRuntimeConfig: mockUseRuntimeConfig };
});
vi.mock('nitropack/runtime/internal/storage', async (importOriginal) => {
  const actual = (await importOriginal().catch(() => ({}))) as Record<
    string,
    unknown
  >;
  return { ...actual, useStorage: mockUseStorage };
});
vi.mock('../../server/utils/logger', () => ({
  logger: { warn: vi.fn(), debug: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock('../../server/utils/dev-mode', () => ({ isDevMode: () => true }));

// The SDK packages only need to record the settings they were built with.
vi.mock('@geins/core', () => ({
  GeinsCore: class {
    constructor(public settings: { channel: string }) {}
  },
}));
vi.mock('@geins/crm', () => ({ GeinsCRM: vi.fn() }));
vi.mock('@geins/cms', () => ({ GeinsCMS: vi.fn() }));
vi.mock('@geins/oms', () => ({ GeinsOMS: vi.fn() }));
vi.mock('@geins/types', () => ({ RuntimeContext: { SERVER: 'server' } }));

function registryRecord(
  account: string,
  hostname: string,
  alias: string,
  channelId: string,
  appHostname?: string,
) {
  return {
    accountName: account,
    apiKey: 'k',
    assetPath: null,
    updatedAt: '2026-01-01T00:00:00.000Z',
    channelSettings: {
      channelId,
      defaultHostName: hostname,
      hostNames: [hostname, alias],
      defaultLocale: 'sv-SE',
      defaultMarket: 'se',
      locales: ['sv-SE'],
      markets: ['se'],
    },
    appSettings: {
      mode: channelId === '1|se' ? 'commerce' : 'catalog',
      features: {},
      ...(appHostname === undefined ? {} : { hostname: appHostname }),
    },
  };
}

function memoryStorage() {
  const store = new Map<string, unknown>();
  const storage = {
    store,
    getItem: async <T>(key: string): Promise<T | null> =>
      store.has(key) ? (store.get(key) as T) : null,
    setItem: vi.fn(async (key: string, value: unknown) => {
      store.set(key, value);
    }),
    removeItem: vi.fn(async (key: string) => {
      store.delete(key);
    }),
    hasItem: vi.fn(async (key: string) => store.has(key)),
  };
  mockUseStorage.mockReturnValue(storage);
  return storage;
}

function eventFor(hostname: string, config: TenantConfig): H3Event {
  return {
    context: { tenant: { hostname, tenantId: config.accountName, config } },
  } as unknown as H3Event;
}

function channelOf(sdk: TenantSDK): string {
  return (sdk.core as unknown as { settings: { channel: string } }).settings
    .channel;
}

interface Storefront {
  account: string;
  host: string;
  alias: string;
  channelId: string;
  appHostname?: string;
}

/** The account and channel `kv` holds an answer for under a storefront key. */
function storedUnder(storage: ReturnType<typeof memoryStorage>, key: string) {
  const { answer } = storage.store.get(tenantConfigKey(key)) as {
    answer: ReturnType<typeof registryRecord>;
  };
  return [
    answer.accountName,
    answer.channelSettings.channelId,
    ...answer.channelSettings.hostNames,
  ];
}

const identity = (s: Storefront) => [s.account, s.channelId, s.host, s.alias];

/** Answers the registry lookup for every host and alias of `list`. */
function stubRegistry(list: Storefront[]) {
  const records = new Map(
    list.flatMap((s) => {
      const record = registryRecord(
        s.account,
        s.host,
        s.alias,
        s.channelId,
        s.appHostname,
      );
      return [
        [s.host, record],
        [s.alias, record],
      ] as const;
    }),
  );
  const fetchSpy = vi.fn(async (url: string) => {
    const hostname = new URL(url).searchParams.get('hostname') ?? '';
    const record = records.get(hostname);
    return {
      ok: Boolean(record),
      status: record ? 200 : 404,
      json: async () => record,
    } as unknown as Response;
  });
  globalThis.fetch = fetchSpy as unknown as typeof fetch;
  return fetchSpy;
}

/**
 * Two storefronts on one account, each with one alias. Names carry a per-test
 * prefix because the SDK cache and the negative cache are module state shared
 * by every test in the file.
 */
function storefronts(prefix: string) {
  const account = `${prefix}-account`;
  const a: Storefront = {
    account,
    host: `${prefix}-a.example`,
    alias: `${prefix}-a-alias.example`,
    channelId: '1|se',
  };
  const b: Storefront = {
    account,
    host: `${prefix}-b.example`,
    alias: `${prefix}-b-alias.example`,
    channelId: '2|se',
  };
  return { account, a, b, fetchSpy: stubRegistry([a, b]) };
}

async function resolved(hostname: string): Promise<TenantConfig> {
  const { config } = await resolveTenantOutcome(hostname);
  if (!config) throw new Error(`${hostname} did not resolve`);
  return config;
}

describe('two channels on one account', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mockUseStorage.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('each host resolves to its own channel, and KV holds one config per storefront', async () => {
    const storage = memoryStorage();
    const { account, a, b, fetchSpy } = storefronts('resolve');

    const firstB = await resolved(b.host);
    const firstA = await resolved(a.host);
    const secondB = await resolved(b.host);

    expect(firstB.accountName).toBe(account);
    expect(firstA.accountName).toBe(account);
    expect(firstB.channelSettings.channelId).toBe('2|se');
    expect(firstA.channelSettings.channelId).toBe('1|se');
    expect(secondB.channelSettings.channelId).toBe('2|se');
    // The third lookup is a KV hit: A did not overwrite B's entry.
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(storedUnder(storage, `${account}:1|se`)).toEqual(identity(a));
    expect(storedUnder(storage, `${account}:2|se`)).toEqual(identity(b));
    expect(storage.store.get(tenantIdKey(a.alias))).toBe(`${account}:1|se`);
  });

  it('two accounts on the same channel get two entries', async () => {
    const storage = memoryStorage();
    const one: Storefront = {
      account: 'first-account',
      host: 'first.example',
      alias: 'www.first.example',
      channelId: '1|se',
    };
    const two: Storefront = {
      ...one,
      account: 'second-account',
      host: 'second.example',
      alias: 'www.second.example',
    };
    stubRegistry([one, two]);

    await resolved(one.host);
    await resolved(two.host);

    expect(storedUnder(storage, 'first-account:1|se')).toEqual(identity(one));
    expect(storedUnder(storage, 'second-account:1|se')).toEqual(identity(two));
    expect(storage.store.get(tenantIdKey(one.host))).toBe('first-account:1|se');
    expect(storage.store.get(tenantIdKey(two.host))).toBe(
      'second-account:1|se',
    );
  });

  it('falls back to the hostname when account or channel is missing', () => {
    const config = (
      { accountName = 'acct', channelId = '1|se' } = {},
      hostname = 'shop.example',
    ) =>
      ({
        hostname,
        accountName,
        channelSettings: { channelId },
      }) as unknown as TenantConfig;

    expect(storefrontKey(config(), 'req.example')).toBe('acct:1|se');
    expect(storefrontKey(config({ channelId: '|se' }), 'req.example')).toBe(
      'shop.example',
    );
    expect(storefrontKey(config({ channelId: '1|' }), 'req.example')).toBe(
      'shop.example',
    );
    expect(storefrontKey(config({ channelId: '' }), 'req.example')).toBe(
      'shop.example',
    );
    expect(storefrontKey(config({ accountName: '' }), 'req.example')).toBe(
      'shop.example',
    );
    expect(storefrontKey(config({ channelId: '|se' }, ''), 'req.example')).toBe(
      'req.example',
    );
  });

  it('a config with neither channel nor hostname is keyed by the requested hostname', async () => {
    const storage = memoryStorage();
    // An empty channel, no defaultHostName and an empty
    // appSettings.hostname: the schema accepts every one of them as "", which
    // would otherwise collapse onto one shared key.
    const hostA = 'empty-a.example';
    const hostB = 'empty-b.example';
    const blank = {
      account: 'empty-account',
      host: '',
      channelId: '|',
      appHostname: '',
    };
    stubRegistry([
      { ...blank, alias: hostA },
      { ...blank, alias: hostB },
    ]);

    const configA = await resolved(hostA);
    const configB = await resolved(hostB);

    expect(configB).not.toBe(configA);
    expect(configA.hostname).toBe('');
    expect(configA.channelSettings.channelId).toBe('|');
    expect(storage.store.has(tenantConfigKey(''))).toBe(false);
    expect(storedUnder(storage, hostA)).toContain(hostA);
    expect(storedUnder(storage, hostB)).toContain(hostB);
    expect(storage.store.get(tenantIdKey(hostA))).toBe(hostA);
    expect(await resolved(hostB)).toBe(configB);
  });

  it('an alias shares its storefront entry without a second registry call', async () => {
    const storage = memoryStorage();
    const { a, fetchSpy } = storefronts('alias');

    const viaHost = await resolved(a.host);
    const viaAlias = await resolved(a.alias);

    expect(viaAlias).toBe(viaHost);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(storage.store.get(tenantIdKey(a.alias))).toBe(
      storage.store.get(tenantIdKey(a.host)),
    );
  });

  it('the stored config, the SDK and the category tree get one entry per storefront', async () => {
    const storage = memoryStorage();
    const { a, b } = storefronts('caches');
    const configB = await resolved(b.host);
    const configA = await resolved(a.host);
    const eventB = eventFor(b.host, configB);
    const eventA = eventFor(a.host, configA);

    expect(storedUnder(storage, storefrontKey(configA, a.host))).toEqual(
      identity(a),
    );
    expect(storedUnder(storage, storefrontKey(configB, b.host))).toEqual(
      identity(b),
    );
    expect(resolveTenantCacheKey(eventA)).not.toBe(
      resolveTenantCacheKey(eventB),
    );

    const sdkB = await getTenantSDK(eventB);
    const sdkA = await getTenantSDK(eventA);
    expect(sdkA).not.toBe(sdkB);
    expect(channelOf(sdkB)).toBe('2');
    expect(channelOf(sdkA)).toBe('1');
    expect(await getTenantSDK(eventFor(a.alias, configA))).toBe(sdkA);
  });

  it('a config refresh for one storefront leaves the other storefront cached', async () => {
    const storage = memoryStorage();
    const { a, b, fetchSpy } = storefronts('webhook');
    const configB = await resolved(b.host);
    const configA = await resolved(a.host);
    const sdkB = await getTenantSDK(eventFor(b.host, configB));
    const sdkA = await getTenantSDK(eventFor(a.host, configA));
    storage.removeItem.mockClear();
    fetchSpy.mockClear();

    await processConfigRefresh(
      {
        clientIp: '203.0.113.7',
        secrets: [],
        rawBody: JSON.stringify({ hostname: a.host }),
        signatureHeader: undefined,
        webhookId: undefined,
        contentLength: 0,
      },
      storage,
      (host) =>
        refreshFromWebhook(host, 'https://merchant.example/store-settings'),
    );

    // Only the named storefront is asked for, and it stays in place.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain(a.host);
    expect(await resolved(a.alias)).toEqual(configA);
    expect(await resolved(b.host)).toBe(configB);
    expect(storage.store.has(tenantIdKey(b.host))).toBe(true);
    // Its channel markets, the one Nitro cache entry left.
    expect(storage.removeItem).toHaveBeenCalledTimes(1);
    expect(await getTenantSDK(eventFor(b.host, configB))).toBe(sdkB);
    expect(await getTenantSDK(eventFor(a.host, configA))).not.toBe(sdkA);
  });

  // The key is taken from the cached function's own options, so the webhook
  // and the cache are compared, not two copies of the key format.
  it("a config refresh clears that storefront's channel-markets entry", async () => {
    const storage = memoryStorage();
    const { a, b } = storefronts('channel-markets');
    const configB = await resolved(b.host);
    const configA = await resolved(a.host);
    const channelMarkets = cachedFunctionOptions.find(
      (o) => o.name === 'channel-markets',
    );
    const entry = (host: string, config: TenantConfig) =>
      `nitro/functions:channel-markets:${channelMarkets?.getKey?.(eventFor(host, config))}.json`;
    storage.removeItem.mockClear();

    await processConfigRefresh(
      {
        clientIp: '203.0.113.7',
        secrets: [],
        rawBody: JSON.stringify({ hostname: a.alias }),
        signatureHeader: undefined,
        webhookId: undefined,
        contentLength: 0,
      },
      storage,
      (host) =>
        refreshFromWebhook(host, 'https://merchant.example/store-settings'),
    );

    expect(channelMarkets?.getKey).toBeTypeOf('function');
    expect(storage.removeItem).toHaveBeenCalledWith(entry(a.host, configA));
    expect(storage.removeItem).not.toHaveBeenCalledWith(entry(b.host, configB));
  });
});
