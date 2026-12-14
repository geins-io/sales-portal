import { formatPrice } from '#shared/types/commerce';
import type { PortalItemRow } from '#shared/types/portal-rows';
import type { Quote, QuoteStatus } from '#shared/types/quote';
import {
  versionNames,
  type QuoteVersionName,
} from '#shared/utils/quote-versions';
import { isQuotePriceEstimate } from '~/utils/quote-status';

/** A quotation's summary amounts, formatted, on one side of the VAT choice. */
export interface QuoteAmounts {
  subtotal?: string;
  /** The seller's discount, as a positive amount; only when > 0. */
  discount?: string;
  /** The rate behind a percent discount; only with `discount`. */
  discountPercent?: string;
  /** Only when the quotation carries a shipping fee. */
  shipping?: string;
  /** VAT is one number on both sides. */
  tax?: string;
  total?: string;
  /** The inc amount under an ex-VAT total; never on the inc side, never a 0. */
  totalIncVat?: string;
}

/** Every amount the quotation summary shows, from the quotation. */
export function quoteAmounts(
  quote: Quote | null | undefined,
  incVat: boolean,
  locale?: string,
): QuoteAmounts {
  if (!quote) return {};
  const amounts: QuoteAmounts = {
    subtotal: incVat ? quote.subtotalFormatted : quote.subtotalExVatFormatted,
    tax: quote.taxFormatted,
    total: incVat ? quote.totalFormatted : quote.totalExVatFormatted,
  };
  // A number only, so it is formatted here, in the quotation's currency.
  const discount = (incVat ? quote.discount : quote.discountExVat) ?? 0;
  if (discount > 0) {
    amounts.discount = formatPrice(
      discount,
      quote.currency || undefined,
      locale,
    );
    if (quote.discountPercent) {
      amounts.discountPercent = new Intl.NumberFormat(locale, {
        style: 'percent',
        maximumFractionDigits: 2,
      }).format(quote.discountPercent / 100);
    }
  }
  if (quote.shipping > 0) {
    amounts.shipping = incVat
      ? quote.shippingFormatted
      : quote.shippingExVatFormatted;
  }
  if (!incVat && quote.total > 0 && quote.totalFormatted) {
    amounts.totalIncVat = quote.totalFormatted;
  }
  return amounts;
}

type Translate = (key: string, named?: Record<string, unknown>) => string;

/** "Discount 5 %" for a percent discount, "Discount" for a fixed amount. */
export function quoteDiscountLabel(
  amounts: QuoteAmounts,
  t: Translate,
): string {
  return amounts.discountPercent
    ? t('portal.quotations.discount_percent', {
        percent: amounts.discountPercent,
      })
    : t('discount.discount');
}

/** A configured line links to its product on a draft only; from `requested` on it is plain. */
export function quoteLinksConfiguredLines(
  quote: Pick<Quote, 'status'>,
): boolean {
  return quote.status === 'request_draft';
}

/**
 * The quotation's lines, as the order parts render them: the desktop table and
 * the mobile sheet. Keyed by position, as two lines can carry one SKU.
 */
export function quoteRows(
  quote: Quote | null | undefined,
  incVat: boolean,
): PortalItemRow[] {
  const linkConfigured = !!quote && quoteLinksConfiguredLines(quote);
  return (quote?.lineItems ?? []).map((item, index) => ({
    key: `row-${index}`,
    name: item.name,
    articleNumber: item.articleNumber,
    quantity: item.quantity,
    unitPriceFormatted: incVat
      ? item.unitPriceFormatted
      : item.unitPriceExVatFormatted,
    totalPriceFormatted: incVat
      ? item.totalPriceFormatted
      : item.totalPriceExVatFormatted,
    imageFileName: item.imageFileName ?? null,
    imageUrl: item.imageUrl ?? null,
    alias: item.configuration && !linkConfigured ? null : (item.alias ?? null),
    ...(item.configuration && {
      configuration: item.configuration,
      unitPrice: item.linePrices?.unit,
      totalPrice: item.linePrices?.total,
    }),
  }));
}

/** What accepting means: the seller confirms first, or not. */
export type QuoteAcceptKind = 'confirm' | 'plain';

export function quoteAcceptKind(
  quote: Pick<Quote, 'requiresConfirmation'>,
): QuoteAcceptKind {
  return quote.requiresConfirmation ? 'confirm' : 'plain';
}

type QuoteFlow = Pick<
  Quote,
  'status' | 'requiresConfirmation' | 'hasExternalNumber'
>;

/**
 * Temporary rule, until Geins tells on the quotation which flow applies: an
 * external system orders a quotation it numbered once the buyer accepts it,
 * so accepting is ordering, and ACCEPTED means ordered. The server's finalize
 * follows the same rule.
 */
export function quoteOrdersByAccept(
  quote: Pick<Quote, 'hasExternalNumber'>,
): boolean {
  return quote.hasExternalNumber;
}

/**
 * Whether the buyer may place the order now. A quotation that needs
 * confirmation waits for the seller's.
 */
export function quoteCanOrder(quote: QuoteFlow): boolean {
  if (quoteOrdersByAccept(quote) && quote.status === 'accepted') return false;
  return quoteAcceptKind(quote) === 'confirm'
    ? quote.status === 'confirmed'
    : quote.status === 'pending' || quote.status === 'accepted';
}

/** What the summary card offers the buyer. */
export interface QuoteResponses {
  withdraw: boolean;
  decline: boolean;
  /** `order` links to the order page; the others accept in a dialog. */
  accept: 'order' | QuoteAcceptKind | null;
  /** The dialog's body for an accept in a dialog. */
  acceptBodyKey?: string;
  /** "Place order" on a quotation that is answered and may be ordered now. */
  placeOrder: boolean;
  /** The note under accept. */
  noteKey?: string;
}

const K = 'portal.quotations.';

/**
 * `canPlaceOrders` is the buyer's `orderPlacement`: the order page lets no one
 * else in, so without it nothing leads to the order page and no text offers it.
 */
export function quoteResponses(
  quote: QuoteFlow,
  canPlaceOrders: boolean,
): QuoteResponses {
  const pending = quote.status === 'pending';
  const responses: QuoteResponses = {
    withdraw: quote.status === 'requested',
    decline: pending,
    accept: null,
    placeOrder: !pending && canPlaceOrders && quoteCanOrder(quote),
  };
  if (!pending) return responses;

  const kind = quoteAcceptKind(quote);
  if (kind === 'plain' && canPlaceOrders) {
    return { ...responses, accept: 'order', noteKey: `${K}note_order` };
  }
  // An accept there places an order, which this buyer may not.
  if (!canPlaceOrders && quoteOrdersByAccept(quote)) return responses;
  const order = canPlaceOrders ? '_order' : '';
  return {
    ...responses,
    accept: kind,
    acceptBodyKey: `${K}accept_${kind}${order}_body`,
    noteKey: kind === 'plain' ? undefined : `${K}note_${kind}${order}`,
  };
}

const STATUSES_WITH_INFO = new Set<QuoteStatus>([
  'requested',
  'pending',
  'confirmed',
  'finalized',
  'rejected',
  'canceled',
  'expired',
  'revised',
]);

/**
 * The details card's status text; none for a draft or an unknown status. A
 * rep in a customer session does not answer a sent quotation; its customer does.
 */
export function quoteStatusInfoKey(
  quote: QuoteFlow,
  canPlaceOrders: boolean,
  reader: { rep?: boolean } = {},
): string | undefined {
  if (quote.status === 'pending' && reader.rep) {
    return `${K}status_info_pending_rep`;
  }
  if (quote.status === 'accepted' && quoteOrdersByAccept(quote)) {
    return `${K}status_info_accepted_ordered`;
  }
  // Pending keeps its own text; its card offers the response.
  const order =
    quote.status !== 'pending' && canPlaceOrders && quoteCanOrder(quote)
      ? '_order'
      : '';
  if (quote.status === 'accepted') {
    return `${K}status_info_accepted_${quoteAcceptKind(quote)}${order}`;
  }
  return STATUSES_WITH_INFO.has(quote.status)
    ? `${K}status_info_${quote.status}${order}`
    : undefined;
}

/**
 * The buyer's request, kept as sent once the seller has made an offer from
 * it: replaced, and the version the seller never sent. A seller-started `-00`
 * was sent, so it is an offer.
 */
export function isRequestVersion(
  quote: Pick<Quote, 'id' | 'status' | 'versions'>,
): boolean {
  return (
    quote.status === 'revised' &&
    versionNames(quote.versions).get(quote.id)?.kind === 'request'
  );
}

/** Whether the quotation's prices are list-price estimates, not the seller's. */
export function quoteEstimated(
  quote: Pick<Quote, 'id' | 'status' | 'versions'>,
): boolean {
  return isQuotePriceEstimate(quote.status) || isRequestVersion(quote);
}

/** "Quote request" until the seller has priced it, "Quotation" after. */
export function quoteKindLabelKey(
  status: QuoteStatus,
  requestVersion = false,
): string {
  return requestVersion || status === 'request_draft' || status === 'requested'
    ? 'portal.quotations.kind_request'
    : 'portal.quotations.kind_quotation';
}

/** An offer's number, "Din förfrågan" for the request; `''` for no name. */
export function quoteVersionLabel(
  name: QuoteVersionName | undefined,
  t: (key: string) => string,
): string {
  if (!name) return '';
  return name.kind === 'request'
    ? t('portal.quotations.version.request')
    : name.number;
}
