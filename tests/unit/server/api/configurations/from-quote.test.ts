import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Configuration } from '../../../../../shared/types/configurator';
import type { ConfiguratorContext } from '../../../../../server/services/configurator';
import {
  CTX,
  backend,
  bodyReads,
  buildConfiguratorRequestContext,
  getChannelMarkets,
  headersOf,
  lifecycleCases,
  makeEvent,
  QUOTE_REQUESTS_ON,
  quoteRequestCases,
  resetHarness,
  withTenantFeatures,
  type RouteHandler,
} from './harness';
import { createAppError, ErrorCode } from '../../../../../server/utils/errors';

const getQuoteLineChoices = vi.fn();
vi.mock('../../../../../server/services/quotes', () => ({
  getQuoteLineChoices: (...args: unknown[]) => getQuoteLineChoices(...args),
}));

const QUOTE_ID = '01a1cae6-ce08-7ea7-859d-4af6b1cb6832';
const BODY = { productId: '1358', quoteId: QUOTE_ID, lineId: 'line-1' };
const REOPENED = {
  configurationId: 'reopened-1',
  quantity: 2,
  isValid: true,
  sections: [],
} as Partial<Configuration> as Configuration;
const CREATED = {
  configurationId: 'fresh-1',
  isValid: false,
  sections: [],
} as Partial<Configuration> as Configuration;

// The page is on SE (USD); the draft is in SE|SEK, which Geins stores as
// `SE-SEK` on channel `1`.
const PAGE_CTX = {
  ...CTX,
  sdk: {
    configuration: {},
    channel: { channelId: '1|se', languageId: 'sv-SE', marketId: 'SE|USD' },
  },
} as unknown as ConfiguratorContext;
const DRAFT_CTX = {
  ...PAGE_CTX,
  sdk: {
    ...PAGE_CTX.sdk,
    channel: { ...PAGE_CTX.sdk!.channel, marketId: 'SE|SEK' },
  },
} as unknown as ConfiguratorContext;
const MARKETS = [
  { id: 'SE|SEK', alias: 'se' },
  { id: 'SE|USD', alias: 'se-usd' },
];
const DRAFT_LINE = {
  productId: 1358,
  quantity: 2,
  choices: null,
  quotation: { channelId: '1', marketId: 'SE-SEK' },
};

function validEvent(
  init: {
    authenticated?: boolean;
    mode?: 'commerce' | 'catalog';
    withoutConfig?: boolean;
    withoutTenant?: boolean;
    body?: unknown;
  } = {},
) {
  return makeEvent({ body: BODY, channelMarkets: MARKETS, ...init });
}

describe('POST /api/configurations/from-quote', () => {
  let handler: RouteHandler;

  beforeEach(async () => {
    resetHarness();
    withTenantFeatures(QUOTE_REQUESTS_ON);
    buildConfiguratorRequestContext.mockResolvedValue(PAGE_CTX);
    getQuoteLineChoices.mockReset().mockResolvedValue(DRAFT_LINE);
    backend.reopen.mockResolvedValue(REOPENED);
    handler = (
      await import('../../../../../server/api/configurations/from-quote.post')
    ).default;
  });

  it("reopens the draft line by the draft and the line, in the draft's market rather than the page's", async () => {
    const event = validEvent();

    const result = await handler(event);

    expect(getQuoteLineChoices).toHaveBeenCalledWith(QUOTE_ID, 'line-1', event);
    expect(backend.reopen).toHaveBeenCalledWith(QUOTE_ID, 'line-1', DRAFT_CTX);
    expect(backend.create).not.toHaveBeenCalled();
    expect(result).toEqual({
      configuration: REOPENED,
      replayed: true,
      marketId: 'SE|SEK',
    });
    expect(headersOf(event)['Cache-Control']).toBe('private, no-store');
  });

  it("reads the channel's markets itself when the middleware left none", async () => {
    getChannelMarkets.mockResolvedValue(MARKETS);

    await handler(makeEvent({ body: BODY }));

    expect(getChannelMarkets).toHaveBeenCalledOnce();
    expect(backend.reopen).toHaveBeenCalledWith(QUOTE_ID, 'line-1', DRAFT_CTX);
  });

  it('fails, opening nothing, when the channel read fails', async () => {
    getChannelMarkets.mockRejectedValue(new Error('channel read failed'));

    await expect(handler(makeEvent({ body: BODY }))).rejects.toThrow();
    expect(backend.reopen).not.toHaveBeenCalled();
    expect(backend.create).not.toHaveBeenCalled();
  });

  it("replays the line's choices in the draft's market when the configuration cannot be reopened", async () => {
    backend.reopen.mockRejectedValue(
      createAppError(ErrorCode.CONFIGURATION_NOT_REOPENABLE, 'not revisable'),
    );
    backend.create.mockResolvedValue(CREATED);

    await expect(handler(validEvent())).resolves.toEqual({
      configuration: CREATED,
      replayed: false,
      marketId: 'SE|SEK',
    });
    expect(backend.create).toHaveBeenCalledWith(
      { productId: '1358', quantity: 2 },
      DRAFT_CTX,
    );
  });

  it('says the line is gone when the provider finds it unconfigured', async () => {
    backend.reopen.mockRejectedValue(
      createAppError(ErrorCode.CART_LINE_GONE, 'CartItemNotConfigured'),
    );

    await expect(handler(validEvent())).rejects.toMatchObject({
      statusCode: 404,
      data: { code: 'QUOTE_LINE_GONE' },
    });
    expect(backend.create).not.toHaveBeenCalled();
  });

  it.each([
    ['another channel', { channelId: '2', marketId: 'SE-SEK' }],
    [
      'a market this channel does not hold',
      { channelId: '1', marketId: 'NO-NOK' },
    ],
  ])(
    'refuses a draft in %s as not editable here, opening nothing',
    async (_case, quotation) => {
      getQuoteLineChoices.mockResolvedValue({ ...DRAFT_LINE, quotation });

      await expect(handler(validEvent())).rejects.toMatchObject({
        data: { code: 'QUOTE_LINE_NOT_EDITABLE' },
      });
      expect(backend.reopen).not.toHaveBeenCalled();
      expect(backend.create).not.toHaveBeenCalled();
    },
  );

  it("answers the read's own failure, opening nothing, when the line is gone", async () => {
    getQuoteLineChoices.mockRejectedValue(
      createAppError(ErrorCode.QUOTE_LINE_GONE, 'gone'),
    );

    await expect(handler(validEvent())).rejects.toMatchObject({
      statusCode: 404,
      data: { code: 'QUOTE_LINE_GONE' },
    });
    expect(backend.reopen).not.toHaveBeenCalled();
    expect(backend.create).not.toHaveBeenCalled();
  });

  it.each([
    ['no product id', { quoteId: QUOTE_ID, lineId: 'line-1' }],
    ['no quote id', { productId: '1358', lineId: 'line-1' }],
    [
      'a quote id that is not a GUID',
      { productId: '1358', quoteId: 'q-1', lineId: 'line-1' },
    ],
    ['no line id', { productId: '1358', quoteId: QUOTE_ID }],
    ['an empty line id', { productId: '1358', quoteId: QUOTE_ID, lineId: '' }],
  ])(
    'answers 400 for %s, reading and creating nothing',
    async (_case, body) => {
      await expect(handler(validEvent({ body }))).rejects.toMatchObject({
        statusCode: 400,
      });
      expect(bodyReads).toHaveBeenCalled();
      expect(getQuoteLineChoices).not.toHaveBeenCalled();
      expect(backend.reopen).not.toHaveBeenCalled();
    },
  );

  quoteRequestCases({
    handler: () => handler,
    event: validEvent,
    draftCall: getQuoteLineChoices,
  });

  lifecycleCases({
    handler: () => handler,
    method: 'reopen',
    event: validEvent,
    operation: 'configurator.fromQuote',
    result: REOPENED,
  });
});
