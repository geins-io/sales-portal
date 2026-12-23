import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import type { H3Event } from 'h3';
import { createStorage, prefixStorage, type Storage } from 'unstorage';

import {
  refreshFromWebhook,
  resolveTenantOutcome,
  tenantConfigKey,
  tenantIdKey,
} from '../../server/utils/tenant';
import { processConfigRefresh } from '../../server/utils/webhook-handler';
import { getTenantSDK } from '../../server/services/_sdk';
import type { TenantConfig } from '#shared/types/tenant-config';
import { productionStorage } from './storage-mounts';

// The stored config's one path: what the merchant API answered, its age, the
// refresh that renews it and the webhook that asks for one. The storages are
// real ones on the memory driver, so values go through the same JSON
// round-trip as in production.

const API_URL = 'https://merchant.example/store-settings';
const MINUTE = 60_000;
/** The age that starts a refresh. */
const MAX_AGE = 60 * MINUTE;

const { mockUseStorage, mockUseRuntimeConfig, mockLogger, mockCapture } =
  vi.hoisted(() => {
    const mocks = {
      mockUseStorage: vi.fn(),
      mockUseRuntimeConfig: vi.fn((_event?: unknown) => ({
        geins: { tenantApiUrl: 'https://merchant.example/store-settings' },
      })),
      mockLogger: {
        warn: vi.fn(),
        debug: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
      },
      mockCapture: vi.fn(),
    };
    vi.stubGlobal('useStorage', mocks.mockUseStorage);
    vi.stubGlobal('useRuntimeConfig', mocks.mockUseRuntimeConfig);
    return mocks;
  });
vi.mock('#imports', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  useRuntimeConfig: mockUseRuntimeConfig,
  useStorage: mockUseStorage,
}));
vi.mock('#app/nuxt', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  useRuntimeConfig: mockUseRuntimeConfig,
}));
vi.mock('nitropack/runtime/internal/config', async (importOriginal) => ({
  ...((await importOriginal().catch(() => ({}))) as Record<string, unknown>),
  useRuntimeConfig: mockUseRuntimeConfig,
}));
vi.mock('nitropack/runtime/internal/storage', async (importOriginal) => ({
  ...((await importOriginal().catch(() => ({}))) as Record<string, unknown>),
  useStorage: mockUseStorage,
}));
vi.mock('../../server/utils/logger', () => ({ logger: mockLogger }));
vi.mock('@sentry/nuxt', () => ({ captureException: mockCapture }));
vi.mock('../../server/utils/dev-mode', () => ({ isDevMode: () => false }));
vi.mock('@geins/core', () => ({ GeinsCore: vi.fn() }));
vi.mock('@geins/crm', () => ({ GeinsCRM: vi.fn() }));
vi.mock('@geins/cms', () => ({ GeinsCMS: vi.fn() }));
vi.mock('@geins/oms', () => ({ GeinsOMS: vi.fn() }));
vi.mock('@geins/types', () => ({ RuntimeContext: { SERVER: 'server' } }));

interface Answer {
  accountName?: string;
  apiKey: string;
  channelSettings: Record<string, unknown> & { hostNames: string[] };
  appSettings: Record<string, unknown>;
}

function answerFor(
  account: string,
  hostNames: string[],
  mode: 'commerce' | 'catalog' = 'commerce',
  channelId = '1|se',
): Answer {
  return {
    accountName: account,
    apiKey: 'k',
    channelSettings: {
      channelId,
      defaultHostName: hostNames[0],
      hostNames,
      defaultLocale: 'sv-SE',
      defaultMarket: 'se',
      locales: ['sv-SE'],
      markets: ['se'],
    },
    appSettings: { mode, features: {} },
  };
}

type Reply = Answer | number | 'unreadable' | 'refused';

/** The merchant API: what it says per host name, changeable during a test. */
const replies = new Map<string, Reply>();
const asked: string[] = [];
/** Set to hold every answer back until the test lets it go. */
let gate: Promise<void> | undefined;

async function merchantApi(url: string): Promise<Response> {
  const host = new URL(url).searchParams.get('hostname') ?? '';
  asked.push(host);
  // Read when asked, like the real API: a held answer is an old one.
  const reply = structuredClone(replies.get(host) ?? 404);
  await gate;
  if (reply === 'refused') throw new TypeError('fetch failed');
  if (reply === 'unreadable') return new Response('<html>', { status: 200 });
  if (typeof reply === 'number') return new Response(null, { status: reply });
  return Response.json(reply);
}

function serve(answer: Answer, hosts = answer.channelSettings.hostNames) {
  for (const host of hosts) replies.set(host, answer);
}

function hold(): () => void {
  let release = () => {};
  gate = new Promise((resolve) => {
    release = () => {
      gate = undefined;
      resolve();
    };
  });
  return release;
}

let kv: Storage;
let root: Storage;
let cache: Storage;

/** Lets work nobody awaits finish. */
async function settle() {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
}

function pass(ms: number) {
  vi.setSystemTime(Date.now() + ms);
}

async function modeOf(host: string): Promise<string | undefined> {
  return (await resolveTenantOutcome(host)).config?.mode;
}

async function configOf(host: string): Promise<TenantConfig> {
  const { config } = await resolveTenantOutcome(host);
  if (!config) throw new Error(`${host} did not resolve`);
  return config;
}

function sdkOf(host: string, config: TenantConfig) {
  return getTenantSDK({
    context: { tenant: { hostname: host, config } },
  } as unknown as H3Event);
}

function marketsKey(storefront: string): string {
  return `nitro/functions:channel-markets:${Buffer.from(storefront).toString('hex')}.json`;
}

/** Puts a client and a markets entry in place; answers whether each is left. */
async function builtFrom(host: string, storefront: string) {
  const config = await configOf(host);
  const sdk = await sdkOf(host, config);
  await cache.setItem(marketsKey(storefront), { value: ['m'] });
  return async () => ({
    sdk: (await sdkOf(host, config)) === sdk,
    markets: await cache.hasItem(marketsKey(storefront)),
  });
}

const KEPT = { sdk: true, markets: true };
const CLEARED = { sdk: false, markets: false };

let ip = 0;
function webhook(hostname: string) {
  return processConfigRefresh(
    {
      clientIp: `203.0.113.${ip++}`,
      secrets: [],
      rawBody: JSON.stringify({ hostname }),
      signatureHeader: undefined,
      webhookId: undefined,
      contentLength: 0,
    },
    kv,
    (host) => refreshFromWebhook(host, API_URL),
  );
}

interface Stored {
  answer: Answer;
  fetchedAt: number;
}
const stored = (key: string) => kv.getItem<Stored>(tenantConfigKey(key));

const originalFetch = globalThis.fetch;

// Names are unique per test: the notes, the copies and the running refreshes
// are module state.
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  kv = createStorage();
  root = await productionStorage();
  cache = prefixStorage(root, 'cache');
  mockUseStorage.mockImplementation((name: string) => {
    if (name === 'kv') return kv;
    if (name === 'cache') return cache;
    throw new Error(`No storage "${name}"`);
  });
  globalThis.fetch = merchantApi as unknown as typeof fetch;
  replies.clear();
  asked.length = 0;
  gate = undefined;
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
  globalThis.fetch = originalFetch;
});

describe('the stored value', () => {
  it('is the answer as received with the time it was asked for', async () => {
    const answer = answerFor('raw', ['raw.example']);
    serve(answer);
    const sentAt = Date.now();
    const release = hold();
    const first = configOf('raw.example');
    await settle();
    pass(3000);
    release();
    await first;

    expect(await stored('raw:1|se')).toEqual({ answer, fetchedAt: sentAt });
  });

  it.each([
    ['a built config', { accountName: 'old', hostname: 'HOST', aliases: [] }],
    ['no fetch time', { answer: answerFor('old', ['HOST']) }],
    ['no answer', { fetchedAt: 1, answer: null }],
    ['text', 'garbage'],
  ])('in another shape (%s) is fetched again', async (name, value) => {
    const host = `shape-${name.replaceAll(' ', '-')}.example`;
    serve(answerFor('shape', [host], 'catalog'));
    await kv.setItem(tenantIdKey(host), 'shape:1|se');
    await kv.setItem(
      tenantConfigKey('shape:1|se'),
      JSON.parse(JSON.stringify(value).replaceAll('HOST', host)),
    );

    expect(await modeOf(host)).toBe('catalog');
    expect(asked).toEqual([host]);
    expect((await stored('shape:1|se'))?.answer.accountName).toBe('shape');
  });

  it('that no longer builds is fetched again', async () => {
    const host = 'unbuildable.example';
    const broken = answerFor('unbuildable', [host]);
    delete broken.accountName;
    serve(answerFor('unbuildable', [host]));
    await kv.setItem(tenantIdKey(host), 'unbuildable:1|se');
    await kv.setItem(tenantConfigKey('unbuildable:1|se'), {
      answer: broken,
      fetchedAt: Date.now(),
    });

    expect(await modeOf(host)).toBe('commerce');
    expect(asked).toEqual([host]);
  });
});

describe('the age', () => {
  it('younger than 60 minutes: used as is', async () => {
    serve(answerFor('young', ['young.example']));
    await modeOf('young.example');
    pass(MAX_AGE - 1);

    await modeOf('young.example');
    await settle();

    expect(asked).toHaveLength(1);
  });

  it('60 minutes old: served at once, refreshed once behind any number of requests', async () => {
    const host = 'aged.example';
    serve(answerFor('aged', [host]));
    await modeOf(host);
    serve(answerFor('aged', [host], 'catalog'));
    pass(MAX_AGE);
    const release = hold();

    const during = await Promise.all([1, 2, 3].map(() => modeOf(host)));
    expect(during).toEqual(['commerce', 'commerce', 'commerce']);
    expect(asked).toHaveLength(2);

    release();
    await settle();
    expect(await modeOf(host)).toBe('catalog');
    expect(asked).toHaveLength(2);
  });

  it('starts once the page has answered, never from a call inside its render', async () => {
    const host = 'whole-page.example';
    serve(answerFor('whole-page', [host]));
    await modeOf(host);
    serve(answerFor('whole-page', [host], 'catalog'));
    pass(MAX_AGE);
    const res = new ServerResponse(new IncomingMessage(new Socket()));
    const page = { context: {}, node: { res } } as unknown as H3Event;
    // What Nitro hands a server-side fetch: no connection behind it.
    const inner = {
      context: {},
      node: { res: { once: (_: string, start: () => void) => start() } },
    } as unknown as H3Event;

    await resolveTenantOutcome(host, page);
    await settle();
    const { config } = await resolveTenantOutcome(host, inner);
    await settle();
    expect(config?.mode).toBe('commerce');
    expect(asked).toHaveLength(1);

    res.emit('close');
    await settle();
    expect(asked).toHaveLength(2);
    expect(await modeOf(host)).toBe('catalog');
  });

  it('a request still on the old settings does not leave its client to the next one', async () => {
    const host = 'new-key.example';
    serve(answerFor('new-key', [host]));
    const inFlight = await configOf(host);
    serve({ ...answerFor('new-key', [host]), apiKey: 'k2' });
    pass(MAX_AGE);
    await modeOf(host);
    await settle();

    const late = await sdkOf(host, inFlight);
    const next = await sdkOf(host, await configOf(host));

    expect(late.settings.apiKey).toBe('k');
    expect(next.settings.apiKey).toBe('k2');
    expect(await sdkOf(host, await configOf(host))).toBe(next);
  });

  it('a changed answer kv would not store still clears the client and the markets', async () => {
    const host = 'no-write.example';
    serve(answerFor('no-write', [host]));
    const left = await builtFrom(host, 'no-write:1|se');
    serve(answerFor('no-write', [host], 'catalog'));
    pass(MAX_AGE);
    vi.spyOn(kv, 'setItem').mockRejectedValueOnce(new Error('kv is down'));

    await modeOf(host);
    await settle();

    expect(mockLogger.error).toHaveBeenCalledOnce();
    expect(await modeOf(host)).toBe('catalog');
    expect(await left()).toEqual(CLEARED);
  });

  it('the refresh reads no request', async () => {
    const host = 'no-request.example';
    serve(answerFor('no-request', [host]));
    await modeOf(host);
    pass(MAX_AGE);
    const release = hold();
    await resolveTenantOutcome(host, { context: {} } as unknown as H3Event);
    mockUseRuntimeConfig.mockClear();

    release();
    await settle();

    expect(mockUseRuntimeConfig).not.toHaveBeenCalled();
    expect((await stored('no-request:1|se'))?.fetchedAt).toBe(Date.now());
  });

  it('the same answer renews the time and keeps what was built', async () => {
    const host = 'same.example';
    const answer = answerFor('same', [host]);
    serve(answer);
    const left = await builtFrom(host, 'same:1|se');
    const before = await configOf(host);
    pass(MAX_AGE);

    await modeOf(host);
    await settle();

    expect(await stored('same:1|se')).toEqual({
      answer,
      fetchedAt: Date.now(),
    });
    expect(await configOf(host)).toBe(before);
    expect(await left()).toEqual(KEPT);
    expect(mockLogger.warn).not.toHaveBeenCalledWith(
      expect.stringContaining('keeping the stored config'),
      expect.anything(),
    );
  });

  it('a changed answer clears the client and the markets of that storefront only', async () => {
    const a = 'changed-a.example';
    const b = 'changed-b.example';
    serve(answerFor('changed', [a]));
    serve(answerFor('changed', [b], 'commerce', '2|se'));
    const leftA = await builtFrom(a, 'changed:1|se');
    const leftB = await builtFrom(b, 'changed:2|se');
    serve(answerFor('changed', [a], 'catalog'));
    pass(MAX_AGE);

    await modeOf(a);
    await settle();

    expect(await modeOf(a)).toBe('catalog');
    expect(await leftA()).toEqual(CLEARED);
    expect(await modeOf(b)).toBe('commerce');
    expect(await leftB()).toEqual(KEPT);
  });

  it('a changed host list moves the mappings and clears the note of a new name', async () => {
    const [host, dropped, added] = [
      'names.example',
      'names-old.example',
      'names-new.example',
    ];
    serve(answerFor('names', [host, dropped]));
    await modeOf(host);
    // Late, so the note is still there when the refresh runs.
    pass(MAX_AGE - 1000);
    expect((await resolveTenantOutcome(added)).outcome).toBe('unknown-tenant');
    replies.delete(dropped);
    serve(answerFor('names', [host, added]));
    pass(1000);
    // Asked by the dropped name: a 404 for it is not the end of the store.
    await modeOf(dropped);
    await settle();

    expect(await kv.hasItem(tenantIdKey(dropped))).toBe(false);
    expect(await kv.getItem(tenantIdKey(added))).toBe('names:1|se');
    const calls = asked.length;
    expect(await modeOf(added)).toBe('commerce');
    expect(await modeOf(host)).toBe('commerce');
    expect(asked).toHaveLength(calls);
    expect((await resolveTenantOutcome(dropped)).outcome).toBe(
      'unknown-tenant',
    );
  });

  it('drops the mapping of a name taken off the store, asked by another name', async () => {
    const [host, dropped] = ['trim.example', 'trim-old.example'];
    serve(answerFor('trim', [host, dropped]));
    await modeOf(host);
    serve(answerFor('trim', [host]));
    pass(MAX_AGE);

    await modeOf(host);
    await settle();

    expect(await kv.hasItem(tenantIdKey(dropped))).toBe(false);
    expect(await kv.hasItem(tenantIdKey(host))).toBe(true);
  });

  it('keeps the mapping of a name answered 404 but still listed', async () => {
    const [host, alias] = ['listed.example', 'listed-alias.example'];
    serve(answerFor('listed', [host, alias]));
    await modeOf(host);
    replies.delete(alias);
    pass(MAX_AGE);

    await modeOf(alias);
    await settle();

    expect(asked).toEqual([host, alias, host]);
    expect(await kv.getItem(tenantIdKey(alias))).toBe('listed:1|se');
  });

  it('leaves a dropped name that another storefront has taken over', async () => {
    const [host, shared] = ['giver.example', 'shared-name.example'];
    serve(answerFor('giver', [host, shared]));
    await modeOf(host);
    await kv.setItem(tenantIdKey(shared), 'taker:1|se');
    serve(answerFor('giver', [host]), [host]);
    pass(MAX_AGE);

    await modeOf(host);
    await settle();

    expect(await kv.getItem(tenantIdKey(shared))).toBe('taker:1|se');
  });
});

describe('a refresh that fails', () => {
  it.each<[string, (host: string) => Reply]>([
    ['connection refused', () => 'refused'],
    ['an error status', () => 500],
    ['an unreadable body', () => 'unreadable'],
    [
      'an answer without channelSettings',
      () => ({ appSettings: {} }) as unknown as Answer,
    ],
    ['a body that is no object', () => null as unknown as Answer],
    [
      'an answer the schema refuses',
      (host) => {
        const answer = answerFor('x', [host]);
        delete answer.accountName;
        return answer;
      },
    ],
  ])(
    '%s: keeps the config, writes no note, asks once a minute',
    async (name, reply) => {
      const slug = name.replaceAll(' ', '-').toLowerCase();
      const host = `${slug}.example`;
      const answer = answerFor(slug, [host]);
      serve(answer);
      const left = await builtFrom(host, `${slug}:1|se`);
      const before = await stored(`${slug}:1|se`);
      // `?? 404` in the fake would swallow a null body.
      const broken = reply(host);
      if (broken === null) {
        globalThis.fetch = (async (url: string) => {
          asked.push(url);
          return Response.json(null);
        }) as unknown as typeof fetch;
      } else {
        replies.set(host, broken);
      }
      pass(MAX_AGE);

      for (const wait of [0, 30_000, 29_000]) {
        pass(wait);
        expect((await resolveTenantOutcome(host)).outcome).toBe('resolved');
        await settle();
      }
      expect(asked).toHaveLength(2);
      expect(await stored(`${slug}:1|se`)).toEqual(before);
      expect(await left()).toEqual(KEPT);
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('keeping the stored config'),
        expect.objectContaining({ storefront: `${slug}:1|se` }),
      );

      pass(1000);
      await modeOf(host);
      await settle();
      expect(asked).toHaveLength(3);
    },
  );

  it('every name unknown: an age refresh still keeps the config', async () => {
    const hosts = ['gone-age.example', 'gone-age-alias.example'];
    serve(answerFor('gone-age', hosts));
    await modeOf(hosts[0]!);
    replies.clear();
    pass(MAX_AGE);

    await modeOf(hosts[0]!);
    await settle();

    expect(asked).toEqual([hosts[0], ...hosts]);
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('unknown-tenant; keeping the stored config'),
      expect.anything(),
    );
    expect(await modeOf(hosts[0]!)).toBe('commerce');
    expect(await modeOf(hosts[1]!)).toBe('commerce');
  });

  it('never throws, whatever kv does', async () => {
    const host = 'kv-down.example';
    serve(answerFor('kv-down', [host]));
    await modeOf(host);
    serve(answerFor('kv-down', [host], 'catalog'));
    pass(MAX_AGE);
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const release = hold();
    await modeOf(host);
    await settle();
    vi.spyOn(kv, 'getItem').mockRejectedValue(new Error('kv is down'));
    vi.spyOn(kv, 'setItem').mockRejectedValue(new Error('kv is down'));

    release();
    await settle();
    process.off('unhandledRejection', unhandled);

    expect(unhandled).not.toHaveBeenCalled();
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.stringContaining('kv-down:1|se'),
      expect.objectContaining({ message: 'kv is down' }),
      expect.anything(),
    );
  });
});

describe('the webhook', () => {
  it('has the new config in place when it answers', async () => {
    const host = 'hook.example';
    serve(answerFor('hook', [host]));
    const left = await builtFrom(host, 'hook:1|se');
    serve(answerFor('hook', [host], 'catalog'));

    await webhook(host);

    expect(asked).toHaveLength(2);
    expect(await modeOf(host)).toBe('catalog');
    expect(asked).toHaveLength(2);
    expect(await left()).toEqual(CLEARED);
  });

  it('clears the client and the markets when the answer is unchanged', async () => {
    const host = 'hook-same.example';
    serve(answerFor('hook-same', [host]));
    const left = await builtFrom(host, 'hook-same:1|se');
    pass(1000);

    await webhook(host);

    expect((await stored('hook-same:1|se'))?.fetchedAt).toBe(Date.now());
    expect(await left()).toEqual(CLEARED);
  });

  it.each<[string, Reply]>([
    ['unreachable', 'refused'],
    ['unreadable', 'unreadable'],
  ])(
    'keeps the config when the merchant API is %s, and clears as always',
    async (name, reply) => {
      const host = `hook-${name}.example`;
      serve(answerFor(`hook-${name}`, [host]));
      const left = await builtFrom(host, `hook-${name}:1|se`);
      replies.set(host, reply);

      await expect(webhook(host)).resolves.toEqual({ invalidated: true });

      expect((await resolveTenantOutcome(host)).outcome).toBe('resolved');
      expect(await left()).toEqual(CLEARED);
    },
  );

  it('fetches for itself while an age refresh runs, whose older answer then loses', async () => {
    const host = 'hook-race.example';
    serve(answerFor('hook-race', [host]));
    await modeOf(host);
    pass(MAX_AGE);
    const release = hold();
    await modeOf(host);
    await settle();
    gate = undefined;
    pass(1000);
    serve(answerFor('hook-race', [host], 'catalog'));

    await webhook(host);
    expect(await modeOf(host)).toBe('catalog');
    release();
    await settle();

    expect(asked).toHaveLength(3);
    expect(await modeOf(host)).toBe('catalog');
    expect((await stored('hook-race:1|se'))?.answer.appSettings.mode).toBe(
      'catalog',
    );
  });

  it('wins over an older answer whose kv read came back in the same tick', async () => {
    const host = 'hook-tick.example';
    serve(answerFor('hook-tick', [host]));
    await modeOf(host);
    pass(MAX_AGE);
    const releaseAge = hold();
    await modeOf(host);
    await settle();
    pass(1000);
    serve(answerFor('hook-tick', [host], 'catalog'));
    const releaseWebhook = hold();
    const answered = webhook(host);
    await settle();

    // Both have their answer and wait for the same stored value, webhook first.
    let releaseReads = () => {};
    const reads = new Promise<void>((resolve) => (releaseReads = resolve));
    const getItem = kv.getItem.bind(kv);
    const spy = vi.spyOn(kv, 'getItem').mockImplementation(async (key) => {
      const value = await getItem(key);
      await reads;
      return value;
    });
    releaseWebhook();
    await settle();
    releaseAge();
    await settle();
    expect(spy).toHaveBeenCalledTimes(2);
    releaseReads();
    await answered;
    await settle();
    spy.mockRestore();

    expect(await modeOf(host)).toBe('catalog');
    expect((await stored('hook-tick:1|se'))?.answer.appSettings.mode).toBe(
      'catalog',
    );
  });

  it('a removed alias loses its mapping, the store stays', async () => {
    const [host, alias] = ['hook-alias.example', 'hook-alias-old.example'];
    serve(answerFor('hook-alias', [host, alias]));
    await modeOf(host);
    replies.clear();
    serve(answerFor('hook-alias', [host]));

    await webhook(alias);

    expect(asked).toEqual([host, alias, host]);
    expect(await kv.hasItem(tenantIdKey(alias))).toBe(false);
    expect(await modeOf(host)).toBe('commerce');
    expect((await resolveTenantOutcome(alias)).outcome).toBe('unknown-tenant');
  });

  it('a name the stored config had already dropped loses its mapping too', async () => {
    const [host, stray] = ['hook-stray.example', 'hook-stray-old.example'];
    serve(answerFor('hook-stray', [host]));
    await modeOf(host);
    await kv.setItem(tenantIdKey(stray), 'hook-stray:1|se');

    await webhook(stray);

    expect(await kv.hasItem(tenantIdKey(stray))).toBe(false);
    expect(await kv.hasItem(tenantIdKey(host))).toBe(true);
  });

  it('every name unknown: removes the config and every mapping', async () => {
    const hosts = ['hook-gone.example', 'hook-gone-alias.example'];
    serve(answerFor('hook-gone', hosts));
    const left = await builtFrom(hosts[0]!, 'hook-gone:1|se');
    replies.clear();

    await webhook(hosts[0]!);

    expect(await kv.getKeys('tenant')).toEqual([]);
    expect(await left()).toEqual(CLEARED);
    expect((await resolveTenantOutcome(hosts[1]!)).outcome).toBe(
      'unknown-tenant',
    );
  });

  it('an age refresh sent before the removal does not bring the store back', async () => {
    const host = 'hook-late.example';
    serve(answerFor('hook-late', [host]));
    await modeOf(host);
    pass(MAX_AGE);
    const release = hold();
    await modeOf(host);
    await settle();
    gate = undefined;
    replies.clear();

    await webhook(host);
    expect(asked).toHaveLength(3);
    release();
    await settle();

    expect(await kv.getKeys('tenant')).toEqual([]);
    expect(mockLogger.error).not.toHaveBeenCalled();
  });

  it('one name unanswered: keeps everything', async () => {
    const hosts = ['hook-half.example', 'hook-half-alias.example'];
    serve(answerFor('hook-half', hosts));
    await modeOf(hosts[0]!);
    replies.set(hosts[0]!, 404);
    replies.set(hosts[1]!, 'refused');

    await webhook(hosts[0]!);

    expect(await modeOf(hosts[0]!)).toBe('commerce');
    expect(await modeOf(hosts[1]!)).toBe('commerce');
  });

  it('a name that now belongs to another storefront leaves this one', async () => {
    const [host, moved] = ['hook-from.example', 'hook-moved.example'];
    serve(answerFor('hook-from', [host, moved]));
    await modeOf(host);
    serve(answerFor('hook-from', [host]));
    serve(answerFor('hook-to', [moved], 'catalog'));

    await webhook(moved);

    expect(asked).toEqual([host, moved, host]);
    expect(await kv.hasItem(tenantIdKey(moved))).toBe(false);
    expect(await stored('hook-to:1|se')).toBeNull();
    expect(await modeOf(host)).toBe('commerce');
    expect(await modeOf(moved)).toBe('catalog');
  });

  it('a stray name that belongs to another storefront loses its mapping here', async () => {
    const [host, stray] = ['hook-own.example', 'hook-theirs.example'];
    serve(answerFor('hook-own', [host]));
    serve(answerFor('hook-theirs', [stray]));
    await modeOf(host);
    await kv.setItem(tenantIdKey(stray), 'hook-own:1|se');

    await webhook(stray);

    expect(await kv.hasItem(tenantIdKey(stray))).toBe(false);
    expect(await modeOf(host)).toBe('commerce');
  });

  it('a name with no stored config: asks nothing, clears its note', async () => {
    const host = 'hook-new.example';
    expect((await resolveTenantOutcome(host)).outcome).toBe('unknown-tenant');
    serve(answerFor('hook-new', [host]));

    await webhook('Hook-New.example.');
    expect(asked).toHaveLength(1);

    expect(await modeOf(host)).toBe('commerce');
  });

  it('clears the note of an alias the webhook did not name', async () => {
    const [host, alias] = ['hook-note.example', 'hook-note-alias.example'];
    expect((await resolveTenantOutcome(alias)).outcome).toBe('unknown-tenant');
    serve(answerFor('hook-note', [host, alias]));
    await kv.setItem(tenantIdKey(host), 'hook-note:1|se');
    await kv.setItem(tenantConfigKey('hook-note:1|se'), {
      answer: answerFor('hook-note', [host]),
      fetchedAt: Date.now() - 1,
    });

    await webhook(host);

    expect(await modeOf(alias)).toBe('commerce');
  });

  it('clears the Nitro entry of the channel markets on the production cache mount', async () => {
    const host = 'beta.example';
    serve(answerFor('beta', [host]));
    await modeOf(host);
    // Where Nitro writes it: base `/cache`, group `nitro/functions`, the name,
    // and the hex of `beta:1|se`.
    const entry =
      '/cache:nitro/functions:channel-markets:626574613a317c7365.json';
    await root.setItem(entry, { value: ['m'] });
    await root.setItem('/cache:nuxt:icon:lucide_x_1_hash.json', { value: {} });

    await webhook(host);

    expect(await root.hasItem(entry)).toBe(false);
    expect(await root.getKeys('cache')).toHaveLength(1);
  });

  it('takes the host name in any case', async () => {
    const host = 'hook-case.example';
    serve(answerFor('hook-case', [host]));
    await modeOf(host);
    serve(answerFor('hook-case', [host], 'catalog'));

    await webhook('HOOK-Case.Example.');

    expect(await modeOf(host)).toBe('catalog');
  });
});

describe('the first fetch of a name', () => {
  it('through a new alias, with a changed answer, clears what was built', async () => {
    const [host, alias] = ['first.example', 'first-alias.example'];
    serve(answerFor('first', [host]));
    const left = await builtFrom(host, 'first:1|se');
    serve(answerFor('first', [host, alias], 'catalog'));
    pass(1000);

    expect(await modeOf(alias)).toBe('catalog');

    expect(await modeOf(host)).toBe('catalog');
    expect(await left()).toEqual(CLEARED);
  });

  it('with the stored answer, writes the missing mapping and keeps the rest', async () => {
    const [host, alias] = ['remap.example', 'remap-alias.example'];
    serve(answerFor('remap', [host, alias]));
    const left = await builtFrom(host, 'remap:1|se');
    await kv.removeItem(tenantIdKey(alias));

    await modeOf(alias);
    await modeOf(alias);

    expect(asked).toEqual([host, alias]);
    expect(await left()).toEqual(KEPT);
  });

  it('finds a name the merchant API writes in capitals on the second request', async () => {
    serve(answerFor('capital', ['capital.example', 'WWW.Capital.Example']), [
      'capital.example',
      'www.capital.example',
    ]);
    await modeOf('www.capital.example');
    await modeOf('www.capital.example');
    await modeOf('capital.example');

    expect(asked).toEqual(['www.capital.example']);
  });
});

describe('the instance copy', () => {
  it('is built once for every request and alias', async () => {
    const hosts = ['copy.example', 'copy-alias.example'];
    serve(answerFor('copy', hosts));
    const first = await configOf(hosts[0]!);

    expect(await configOf(hosts[0]!)).toBe(first);
    expect(await configOf(hosts[1]!)).toBe(first);
  });

  it('follows a newer answer another instance stored', async () => {
    const host = 'peer.example';
    serve(answerFor('peer', [host]));
    const left = await builtFrom(host, 'peer:1|se');
    await kv.setItem(tenantConfigKey('peer:1|se'), {
      answer: answerFor('peer', [host], 'catalog'),
      fetchedAt: Date.now() + 1,
    });

    expect(await modeOf(host)).toBe('catalog');
    expect(await left()).toEqual(CLEARED);
    expect(asked).toHaveLength(1);
  });

  it('keeps what was built when another instance only renewed the time', async () => {
    const host = 'peer-same.example';
    const answer = answerFor('peer-same', [host]);
    serve(answer);
    const left = await builtFrom(host, 'peer-same:1|se');
    const before = await configOf(host);
    pass(MAX_AGE);
    await kv.setItem(tenantConfigKey('peer-same:1|se'), {
      answer,
      fetchedAt: Date.now(),
    });

    expect(await configOf(host)).toBe(before);
    await settle();
    expect(asked).toHaveLength(1);
    expect(await left()).toEqual(KEPT);
  });

  it('wins over an older stored answer', async () => {
    const host = 'peer-old.example';
    serve(answerFor('peer-old', [host], 'catalog'));
    await modeOf(host);
    await kv.setItem(tenantConfigKey('peer-old:1|se'), {
      answer: answerFor('peer-old', [host]),
      fetchedAt: Date.now() - 1,
    });

    expect(await modeOf(host)).toBe('catalog');
  });

  it('a build with nothing to compare with clears the client and the markets', async () => {
    const host = 'cold.example';
    const key = 'cold:1|se';
    // A client built from an earlier config, with no copy of it left.
    const config = {
      accountName: 'cold',
      hostname: host,
      apiKey: 'k',
      channelSettings: { channelId: '1|se', locales: ['sv-SE'] },
    } as unknown as TenantConfig;
    const sdk = await sdkOf(host, config);
    await cache.setItem(marketsKey(key), { value: ['m'] });
    await kv.setItem(tenantIdKey(host), key);
    await kv.setItem(tenantConfigKey(key), {
      answer: answerFor('cold', [host]),
      fetchedAt: Date.now(),
    });

    const built = await configOf(host);

    expect(await configOf(host)).toBe(built);
    expect(asked).toHaveLength(0);
    expect(await cache.hasItem(marketsKey(key))).toBe(false);
    expect(await sdkOf(host, config)).not.toBe(sdk);
  });
});
