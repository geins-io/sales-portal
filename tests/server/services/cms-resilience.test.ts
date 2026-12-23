import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { H3Event } from 'h3';

// A menu or content area is part of every page: a read that fails, a timeout
// included, is not sent again and serves the last copy that answered.

const { mockLoggerWarn } = vi.hoisted(() => ({ mockLoggerWarn: vi.fn() }));
vi.mock('../../../server/utils/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: mockLoggerWarn,
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

const mockAreaGet = vi.fn();
const mockMenuGet = vi.fn();

// The signed-in caller's token hash, or the anonymous identity; an error is
// what a rep's customer session that cannot speak throws.
let identity: string | Error = 'anon';
vi.mock('../../../server/utils/request-identity', () => ({
  ANONYMOUS_IDENTITY: 'anon',
  getRequestIdentity: () => {
    if (identity instanceof Error) throw identity;
    return identity;
  },
}));

vi.mock('../../../server/services/_sdk', () => ({
  getTenantSDK: vi.fn().mockResolvedValue({
    cms: {
      area: { get: (...args: unknown[]) => mockAreaGet(...args) },
      page: { get: vi.fn() },
      menu: { get: (...args: unknown[]) => mockMenuGet(...args) },
    },
  }),
  getRequestChannelVariables: vi
    .fn()
    .mockReturnValue({ channelId: '1', languageId: 'sv-SE', marketId: 'se' }),
  buildRequestContext: vi.fn().mockReturnValue(undefined),
}));

// The preview is decided on the preview token cookie, read through getCookie.
const previewToken = vi.fn<() => string | undefined>(() => undefined);
vi.stubGlobal('getCookie', (_event: unknown, name: string) =>
  name === 'cms_preview_token' ? previewToken() : undefined,
);
vi.stubGlobal('wrapServiceCall', async (fn: () => Promise<unknown>) => fn());
const requestLocale = vi.fn<() => string | undefined>();
const requestMarket = vi.fn<() => string | undefined>();
vi.stubGlobal('getRequestLocale', requestLocale);
vi.stubGlobal('getRequestMarket', requestMarket);
vi.stubGlobal('getRequestHeader', vi.fn().mockReturnValue(undefined));

const { getContentArea, getMenu } =
  await import('../../../server/services/cms');

const event = {} as H3Event;

/** What the SDK throws for a read its timeout link cut off. */
function timedOut(): Error {
  return Object.assign(new Error('Request r-1 timed out after 20000ms'), {
    name: 'ApolloError',
    networkError: Object.assign(new Error('timed out'), {
      name: 'TimeoutError',
      code: 'REQUEST_TIMEOUT',
    }),
  });
}

const MENU = { id: 1, title: 'Main', menuItems: [{ id: 10, label: 'Hem' }] };
const AREA = { containers: [{ id: 'c1', content: [{ id: 'w1' }] }] };

/**
 * Moves every lru-cache clock past the 60 s TTL, and the wall clock a copy's
 * age is read from with it.
 */
let clock: { mockRestore: () => void } | undefined;
let wallClock: { mockRestore: () => void } | undefined;

async function pastTheTtl() {
  const now = performance.now();
  const wall = Date.now();
  clock?.mockRestore();
  wallClock?.mockRestore();
  clock = vi.spyOn(performance, 'now').mockReturnValue(now + 61_000);
  wallClock = vi.spyOn(Date, 'now').mockReturnValue(wall + 61_000);
  // lru-cache reads the clock at most once per millisecond.
  await new Promise((resolve) => setTimeout(resolve, 5));
}

describe('CMS reads on every page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMenuGet.mockReset();
    mockAreaGet.mockReset();
    previewToken.mockReturnValue(undefined);
    requestLocale.mockReturnValue(undefined);
    requestMarket.mockReturnValue(undefined);
    identity = 'anon';
  });

  afterEach(() => {
    clock?.mockRestore();
    clock = undefined;
    wallClock?.mockRestore();
    wallClock = undefined;
  });

  describe('the menu', () => {
    it('does not send a timed-out read again: a second wait would double it', async () => {
      const timeout = timedOut();
      mockMenuGet.mockRejectedValueOnce(timeout).mockResolvedValueOnce(MENU);

      await expect(getMenu({ menuLocationId: 'retry' }, event)).rejects.toBe(
        timeout,
      );
      expect(mockMenuGet).toHaveBeenCalledTimes(1);
    });

    it('does not send a read again for any other failure', async () => {
      const refused = new Error('GraphQL errors');
      mockMenuGet.mockRejectedValueOnce(refused);

      await expect(getMenu({ menuLocationId: 'no-retry' }, event)).rejects.toBe(
        refused,
      );
      expect(mockMenuGet).toHaveBeenCalledTimes(1);
    });

    it('serves the last copy that answered when a read fails after the cache expired', async () => {
      mockMenuGet.mockResolvedValueOnce(MENU);
      await getMenu({ menuLocationId: 'last-good' }, event);
      await pastTheTtl();
      mockMenuGet.mockRejectedValue(timedOut());

      await expect(
        getMenu({ menuLocationId: 'last-good' }, event),
      ).resolves.toEqual(MENU);
      // Geins was asked again (the cache had expired) and timed out once.
      expect(mockMenuGet).toHaveBeenCalledTimes(2);
      expect(mockLoggerWarn).toHaveBeenCalledWith(
        expect.stringContaining('last good'),
        { menuLocationId: 'last-good', copy: 'own', ageSeconds: 61 },
      );
    });

    it('keeps the copy it served for the cache time, so a down Geins is asked once a minute', async () => {
      mockMenuGet.mockResolvedValueOnce(MENU);
      await getMenu({ menuLocationId: 'served-once' }, event);
      await pastTheTtl();
      mockMenuGet.mockRejectedValue(timedOut());
      await getMenu({ menuLocationId: 'served-once' }, event);
      const asked = mockMenuGet.mock.calls.length;

      await expect(
        getMenu({ menuLocationId: 'served-once' }, event),
      ).resolves.toEqual(MENU);
      expect(mockMenuGet).toHaveBeenCalledTimes(asked);
    });

    it('fails when it has never answered', async () => {
      mockMenuGet.mockRejectedValue(timedOut());

      await expect(
        getMenu({ menuLocationId: 'never-answered' }, event),
      ).rejects.toThrow();
    });

    it('neither serves nor keeps a copy for preview', async () => {
      previewToken.mockReturnValue('preview-jwt');
      mockMenuGet.mockResolvedValue(MENU);
      await getMenu({ menuLocationId: 'preview-only' }, event);

      previewToken.mockReturnValue(undefined);
      mockMenuGet.mockReset();
      mockMenuGet.mockRejectedValue(timedOut());
      await expect(
        getMenu({ menuLocationId: 'preview-only' }, event),
      ).rejects.toThrow();

      mockMenuGet.mockResolvedValueOnce(MENU);
      await getMenu({ menuLocationId: 'preview-served' }, event);
      await pastTheTtl();
      previewToken.mockReturnValue('preview-jwt');
      mockMenuGet.mockReset();
      mockMenuGet.mockRejectedValue(timedOut());
      await expect(
        getMenu({ menuLocationId: 'preview-served' }, event),
      ).rejects.toThrow();
    });
  });

  describe('a signed-in buyer whose menu read fails', () => {
    const PUBLIC = { ...MENU, title: 'Public' };
    const OWN = { ...MENU, title: 'Own' };

    /** An anonymous render, then the buyer's, while Geins answers. */
    async function rendered(menuLocationId: string, buyers: string[]) {
      identity = 'anon';
      mockMenuGet.mockResolvedValueOnce(PUBLIC);
      await getMenu({ menuLocationId }, event);
      for (const buyer of buyers) {
        identity = buyer;
        mockMenuGet.mockResolvedValueOnce(OWN);
        await getMenu({ menuLocationId }, event);
      }
      await pastTheTtl();
      mockMenuGet.mockReset();
      mockMenuGet.mockRejectedValue(timedOut());
    }

    it('gets their own copy, else the store public copy, else the error', async () => {
      await rendered('order', ['buyer-a']);

      identity = 'buyer-a';
      await expect(
        getMenu({ menuLocationId: 'order' }, event),
      ).resolves.toEqual(OWN);
      // A renewed sign-in is a new identity with no copy of its own.
      identity = 'buyer-a-renewed';
      await expect(
        getMenu({ menuLocationId: 'order' }, event),
      ).resolves.toEqual(PUBLIC);
      await expect(
        getMenu({ menuLocationId: 'never-public' }, event),
      ).rejects.toThrow('timed out');

      expect(mockLoggerWarn).toHaveBeenCalledWith(
        expect.stringContaining('last good'),
        expect.objectContaining({ menuLocationId: 'order', copy: 'own' }),
      );
      expect(mockLoggerWarn).toHaveBeenCalledWith(
        expect.stringContaining('last good'),
        expect.objectContaining({ menuLocationId: 'order', copy: 'anonymous' }),
      );
    });

    it('never keeps the public copy as their own, so a recovered Geins gives their own menu', async () => {
      await rendered('recovers', []);
      identity = 'buyer-b';
      await getMenu({ menuLocationId: 'recovers' }, event);

      // Still down a minute later: still the public copy, not one of their own.
      await pastTheTtl();
      mockLoggerWarn.mockClear();
      await expect(
        getMenu({ menuLocationId: 'recovers' }, event),
      ).resolves.toEqual(PUBLIC);
      expect(mockLoggerWarn).toHaveBeenCalledWith(
        expect.stringContaining('last good'),
        expect.objectContaining({ copy: 'anonymous' }),
      );

      await pastTheTtl();
      mockMenuGet.mockReset();
      mockMenuGet.mockResolvedValue(OWN);
      await expect(
        getMenu({ menuLocationId: 'recovers' }, event),
      ).resolves.toEqual(OWN);
    });

    // Only the host name is read from a test event; the rest of a tenant is not.
    const otherStore = {
      context: { tenant: { hostname: 'other.test' } },
    } as unknown as H3Event;

    it('falls back only to the public copy of the same menu, store, language and market', async () => {
      await rendered('same', []);
      identity = 'buyer-c';

      await expect(
        getMenu({ menuLocationId: 'same', depth: 4 }, event),
      ).rejects.toThrow('timed out');
      await expect(getMenu({ menuLocationId: 'other' }, event)).rejects.toThrow(
        'timed out',
      );
      await expect(
        getMenu({ menuLocationId: 'same' }, otherStore),
      ).rejects.toThrow('timed out');
      requestLocale.mockReturnValue('en-US');
      await expect(getMenu({ menuLocationId: 'same' }, event)).rejects.toThrow(
        'timed out',
      );
      requestLocale.mockReturnValue(undefined);
      requestMarket.mockReturnValue('no');
      await expect(getMenu({ menuLocationId: 'same' }, event)).rejects.toThrow(
        'timed out',
      );
      requestMarket.mockReturnValue(undefined);

      await expect(getMenu({ menuLocationId: 'same' }, event)).resolves.toEqual(
        PUBLIC,
      );
    });

    it('a rep customer session that cannot speak is refused, never served the public copy', async () => {
      await rendered('refused', []);
      const refusal = new Error('SALES_REP_SESSION_UNAVAILABLE');
      identity = refusal;

      await expect(getMenu({ menuLocationId: 'refused' }, event)).rejects.toBe(
        refusal,
      );
      expect(mockMenuGet).not.toHaveBeenCalled();
    });
  });

  describe('the age of a copy served', () => {
    it('is in the menu log line', async () => {
      wallClock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
      mockMenuGet.mockResolvedValueOnce(MENU);
      await getMenu({ menuLocationId: 'aged' }, event);
      await pastTheTtl();
      vi.spyOn(Date, 'now').mockReturnValue(1_000_000 + 7_200_400);
      mockMenuGet.mockRejectedValue(timedOut());

      await getMenu({ menuLocationId: 'aged' }, event);

      expect(mockLoggerWarn).toHaveBeenCalledWith(
        expect.stringContaining('last good'),
        { menuLocationId: 'aged', copy: 'own', ageSeconds: 7_200 },
      );
    });

    it('is in the area log line', async () => {
      wallClock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
      mockAreaGet.mockResolvedValue(AREA);
      await getContentArea({ family: 'Aged', areaName: 'Top' }, event);
      await pastTheTtl();
      vi.spyOn(Date, 'now').mockReturnValue(1_000_000 + 90_600);
      mockAreaGet.mockReset();
      mockAreaGet.mockRejectedValue(timedOut());

      await getContentArea({ family: 'Aged', areaName: 'Top' }, event);

      expect(mockLoggerWarn).toHaveBeenCalledWith(
        expect.stringContaining('last good'),
        { family: 'Aged', areaName: 'Top', ageSeconds: 91 },
      );
    });
  });

  describe('the copies kept', () => {
    /** A menu of about 20 kB, as a large customer menu could be. */
    const LARGE = {
      ...MENU,
      menuItems: Array.from({ length: 200 }, (_, id) => ({
        id,
        label: `Kategori ${id} `.repeat(8),
      })),
    };

    it('keep an anonymous copy however many signed-in sessions read, and stay bounded', async () => {
      mockMenuGet.mockResolvedValue(MENU);
      await getMenu({ menuLocationId: 'flooded' }, event);

      // Every session, and every renewal of one, is a new identity.
      mockMenuGet.mockResolvedValue(LARGE);
      for (let session = 0; session < 1_500; session++) {
        identity = `session-${session}`;
        await getMenu({ menuLocationId: 'flooded' }, event);
      }

      await pastTheTtl();
      mockMenuGet.mockReset();
      mockMenuGet.mockRejectedValue(timedOut());

      identity = 'anon';
      await expect(
        getMenu({ menuLocationId: 'flooded' }, event),
      ).resolves.toEqual(MENU);

      // The oldest session's own copy is gone: it gets the store's public one.
      identity = 'session-0';
      await expect(
        getMenu({ menuLocationId: 'flooded' }, event),
      ).resolves.toEqual(MENU);
      identity = 'session-1499';
      await expect(
        getMenu({ menuLocationId: 'flooded' }, event),
      ).resolves.toEqual(LARGE);
    });

    it('hold the anonymous menus of a large storefront, past what a signed-in session keeps', async () => {
      // About 2 MB of anonymous copies: more than the signed-in map's bound.
      const locations = Array.from({ length: 80 }, (_, i) => `large-${i}`);
      mockMenuGet.mockResolvedValue(LARGE);
      for (const menuLocationId of locations) {
        await getMenu({ menuLocationId }, event);
      }

      await pastTheTtl();
      mockMenuGet.mockReset();
      mockMenuGet.mockRejectedValue(timedOut());

      await expect(
        getMenu({ menuLocationId: locations[0]! }, event),
      ).resolves.toEqual(LARGE);
    });
  });

  describe('a content area', () => {
    it('does not send a timed-out read again', async () => {
      mockAreaGet.mockImplementation(
        async (vars: { displaySetting: string }) => {
          if (
            vars.displaySetting === 'desktop' &&
            mockAreaGet.mock.calls.length === 1
          ) {
            throw timedOut();
          }
          return AREA;
        },
      );

      await expect(
        getContentArea({ family: 'Retry', areaName: 'Top' }, event),
      ).rejects.toThrow('timed out');
      expect(
        mockAreaGet.mock.calls.filter(
          ([vars]) =>
            (vars as { displaySetting: string }).displaySetting === 'desktop',
        ),
      ).toHaveLength(1);
    });

    it('serves the last copy that answered when a read fails after the cache expired', async () => {
      mockAreaGet.mockResolvedValue(AREA);
      const first = await getContentArea(
        { family: 'LastGood', areaName: 'Top' },
        event,
      );
      await pastTheTtl();
      mockAreaGet.mockReset();
      mockAreaGet.mockRejectedValue(timedOut());

      await expect(
        getContentArea({ family: 'LastGood', areaName: 'Top' }, event),
      ).resolves.toEqual(first);
      // Once per display leg, neither sent again.
      expect(mockAreaGet).toHaveBeenCalledTimes(2);
      expect(mockLoggerWarn).toHaveBeenCalledWith(
        expect.stringContaining('last good'),
        { family: 'LastGood', areaName: 'Top', ageSeconds: 61 },
      );
    });

    it('fails when it has never answered', async () => {
      mockAreaGet.mockRejectedValue(timedOut());

      await expect(
        getContentArea({ family: 'NeverAnswered', areaName: 'Top' }, event),
      ).rejects.toThrow();
    });

    it('keeps no copy that lost its mobile leg', async () => {
      mockAreaGet.mockResolvedValue(AREA);
      await getContentArea({ family: 'Partial', areaName: 'Top' }, event);
      await pastTheTtl();
      mockAreaGet.mockReset();
      mockAreaGet.mockImplementation(
        async (vars: { displaySetting: string }) => {
          if (vars.displaySetting === 'mobile') throw new Error('mobile down');
          return { containers: [] };
        },
      );
      await getContentArea({ family: 'Partial', areaName: 'Top' }, event);
      await pastTheTtl();
      mockAreaGet.mockReset();
      mockAreaGet.mockRejectedValue(timedOut());

      const served = await getContentArea(
        { family: 'Partial', areaName: 'Top' },
        event,
      );

      expect(mockAreaGet).toHaveBeenCalled();
      expect(served.containers).toHaveLength(1);
    });
  });
});
