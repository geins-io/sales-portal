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
