import { describe, it, expect, vi, beforeEach } from 'vitest';

import { resolveBuyerMarket } from '../../../server/utils/buyer-market-resolver';

const mockLoadUser = vi.fn();
vi.mock('../../../server/services/user', () => ({
  getUser: (...args: unknown[]) => mockLoadUser(...args),
}));

const { mockLoggerWarn } = vi.hoisted(() => ({ mockLoggerWarn: vi.fn() }));
vi.mock('../../../server/utils/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: mockLoggerWarn,
    error: vi.fn(),
  },
}));

const mockSetMarketCookie = vi.fn();
const mockGetMarketCookie = vi.fn();
const mockSetMarketIdCookie = vi.fn();
const mockGetMarketIdCookie = vi.fn();
vi.mock('../../../server/utils/cookies', () => ({
  setMarketCookie: (...args: unknown[]) => mockSetMarketCookie(...args),
  getMarketCookie: (...args: unknown[]) => mockGetMarketCookie(...args),
  setMarketIdCookie: (...args: unknown[]) => mockSetMarketIdCookie(...args),
  getMarketIdCookie: (...args: unknown[]) => mockGetMarketIdCookie(...args),
}));

function makeEvent() {
  return {
    context: {
      tenant: {
        hostname: 'acme.example.test',
        config: {
          channelSettings: { channelId: '1|se', defaultMarket: 'se' },
        },
      },
    },
  } as never;
}

/** A buyer whose `availableChannels` lists these market ids on channel 1|se. */
function buyer(ids: string[]) {
  return {
    availableChannels: [
      {
        channelId: '1|se',
        availableMarkets: ids.map((id) => ({
          id,
          alias: id.split('|')[0]!.toLowerCase(),
        })),
      },
    ],
  };
}

const NO_SWITCH = { market: null, marketId: null };

describe('resolveBuyerMarket', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMarketCookie.mockReturnValue('se');
    mockGetMarketIdCookie.mockReturnValue('SE|SEK');
  });

  it("reads the buyer's markets with the token it is given", async () => {
    mockLoadUser.mockResolvedValue(buyer(['SE|SEK']));

    await resolveBuyerMarket(makeEvent(), 'token');

    expect(mockLoadUser).toHaveBeenCalledWith('token', expect.anything());
  });

  it('stays put when the current market id is one of the buyer markets', async () => {
    mockLoadUser.mockResolvedValue(buyer(['SE|SEK', 'DE|EUR']));

    const result = await resolveBuyerMarket(makeEvent(), 'token');

    expect(result).toEqual({ ...NO_SWITCH, markets: ['SE|SEK', 'DE|EUR'] });
    expect(mockSetMarketCookie).not.toHaveBeenCalled();
    expect(mockSetMarketIdCookie).not.toHaveBeenCalled();
  });

  // Measured step 1: a company delivering to DE gets [DE|EUR].
  it('moves the buyer to their first market when the alias is not theirs', async () => {
    mockLoadUser.mockResolvedValue(buyer(['DE|EUR']));

    const result = await resolveBuyerMarket(makeEvent(), 'token');

    expect(result).toEqual({
      market: 'de',
      marketId: 'DE|EUR',
      markets: ['DE|EUR'],
    });
    expect(mockSetMarketCookie).toHaveBeenCalledWith(expect.anything(), 'de');
    expect(mockSetMarketIdCookie).toHaveBeenCalledWith(
      expect.anything(),
      'DE|EUR',
    );
  });

  // A buyer allowed on SE|SEK, signing in from SE|EUR.
  it('switches within the alias without touching the market cookie', async () => {
    mockGetMarketIdCookie.mockReturnValue('SE|EUR');
    mockLoadUser.mockResolvedValue(buyer(['SE|SEK']));

    const result = await resolveBuyerMarket(makeEvent(), 'token');

    expect(result).toEqual({
      market: 'se',
      marketId: 'SE|SEK',
      markets: ['SE|SEK'],
    });
    expect(mockSetMarketCookie).not.toHaveBeenCalled();
    expect(mockSetMarketIdCookie).toHaveBeenCalledWith(
      expect.anything(),
      'SE|SEK',
    );
  });

  it("prefers the buyer's markets of the current alias", async () => {
    mockGetMarketCookie.mockReturnValue('dk');
    mockGetMarketIdCookie.mockReturnValue('DK|SEK');
    mockLoadUser.mockResolvedValue(buyer(['SE|SEK', 'DK|DKK']));

    const result = await resolveBuyerMarket(makeEvent(), 'token');

    expect(result.marketId).toBe('DK|DKK');
    expect(mockSetMarketCookie).not.toHaveBeenCalled();
  });

  it('resolves the tenant default market without cookies', async () => {
    mockGetMarketCookie.mockReturnValue(undefined);
    mockGetMarketIdCookie.mockReturnValue(undefined);
    mockLoadUser.mockResolvedValue(buyer(['SE|SEK']));

    const result = await resolveBuyerMarket(makeEvent(), 'token');

    expect(result).toEqual({
      market: 'se',
      marketId: 'SE|SEK',
      markets: ['SE|SEK'],
    });
  });

  // Measured step 2b: a restricted company with no market in its currency.
  it('switches nothing when Geins lists no markets', async () => {
    mockLoadUser.mockResolvedValue({ availableChannels: [] });

    const result = await resolveBuyerMarket(makeEvent(), 'token');

    expect(result).toEqual({ ...NO_SWITCH, markets: null });
    expect(mockSetMarketCookie).not.toHaveBeenCalled();
    expect(mockSetMarketIdCookie).not.toHaveBeenCalled();
  });

  it.each([
    ['a tenant config', {}],
    ['channel settings', { config: {} }],
  ])('switches nothing without %s', async (_case, tenant) => {
    mockGetMarketCookie.mockReturnValue(undefined);
    mockLoadUser.mockResolvedValue(buyer(['SE|SEK']));

    const result = await resolveBuyerMarket(
      { context: { tenant } } as never,
      'token',
    );

    expect(result).toEqual({ ...NO_SWITCH, markets: null });
  });

  it('switches nothing and warns once when the user read fails', async () => {
    mockLoadUser.mockRejectedValue(new Error('Geins down'));

    const result = await resolveBuyerMarket(makeEvent(), 'token');

    expect(result).toEqual({ ...NO_SWITCH, markets: null });
    expect(mockLoggerWarn).toHaveBeenCalledTimes(1);
    expect(mockSetMarketIdCookie).not.toHaveBeenCalled();
  });

  it('switches nothing, quietly, when Geins answers no user', async () => {
    mockLoadUser.mockResolvedValue(undefined);

    const result = await resolveBuyerMarket(makeEvent(), 'token');

    expect(result).toEqual({ ...NO_SWITCH, markets: null });
    expect(mockLoggerWarn).not.toHaveBeenCalled();
  });
});

// The Merchant API is giving each market of a country its own alias (`dk`,
// `dk-eur`). The buyer's list, the channel markets and the tenant config are
// cached apart, so for a while they can disagree on a market's alias. A move
// to an alias the locale-market middleware rejects reloads the page in a
// circle (`/api/auth/me` answers a move on every load).
describe('resolveBuyerMarket while aliases change', () => {
  const DKK = {
    id: 'DK|DKK',
    countryCode: 'DK',
    countryName: null,
    currencyCode: 'DKK',
  };
  const EUR = {
    id: 'DK|EUR',
    countryCode: 'DK',
    countryName: null,
    currencyCode: 'EUR',
  };

  function eventWith(opts: {
    markets: string[];
    channelMarkets?: Array<typeof DKK & { alias: string }>;
  }) {
    return {
      context: {
        tenant: {
          hostname: 'acme.example.test',
          config: {
            channelSettings: {
              channelId: '1|se',
              defaultMarket: 'dk',
              markets: opts.markets,
            },
          },
        },
        channelMarkets: opts.channelMarkets,
      },
    } as never;
  }

  function buyerWith(markets: Array<{ id: string; alias: string }>) {
    return {
      availableChannels: [{ channelId: '1|se', availableMarkets: markets }],
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMarketCookie.mockReturnValue('dk');
  });

  it('keeps a buyer on their market id when only their own list has the new alias', async () => {
    mockGetMarketIdCookie.mockReturnValue('DK|EUR');
    mockLoadUser.mockResolvedValue(
      buyerWith([{ id: 'DK|EUR', alias: 'dk-eur' }]),
    );

    const result = await resolveBuyerMarket(
      eventWith({
        markets: ['dk'],
        channelMarkets: [
          { ...DKK, alias: 'dk' },
          { ...EUR, alias: 'dk' },
        ],
      }),
      'token',
    );

    expect(result).toEqual({ ...NO_SWITCH, markets: ['DK|EUR'] });
    expect(mockSetMarketCookie).not.toHaveBeenCalled();
    expect(mockSetMarketIdCookie).not.toHaveBeenCalled();
  });

  it('moves a buyer to their market under the alias the tenant still lists', async () => {
    mockGetMarketIdCookie.mockReturnValue('DK|DKK');
    mockLoadUser.mockResolvedValue(
      buyerWith([{ id: 'DK|EUR', alias: 'dk-eur' }]),
    );

    const result = await resolveBuyerMarket(
      eventWith({
        markets: ['dk'],
        channelMarkets: [
          { ...DKK, alias: 'dk' },
          { ...EUR, alias: 'dk' },
        ],
      }),
      'token',
    );

    expect(result).toEqual({
      market: 'dk',
      marketId: 'DK|EUR',
      markets: ['DK|EUR'],
    });
    expect(mockSetMarketCookie).not.toHaveBeenCalled();
  });

  it('moves nobody to an alias the tenant does not list', async () => {
    mockGetMarketIdCookie.mockReturnValue('DK|DKK');
    mockLoadUser.mockResolvedValue(
      buyerWith([{ id: 'DK|EUR', alias: 'dk-eur' }]),
    );

    const result = await resolveBuyerMarket(
      eventWith({ markets: ['dk'] }),
      'token',
    );

    expect(result).toEqual({ ...NO_SWITCH, markets: ['DK|EUR'] });
    expect(mockSetMarketCookie).not.toHaveBeenCalled();
    expect(mockSetMarketIdCookie).not.toHaveBeenCalled();
  });

  it('keeps a buyer whose own list still has the old alias', async () => {
    mockGetMarketCookie.mockReturnValue('dk-eur');
    mockGetMarketIdCookie.mockReturnValue('DK|EUR');
    mockLoadUser.mockResolvedValue(buyerWith([{ id: 'DK|EUR', alias: 'dk' }]));

    const result = await resolveBuyerMarket(
      eventWith({
        markets: ['dk', 'dk-eur'],
        channelMarkets: [
          { ...DKK, alias: 'dk' },
          { ...EUR, alias: 'dk-eur' },
        ],
      }),
      'token',
    );

    expect(result).toEqual({ ...NO_SWITCH, markets: ['DK|EUR'] });
  });

  it('moves a buyer onto dk-eur once every list has it', async () => {
    mockGetMarketIdCookie.mockReturnValue('DK|DKK');
    mockLoadUser.mockResolvedValue(
      buyerWith([{ id: 'DK|EUR', alias: 'dk-eur' }]),
    );

    const result = await resolveBuyerMarket(
      eventWith({
        markets: ['dk', 'dk-eur'],
        channelMarkets: [
          { ...DKK, alias: 'dk' },
          { ...EUR, alias: 'dk-eur' },
        ],
      }),
      'token',
    );

    expect(result).toEqual({
      market: 'dk-eur',
      marketId: 'DK|EUR',
      markets: ['DK|EUR'],
    });
    expect(mockSetMarketCookie).toHaveBeenCalledWith(
      expect.anything(),
      'dk-eur',
    );
  });
});
