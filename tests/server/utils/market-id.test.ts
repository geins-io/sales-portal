import { describe, it, expect } from 'vitest';
import {
  aliasOfMarket,
  isChannelMarketId,
  otherQuotationMarket,
  quotationMarketId,
  resolveMarketId,
  toChannelMarkets,
  type ChannelMarket,
} from '../../../server/utils/market-id';

function market(id: string, name = ''): ChannelMarket {
  const [country = '', currency = ''] = id.split('|');
  return {
    id,
    alias: country.toLowerCase(),
    countryCode: country,
    countryName: name || null,
    currencyCode: currency,
  };
}

// A channel in channel order: three Danish markets share `dk`.
const sharedAlias: ChannelMarket[] = [
  'SE|SEK',
  'DK|SEK',
  'NO|SEK',
  'FI|SEK',
  'FI|EUR',
  'DE|EUR',
  'NO|EUR',
  'DK|EUR',
  'AU|EUR',
  'DK|DKK',
  'NO|NOK',
].map((id) => market(id));

describe('toChannelMarkets', () => {
  it('keeps id, alias, country and currency in channel order', () => {
    expect(
      toChannelMarkets({
        markets: [
          {
            id: 'DK|DKK',
            alias: 'dk',
            country: { code: 'DK', name: 'Denmark' },
            currency: { code: 'DKK' },
          },
          { id: 'SE|SEK', alias: 'se', currency: { code: 'SEK' } },
        ],
      }),
    ).toEqual([
      {
        id: 'DK|DKK',
        alias: 'dk',
        countryCode: 'DK',
        countryName: 'Denmark',
        currencyCode: 'DKK',
      },
      {
        id: 'SE|SEK',
        alias: 'se',
        countryCode: null,
        countryName: null,
        currencyCode: 'SEK',
      },
    ]);
  });

  it('lowercases the alias, as the URL carries it', () => {
    expect(
      toChannelMarkets({ markets: [{ id: 'SE|SEK', alias: 'SE' }] })?.[0]
        ?.alias,
    ).toBe('se');
  });

  it('drops a market without an id or an alias', () => {
    expect(
      toChannelMarkets({
        markets: [{ alias: 'se' }, { id: 'DE|EUR' }, null],
      }),
    ).toBeNull();
  });

  it.each([null, undefined, {}, { markets: null }, { markets: [] }])(
    'answers null for %j',
    (channel) => {
      expect(toChannelMarkets(channel)).toBeNull();
    },
  );
});

describe('resolveMarketId', () => {
  it('takes the market-id cookie when it is one of the alias markets', () => {
    expect(
      resolveMarketId({
        alias: 'dk',
        marketIdCookie: 'DK|DKK',
        markets: sharedAlias,
        buyerMarketIds: null,
      }),
    ).toBe('DK|DKK');
  });

  it('takes the first market of the alias, in channel order, without a cookie', () => {
    expect(
      resolveMarketId({
        alias: 'dk',
        marketIdCookie: undefined,
        markets: sharedAlias,
        buyerMarketIds: null,
      }),
    ).toBe('DK|SEK');
  });

  it("ignores a cookie of another alias: the URL's alias wins", () => {
    expect(
      resolveMarketId({
        alias: 'dk',
        marketIdCookie: 'SE|SEK',
        markets: sharedAlias,
        buyerMarketIds: null,
      }),
    ).toBe('DK|SEK');
  });

  it('ignores a cookie that names no channel market', () => {
    expect(
      resolveMarketId({
        alias: 'no',
        marketIdCookie: 'NO|USD',
        markets: sharedAlias,
        buyerMarketIds: null,
      }),
    ).toBe('NO|SEK');
  });

  it('matches the alias without regard to case', () => {
    expect(
      resolveMarketId({
        alias: 'DK',
        marketIdCookie: undefined,
        markets: sharedAlias,
        buyerMarketIds: null,
      }),
    ).toBe('DK|SEK');
  });

  it('answers null for an alias the channel does not have', () => {
    expect(
      resolveMarketId({
        alias: 'us',
        marketIdCookie: undefined,
        markets: sharedAlias,
        buyerMarketIds: null,
      }),
    ).toBeNull();
  });

  describe('with the buyer markets', () => {
    it("narrows to the buyer's markets of the alias", () => {
      expect(
        resolveMarketId({
          alias: 'dk',
          marketIdCookie: undefined,
          markets: sharedAlias,
          buyerMarketIds: ['DK|DKK'],
        }),
      ).toBe('DK|DKK');
    });

    it("replaces a cookie that is not the buyer's", () => {
      // A buyer allowed on SE|SEK only, arriving with SE|EUR.
      const twoSe = ['SE|SEK', 'FI|EUR', 'SE|EUR'].map((id) => market(id));
      expect(
        resolveMarketId({
          alias: 'se',
          marketIdCookie: 'SE|EUR',
          markets: twoSe,
          buyerMarketIds: ['SE|SEK'],
        }),
      ).toBe('SE|SEK');
    });

    it("follows the buyer's list order, not the channel's", () => {
      expect(
        resolveMarketId({
          alias: 'dk',
          marketIdCookie: undefined,
          markets: sharedAlias,
          buyerMarketIds: ['DK|DKK', 'DK|EUR'],
        }),
      ).toBe('DK|DKK');
    });

    it("keeps a cookie that is one of the buyer's markets of the alias", () => {
      expect(
        resolveMarketId({
          alias: 'dk',
          marketIdCookie: 'DK|EUR',
          markets: sharedAlias,
          buyerMarketIds: ['DK|DKK', 'DK|EUR'],
        }),
      ).toBe('DK|EUR');
    });

    it('answers null when the buyer has no market with the alias', () => {
      expect(
        resolveMarketId({
          alias: 'se',
          marketIdCookie: undefined,
          markets: sharedAlias,
          buyerMarketIds: ['DK|DKK'],
        }),
      ).toBeNull();
    });

    it('ignores a buyer id the channel does not have', () => {
      expect(
        resolveMarketId({
          alias: 'dk',
          marketIdCookie: undefined,
          markets: sharedAlias,
          buyerMarketIds: ['DK|USD', 'DK|EUR'],
        }),
      ).toBe('DK|EUR');
    });

    it('treats an empty buyer list as no list (decision 3: fail open)', () => {
      expect(
        resolveMarketId({
          alias: 'dk',
          marketIdCookie: 'DK|EUR',
          markets: sharedAlias,
          buyerMarketIds: [],
        }),
      ).toBe('DK|EUR');
    });
  });
});

describe('isChannelMarketId', () => {
  it.each([
    ['DK|DKK', true],
    ['dk', false],
    ['DK|USD', false],
    ['', false],
    [undefined, false],
  ])('%j → %s', (value, expected) => {
    expect(isChannelMarketId(sharedAlias, value)).toBe(expected);
  });
});

describe('aliasOfMarket', () => {
  it('answers the alias of a market id', () => {
    expect(aliasOfMarket(sharedAlias, 'DK|DKK')).toBe('dk');
  });

  it('answers null for an id the channel does not have', () => {
    expect(aliasOfMarket(sharedAlias, 'DK|USD')).toBeNull();
  });
});

describe('quotationMarketId', () => {
  // Geins stores a quotation's market as `SE-SEK` on channel `1`; a request
  // names the same market `SE|SEK` on channel `1|se`.
  const markets = ['SE|SEK', 'SE|USD', 'DK|DKK'].map((id) => market(id));

  it.each([
    ['SE-SEK', 'SE|SEK'],
    ['SE-USD', 'SE|USD'],
    ['DK-DKK', 'DK|DKK'],
  ])('answers %s on channel 1 as the storefront market %s', (stored, id) => {
    expect(
      quotationMarketId(markets, '1|se', { channelId: '1', marketId: stored }),
    ).toBe(id);
  });

  it('matches a quotation channel written the way the storefront writes it', () => {
    expect(
      quotationMarketId(markets, '1|se', {
        channelId: '1|se',
        marketId: 'SE-SEK',
      }),
    ).toBe('SE|SEK');
  });

  it.each([
    ['another channel', { channelId: '2', marketId: 'SE-SEK' }],
    ['no channel', { channelId: null, marketId: 'SE-SEK' }],
    [
      'a market the channel does not hold',
      { channelId: '1', marketId: 'NO-NOK' },
    ],
    [
      'the market id in the request form',
      { channelId: '1', marketId: 'SE|SEK' },
    ],
    ['no market', { channelId: '1', marketId: null }],
    ['an empty market', { channelId: '1', marketId: '' }],
  ])('answers null for %s', (_case, quotation) => {
    expect(quotationMarketId(markets, '1|se', quotation)).toBeNull();
  });

  it('compares the whole channel id, not its first digit', () => {
    expect(
      quotationMarketId(markets, '12|se', {
        channelId: '1',
        marketId: 'SE-SEK',
      }),
    ).toBeNull();
    expect(
      quotationMarketId(markets, '12|se', {
        channelId: '12',
        marketId: 'SE-SEK',
      }),
    ).toBe('SE|SEK');
  });

  it('answers null for a storefront without a channel', () => {
    expect(
      quotationMarketId(markets, undefined, {
        channelId: '1',
        marketId: 'SE-SEK',
      }),
    ).toBeNull();
  });
});

describe('otherQuotationMarket', () => {
  // `dk` is shared: Geins takes the alias as its first market, DK|SEK.
  const markets = ['SE|SEK', 'DE|EUR', 'DK|SEK', 'DK|DKK'].map((id) =>
    market(id),
  );
  const draft = (marketId: string) => ({ channelId: '1', marketId });

  it.each([
    ['its id', 'SE|SEK', 'SE-SEK'],
    ['its alias', 'se', 'SE-SEK'],
    ['a shared alias, whose first market it is', 'dk', 'DK-SEK'],
  ])(
    'answers null for a request naming the quotation market by %s',
    (_case, requested, stored) => {
      expect(
        otherQuotationMarket(
          markets,
          { channelId: '1|se', marketId: requested },
          draft(stored),
        ),
      ).toBeNull();
    },
  );

  it.each([
    ['another id', 'SE|SEK', 'DE-EUR', 'DE|EUR'],
    ['another alias', 'se', 'DE-EUR', 'DE|EUR'],
    ['a shared alias of another of its markets', 'dk', 'DK-DKK', 'DK|DKK'],
    ['no market', undefined, 'DE-EUR', 'DE|EUR'],
  ])(
    'answers the quotation market for a request naming %s',
    (_case, requested, stored, id) => {
      expect(
        otherQuotationMarket(
          markets,
          { channelId: '1|se', marketId: requested },
          draft(stored),
        ),
      ).toBe(id);
    },
  );

  it('answers null for a quotation this storefront cannot place', () => {
    expect(
      otherQuotationMarket(
        markets,
        { channelId: '1|se', marketId: 'se' },
        { channelId: '2', marketId: 'DE-EUR' },
      ),
    ).toBeNull();
  });
});
