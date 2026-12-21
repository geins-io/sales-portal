import { describe, it, expect } from 'vitest';
import {
  isRequestVersion,
  quoteAcceptKind,
  quoteAmounts,
  quoteCanOrder,
  quoteDiscountLabel,
  quoteEstimated,
  quoteKindLabelKey,
  quoteLinksConfiguredLines,
  quoteOrdersByAccept,
  quoteResponses,
  quoteSellerCreatesOrder,
  quoteStatusInfoKey,
  quoteRows,
  quoteVersionLabel,
} from '../../app/utils/quote-view';
import type { QuoteStatus } from '../../shared/types/quote';
import { makeConfiguredQuoteLine, makeQuote } from '../fixtures/quote';

// The two sonoralab quotations the ticket measured, as the API gives them.
const percentOff = () =>
  makeQuote({
    subtotal: 4087.25,
    subtotalFormatted: '4 087,25 kr',
    subtotalExVat: 3269.8,
    subtotalExVatFormatted: '3 269,80 kr',
    shipping: 250,
    shippingFormatted: '250 kr',
    shippingExVat: 200,
    shippingExVatFormatted: '200 kr',
    tax: 826.5775,
    taxFormatted: '826,58 kr',
    total: 4132.8875,
    totalFormatted: '4 132,89 kr',
    totalExVat: 3306.31,
    totalExVatFormatted: '3 306,31 kr',
    discount: 204.3625,
    discountExVat: 163.49,
    discountPercent: 5,
  });

const fixedOff = () =>
  makeQuote({
    subtotal: 168.75,
    subtotalFormatted: '168,75 kr',
    subtotalExVat: 135,
    subtotalExVatFormatted: '135 kr',
    shipping: 250,
    shippingFormatted: '250 kr',
    shippingExVat: 200,
    shippingExVatFormatted: '200 kr',
    tax: 71.25,
    taxFormatted: '71,25 kr',
    total: 356.25,
    totalFormatted: '356,25 kr',
    totalExVat: 285,
    totalExVatFormatted: '285 kr',
    discount: 62.5,
    discountExVat: 50,
  });

const SENT_STATUSES: QuoteStatus[] = [
  'requested',
  'pending',
  'accepted',
  'confirmed',
  'finalized',
  'rejected',
  'canceled',
  'expired',
  'revised',
  'unknown',
];

describe('quoteAmounts', () => {
  it('shows a percent discount on the inc side, with its rate', () => {
    expect(quoteAmounts(percentOff(), true, 'sv-SE')).toEqual({
      subtotal: '4 087,25 kr',
      discount: '204,36\u00a0kr',
      discountPercent: '5\u00a0%',
      shipping: '250 kr',
      tax: '826,58 kr',
      total: '4 132,89 kr',
    });
  });

  it('shows a percent discount on the ex side, with the inc total under it', () => {
    expect(quoteAmounts(percentOff(), false, 'sv-SE')).toEqual({
      subtotal: '3 269,80 kr',
      discount: '163,49\u00a0kr',
      discountPercent: '5\u00a0%',
      shipping: '200 kr',
      tax: '826,58 kr',
      total: '3 306,31 kr',
      totalIncVat: '4 132,89 kr',
    });
  });

  it.each([
    [true, '62,50\u00a0kr'],
    [false, '50,00\u00a0kr'],
  ])(
    'shows a fixed discount without a rate (incl. VAT: %s)',
    (incVat, discount) => {
      const amounts = quoteAmounts(fixedOff(), incVat, 'sv-SE');

      expect(amounts.discount).toBe(discount);
      expect(amounts).not.toHaveProperty('discountPercent');
    },
  );

  it('formats the discount in the quotation currency and locale', () => {
    const quote = { ...fixedOff(), currency: 'EUR' };

    expect(quoteAmounts(quote, true, 'en-GB').discount).toBe('€62.50');
  });

  it.each([
    ['0', { discount: 0, discountExVat: 0 }],
    ['missing', {}],
  ])('has no discount when it is %s', (_, overrides) => {
    const quote = makeQuote(overrides);

    for (const incVat of [true, false]) {
      const amounts = quoteAmounts(quote, incVat, 'sv-SE');
      expect(amounts).not.toHaveProperty('discount');
      expect(amounts).not.toHaveProperty('discountPercent');
    }
  });

  it('has no rate without a discount on the side shown', () => {
    const quote = makeQuote({
      discount: 0,
      discountExVat: 0,
      discountPercent: 5,
    });

    expect(quoteAmounts(quote, true, 'sv-SE')).not.toHaveProperty(
      'discountPercent',
    );
  });

  it('has no shipping without a fee', () => {
    expect(quoteAmounts(makeQuote(), true, 'sv-SE')).not.toHaveProperty(
      'shipping',
    );
  });

  it('has no inc line when the inc total is 0 or missing', () => {
    expect(
      quoteAmounts(makeQuote({ total: 0 }), false, 'sv-SE'),
    ).not.toHaveProperty('totalIncVat');
    expect(
      quoteAmounts(makeQuote({ totalFormatted: '' }), false, 'sv-SE'),
    ).not.toHaveProperty('totalIncVat');
  });

  it('has nothing to show without a quotation', () => {
    expect(quoteAmounts(null, true, 'sv-SE')).toEqual({});
  });
});

describe('quoteDiscountLabel', () => {
  const t = (key: string, named?: Record<string, unknown>) =>
    named ? `${key}:${JSON.stringify(named)}` : key;

  it('names the rate of a percent discount', () => {
    expect(
      quoteDiscountLabel({ discount: 'd', discountPercent: '5 %' }, t),
    ).toBe('portal.quotations.discount_percent:{"percent":"5 %"}');
  });

  it('says only "discount" for a fixed amount', () => {
    expect(quoteDiscountLabel({ discount: 'd' }, t)).toBe('discount.discount');
  });
});

describe('quoteRows', () => {
  const quote = () =>
    makeQuote({
      lineItems: [
        makeQuote().lineItems[0]!,
        {
          ...makeQuote().lineItems[0]!,
          productId: 2,
          name: 'Gadget',
          articleNumber: 'ART-002',
          alias: 'gadget',
          imageFileName: undefined,
          imageUrl: 'https://cdn.example.test/g.jpg',
          quantity: 1,
          unitPriceFormatted: '50,00 kr',
          totalPriceFormatted: '50,00 kr',
          unitPriceExVatFormatted: '40,00 kr',
          totalPriceExVatFormatted: '40,00 kr',
        },
      ],
    });

  it('gives each line as a row, keyed by position, on the inc side', () => {
    expect(quoteRows(quote(), true)).toEqual([
      {
        key: 'row-0',
        name: 'Widget Pro',
        articleNumber: 'ART-001',
        quantity: 2,
        unitPriceFormatted: '100,00 kr',
        totalPriceFormatted: '200,00 kr',
        imageFileName: '/img/widget.jpg',
        imageUrl: null,
        alias: null,
      },
      {
        key: 'row-1',
        name: 'Gadget',
        articleNumber: 'ART-002',
        quantity: 1,
        unitPriceFormatted: '50,00 kr',
        totalPriceFormatted: '50,00 kr',
        imageFileName: null,
        imageUrl: 'https://cdn.example.test/g.jpg',
        alias: 'gadget',
      },
    ]);
  });

  it('prices every row on the ex side when the buyer shows ex VAT', () => {
    expect(
      quoteRows(quote(), false).map((row) => [
        row.unitPriceFormatted,
        row.totalPriceFormatted,
      ]),
    ).toEqual([
      ['80,00 kr', '160,00 kr'],
      ['40,00 kr', '40,00 kr'],
    ]);
  });

  it('gives a configured line its configuration and its prices', () => {
    const line = makeConfiguredQuoteLine();
    const [row] = quoteRows(makeQuote({ lineItems: [line] }), false);

    expect(row).toMatchObject({
      name: 'Configured Display',
      configuration: line.configuration,
      unitPrice: line.linePrices!.unit,
      totalPrice: line.linePrices!.total,
      unitPriceFormatted: '23 405,36 kr',
      totalPriceFormatted: '23 405,36 kr',
    });
    expect(row).not.toHaveProperty('href');
  });

  it('gives a configured line without its prices no price objects', () => {
    const line = makeConfiguredQuoteLine({ linePrices: undefined });
    const [row] = quoteRows(makeQuote({ lineItems: [line] }), true);

    expect(row!.configuration).toEqual(line.configuration);
    expect(row!.unitPrice).toBeUndefined();
    expect(row!.totalPrice).toBeUndefined();
  });

  it('gives an ordinary line no configuration and no price objects', () => {
    const [row] = quoteRows(makeQuote(), true);

    expect(row).not.toHaveProperty('configuration');
    expect(row).not.toHaveProperty('unitPrice');
    expect(row).not.toHaveProperty('totalPrice');
  });

  it('keys two lines of one SKU apart', () => {
    const one = makeQuote().lineItems[0]!;
    const rows = quoteRows(makeQuote({ lineItems: [one, one] }), true);

    expect(rows.map((row) => row.key)).toEqual(['row-0', 'row-1']);
  });

  it('has no rows without a quotation', () => {
    expect(quoteRows(null, true)).toEqual([]);
  });

  describe('the link to the product', () => {
    const mixed = (status: QuoteStatus) =>
      makeQuote({
        status,
        lineItems: [
          { ...makeQuote().lineItems[0]!, alias: 'widget-pro' },
          makeConfiguredQuoteLine({ alias: 'display' }),
        ],
      });

    it('keeps it on every line of a draft, configured or not', () => {
      const rows = quoteRows(mixed('request_draft'), true);

      expect(rows.map((row) => row.alias)).toEqual(['widget-pro', 'display']);
    });

    it.each<QuoteStatus>(SENT_STATUSES)(
      'drops it from a configured line only, once the quotation is %s',
      (status) => {
        const rows = quoteRows(mixed(status), true);

        expect(rows.map((row) => row.alias)).toEqual(['widget-pro', null]);
      },
    );
  });
});

describe('quoteLinksConfiguredLines', () => {
  it('links the configured lines of a draft', () => {
    expect(quoteLinksConfiguredLines({ status: 'request_draft' })).toBe(true);
  });

  it.each<QuoteStatus>(SENT_STATUSES)(
    'links no configured line once the quotation is %s',
    (status) => {
      expect(quoteLinksConfiguredLines({ status })).toBe(false);
    },
  );
});

describe('quoteAcceptKind', () => {
  it('is plain when the seller asks for no confirmation', () => {
    expect(quoteAcceptKind(makeQuote({ requiresConfirmation: false }))).toBe(
      'plain',
    );
  });

  it('is plain when the setting is missing', () => {
    expect(quoteAcceptKind(makeQuote())).toBe('plain');
  });

  it('is confirm when the seller confirms first', () => {
    expect(quoteAcceptKind(makeQuote({ requiresConfirmation: true }))).toBe(
      'confirm',
    );
  });
});

describe('quoteCanOrder', () => {
  const others: QuoteStatus[] = [
    'request_draft',
    'requested',
    'finalized',
    'rejected',
    'canceled',
    'expired',
    'revised',
    'unknown',
  ];

  it.each<QuoteStatus>(['pending', 'accepted'])(
    'orders a %s quotation that needs no confirmation',
    (status) => {
      expect(quoteCanOrder(makeQuote({ status }))).toBe(true);
    },
  );

  it('does not order a confirmed one that never needed confirmation', () => {
    expect(quoteCanOrder(makeQuote({ status: 'confirmed' }))).toBe(false);
  });

  it('orders a quotation that needs confirmation only once confirmed', () => {
    const confirm = { requiresConfirmation: true };
    expect(quoteCanOrder(makeQuote({ status: 'confirmed', ...confirm }))).toBe(
      true,
    );
    expect(quoteCanOrder(makeQuote({ status: 'pending', ...confirm }))).toBe(
      false,
    );
    expect(quoteCanOrder(makeQuote({ status: 'accepted', ...confirm }))).toBe(
      false,
    );
  });

  it.each(others)('does not order a %s quotation', (status) => {
    expect(quoteCanOrder(makeQuote({ status }))).toBe(false);
    expect(
      quoteCanOrder(makeQuote({ status, requiresConfirmation: true })),
    ).toBe(false);
  });
});

// Order placement governs the cart only: a buyer who may answer a quotation
// may order from it.
describe('quoteResponses', () => {
  const k = (key: string) => `portal.quotations.${key}`;
  const none = {
    withdraw: false,
    decline: false,
    accept: null,
    placeOrder: false,
  };
  const confirm = { requiresConfirmation: true };

  it('lets a sent request be withdrawn, nothing else', () => {
    expect(quoteResponses(makeQuote({ status: 'requested' }))).toEqual({
      ...none,
      withdraw: true,
    });
  });

  describe('pending', () => {
    it('without confirmation, accepting is ordering: it goes to the order page', () => {
      expect(quoteResponses(makeQuote({ status: 'pending' }))).toEqual({
        ...none,
        decline: true,
        accept: 'order',
        acceptLabelKey: k('accept_and_order'),
        noteKey: k('note_order'),
        noteInfo: false,
      });
    });

    it('with confirmation, says the order follows the seller', () => {
      expect(
        quoteResponses(makeQuote({ status: 'pending', ...confirm })),
      ).toEqual({
        ...none,
        decline: true,
        accept: 'confirm',
        acceptBodyKey: k('accept_confirm_order_body'),
        noteKey: k('note_confirm_order'),
      });
    });
  });

  it.each([
    ['accepted without confirmation', { status: 'accepted' }],
    ['confirmed', { status: 'confirmed', ...confirm }],
  ] as const)('offers "place order" on %s', (_, overrides) => {
    expect(quoteResponses(makeQuote(overrides))).toEqual({
      ...none,
      placeOrder: true,
    });
  });

  it.each([
    ['accepted, waiting for the seller', { status: 'accepted', ...confirm }],
    ['confirmed without needing it', { status: 'confirmed' }],
  ] as const)('offers nothing on %s', (_, overrides) => {
    expect(quoteResponses(makeQuote(overrides))).toEqual(none);
  });

  it.each<QuoteStatus>([
    'request_draft',
    'finalized',
    'rejected',
    'canceled',
    'expired',
    'revised',
    'unknown',
  ])('offers no response on %s', (status) => {
    expect(quoteResponses(makeQuote({ status }))).toEqual(none);
  });
});

describe('quoteStatusInfoKey', () => {
  it.each<[QuoteStatus, string]>([
    ['requested', 'portal.quotations.status_info_requested'],
    ['pending', 'portal.quotations.status_info_pending'],
    ['confirmed', 'portal.quotations.status_info_confirmed'],
    ['finalized', 'portal.quotations.status_info_finalized'],
    ['rejected', 'portal.quotations.status_info_rejected'],
    ['canceled', 'portal.quotations.status_info_canceled'],
    ['expired', 'portal.quotations.status_info_expired'],
    ['revised', 'portal.quotations.status_info_revised'],
  ])(
    'explains %s, saying nothing about ordering when it cannot be ordered',
    (status, key) => {
      expect(quoteStatusInfoKey(makeQuote({ status }))).toBe(key);
    },
  );

  it.each([
    ['accepted', {}, 'portal.quotations.status_info_accepted_plain_order'],
    [
      'confirmed',
      { requiresConfirmation: true },
      'portal.quotations.status_info_confirmed_order',
    ],
  ] as const)(
    'tells the buyer they can order on %s, and a rep only the status',
    (status, o, key) => {
      const quote = makeQuote({ status, ...o });
      expect(quoteStatusInfoKey(quote)).toBe(key);
      expect(quoteStatusInfoKey(quote, { rep: true })).toBe(
        key.replace('_order', ''),
      );
    },
  );

  it('promises no order on an accepted quotation waiting for the seller', () => {
    const quote = makeQuote({ status: 'accepted', requiresConfirmation: true });
    expect(quoteStatusInfoKey(quote)).toBe(
      'portal.quotations.status_info_accepted_confirm',
    );
    expect(quoteStatusInfoKey(quote, { rep: true })).toBe(
      'portal.quotations.status_info_accepted_confirm',
    );
  });

  it('tells a rep that the customer reviews and answers a sent quotation', () => {
    expect(
      quoteStatusInfoKey(makeQuote({ status: 'pending' }), { rep: true }),
    ).toBe('portal.quotations.status_info_pending_rep');
  });

  it.each<[QuoteStatus, object]>([
    ['requested', {}],
    ['confirmed', {}],
    ['rejected', {}],
    ['revised', {}],
  ])('gives a rep the same text as a buyer on %s', (status, o) => {
    const quote = makeQuote({ status, ...o });
    expect(quoteStatusInfoKey(quote, { rep: true })).toBe(
      quoteStatusInfoKey(quote),
    );
  });

  it.each<QuoteStatus>(['request_draft', 'unknown'])(
    'has no text for %s',
    (status) => {
      expect(quoteStatusInfoKey(makeQuote({ status }))).toBeUndefined();
    },
  );
});

// ON_ACCEPT: an external system creates the order when the buyer accepts.
// SELLER: the seller creates it after. Both are ordered by the accept, on the
// same track; SELLER has its own words.
describe.each(['ON_ACCEPT', 'SELLER'] as const)(
  'a quotation that orders by accept: %s',
  (orderCreation) => {
    const track = { orderCreation };
    const k = (key: string) => `portal.quotations.${key}`;
    const seller = orderCreation === 'SELLER';
    const none = {
      withdraw: false,
      decline: false,
      accept: null,
      placeOrder: false,
    };

    it('orders by accept', () => {
      expect(quoteOrdersByAccept(makeQuote(track))).toBe(true);
    });

    it('orders a pending one', () => {
      expect(quoteCanOrder(makeQuote({ status: 'pending', ...track }))).toBe(
        true,
      );
    });

    it.each<QuoteStatus>([
      'accepted',
      'confirmed',
      'finalized',
      'requested',
      'rejected',
    ])('does not order a %s one', (status) => {
      expect(quoteCanOrder(makeQuote({ status, ...track }))).toBe(false);
    });

    it('offers accepting only through the order page, in its own words', () => {
      expect(
        quoteResponses(makeQuote({ status: 'pending', ...track })),
      ).toEqual({
        ...none,
        decline: true,
        accept: 'order',
        acceptLabelKey: k(
          seller ? 'accept_and_send_order' : 'accept_and_order',
        ),
        noteKey: k(seller ? 'note_seller' : 'note_order'),
        noteInfo: seller,
      });
    });

    it('offers nothing on an accepted one, which is ordered', () => {
      expect(
        quoteResponses(makeQuote({ status: 'accepted', ...track })),
      ).toEqual(none);
    });

    it('says what an accepted one means, to a buyer and a rep', () => {
      const key = k(
        seller ? 'status_info_accepted_seller' : 'status_info_accepted_ordered',
      );
      const quote = makeQuote({ status: 'accepted', ...track });
      expect(quoteStatusInfoKey(quote)).toBe(key);
      expect(quoteStatusInfoKey(quote, { rep: true })).toBe(key);
    });

    it.each<QuoteStatus>(['pending', 'confirmed', 'finalized'])(
      'explains a %s one as any other',
      (status) => {
        expect(quoteStatusInfoKey(makeQuote({ status, ...track }))).toBe(
          k(`status_info_${status}`),
        );
      },
    );

    it('tells which party creates the order', () => {
      expect(quoteSellerCreatesOrder(makeQuote(track))).toBe(seller);
    });
  },
);

describe('a PLATFORM quotation', () => {
  it('is ordered by the platform, never by accept, whatever its number', () => {
    expect(quoteOrdersByAccept(makeQuote())).toBe(false);
    expect(quoteSellerCreatesOrder(makeQuote())).toBe(false);
  });

  it('keeps its own words on the order button', () => {
    expect(quoteResponses(makeQuote({ status: 'pending' }))).toMatchObject({
      accept: 'order',
      acceptLabelKey: 'portal.quotations.accept_and_order',
      noteKey: 'portal.quotations.note_order',
      noteInfo: false,
    });
  });
});

// Confirmation contradicts a quotation that orders by accept: the accept is
// the order, so orderCreation wins and confirmation adds no buyer step.
describe('confirmation on a quotation that orders by accept', () => {
  const k = (key: string) => `portal.quotations.${key}`;
  const none = {
    withdraw: false,
    decline: false,
    accept: null,
    placeOrder: false,
  };

  describe.each(['ON_ACCEPT', 'SELLER'] as const)('%s', (orderCreation) => {
    const both = { orderCreation, requiresConfirmation: true };

    it('is accepted through the order page, not the confirm dialog', () => {
      expect(quoteAcceptKind(makeQuote(both))).toBe('plain');
      expect(
        quoteResponses(makeQuote({ status: 'pending', ...both })).accept,
      ).toBe('order');
      expect(quoteCanOrder(makeQuote({ status: 'pending', ...both }))).toBe(
        true,
      );
    });

    it('is ordered once accepted', () => {
      expect(
        quoteResponses(makeQuote({ status: 'accepted', ...both })),
      ).toEqual(none);
      expect(quoteCanOrder(makeQuote({ status: 'accepted', ...both }))).toBe(
        false,
      );
    });

    it('offers no order once confirmed, and says it is confirmed', () => {
      expect(
        quoteResponses(makeQuote({ status: 'confirmed', ...both })),
      ).toEqual(none);
      expect(
        quoteStatusInfoKey(makeQuote({ status: 'confirmed', ...both })),
      ).toBe(k('status_info_confirmed'));
    });
  });
});

describe('quoteKindLabelKey', () => {
  it.each<[QuoteStatus, string]>([
    ['request_draft', 'portal.quotations.kind_request'],
    ['requested', 'portal.quotations.kind_request'],
    ['pending', 'portal.quotations.kind_quotation'],
    ['accepted', 'portal.quotations.kind_quotation'],
    ['rejected', 'portal.quotations.kind_quotation'],
    ['revised', 'portal.quotations.kind_quotation'],
    ['unknown', 'portal.quotations.kind_quotation'],
  ])('calls a %s one %s', (status, key) => {
    expect(quoteKindLabelKey(status)).toBe(key);
  });

  it("calls the buyer's request a request once it is replaced", () => {
    expect(quoteKindLabelKey('revised', true)).toBe(
      'portal.quotations.kind_request',
    );
  });
});

// A chain the seller answered: the request, last and unsent by the seller,
// replaced by two offers.
const requestChain = [
  { id: 'q-01', validFrom: '2026-11-18T10:00:00Z' },
  { id: 'q-00' },
];
const chain = (entries: { id: string; validFrom?: string }[]) =>
  entries.map((e) => ({
    quotationId: e.id,
    quotationNumber: e.id,
    quoteNumber: e.id,
    status: 'revised' as QuoteStatus,
    ...(e.validFrom ? { validFrom: e.validFrom } : {}),
  }));

describe('isRequestVersion', () => {
  it("is the buyer's request once the seller has replaced it", () => {
    expect(
      isRequestVersion(
        makeQuote({
          id: 'q-00',
          status: 'revised',
          versions: chain(requestChain),
        }),
      ),
    ).toBe(true);
  });

  it('is not the newest offer of that chain', () => {
    expect(
      isRequestVersion(
        makeQuote({
          id: 'q-01',
          status: 'revised',
          versions: chain(requestChain),
        }),
      ),
    ).toBe(false);
  });

  it('is not a seller-started -00, which the seller sent', () => {
    const sellerStarted = chain([
      { id: 'q-01', validFrom: '2026-11-18T10:00:00Z' },
      { id: 'q-00', validFrom: '2026-11-17T10:00:00Z' },
    ]);
    expect(
      isRequestVersion(
        makeQuote({ id: 'q-00', status: 'revised', versions: sellerStarted }),
      ),
    ).toBe(false);
  });

  it('is not a request the seller has not answered', () => {
    expect(
      isRequestVersion(
        makeQuote({
          id: 'q-00',
          status: 'requested',
          versions: chain([{ id: 'q-00' }]),
        }),
      ),
    ).toBe(false);
  });

  it('is not a quotation missing from its versions', () => {
    expect(
      isRequestVersion(
        makeQuote({
          id: 'q-02',
          status: 'revised',
          versions: chain(requestChain),
        }),
      ),
    ).toBe(false);
    expect(
      isRequestVersion(
        makeQuote({ id: 'q-00', status: 'revised', versions: [] }),
      ),
    ).toBe(false);
  });
});

describe('quoteEstimated', () => {
  it.each<[QuoteStatus, boolean]>([
    ['request_draft', true],
    ['requested', true],
    ['pending', false],
    ['accepted', false],
    ['revised', false],
  ])('a %s quotation: %s', (status, estimated) => {
    expect(quoteEstimated(makeQuote({ status }))).toBe(estimated);
  });

  it("estimates the buyer's request after it is replaced", () => {
    expect(
      quoteEstimated(
        makeQuote({
          id: 'q-00',
          status: 'revised',
          versions: chain(requestChain),
        }),
      ),
    ).toBe(true);
  });
});

describe('quoteVersionLabel', () => {
  const t = (key: string) => key;

  it('names an offer by its number', () => {
    expect(
      quoteVersionLabel({ kind: 'offer', number: '2611-2-1066-02' }, t),
    ).toBe('2611-2-1066-02');
  });

  it('names an offer without a number by nothing', () => {
    expect(quoteVersionLabel({ kind: 'offer', number: '' }, t)).toBe('');
  });

  it("names the buyer's request", () => {
    expect(quoteVersionLabel({ kind: 'request' }, t)).toBe(
      'portal.quotations.version.request',
    );
  });

  it('names nothing without a version', () => {
    expect(quoteVersionLabel(undefined, t)).toBe('');
  });
});
