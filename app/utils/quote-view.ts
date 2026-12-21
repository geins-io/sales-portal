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
  quote: Pick<Quote, 'requiresConfirmation' | 'orderCreation'>,
): QuoteAcceptKind {
  // Confirmation contradicts a quotation that orders by accept: the accept is
  // the order, so orderCreation wins.
  return quote.requiresConfirmation && !quoteOrdersByAccept(quote)
    ? 'confirm'
    : 'plain';
}

type QuoteFlow = Pick<
  Quote,
  'status' | 'requiresConfirmation' | 'orderCreation'
>;

/**
 * An external system or the seller creates the order once the buyer accepts,
 * so accepting is ordering, and ACCEPTED means ordered. The server's finalize
 * follows the same rule.
 */
export function quoteOrdersByAccept(
  quote: Pick<Quote, 'orderCreation'>,
): boolean {
  return quote.orderCreation !== 'PLATFORM';
}

/** The seller creates the order later: no text may say it is placed. */
export function quoteSellerCreatesOrder(
  quote: Pick<Quote, 'orderCreation'>,
): boolean {
  return quote.orderCreation === 'SELLER';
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
  /** `order` links to the order page; `confirm` accepts in a dialog. */
  accept: 'order' | 'confirm' | null;
  /** The dialog's body for an accept in a dialog. */
  acceptBodyKey?: string;
  /** "Place order" on a quotation that is answered and may be ordered now. */
  placeOrder: boolean;
  /** The label of the `order` link. */
  acceptLabelKey?: string;
  /** The note under accept. */
  noteKey?: string;
  /** The note is an info callout, not a grey line. */
  noteInfo?: boolean;
}

const K = 'portal.quotations.';

/**
 * Only for a reader who may answer the quotation. Order placement governs the
 * cart, not ordering from a quotation.
 */
export function quoteResponses(quote: QuoteFlow): QuoteResponses {
  const pending = quote.status === 'pending';
  const responses: QuoteResponses = {
    withdraw: quote.status === 'requested',
    decline: pending,
    accept: null,
    placeOrder: !pending && quoteCanOrder(quote),
  };
  if (!pending) return responses;

  if (quoteAcceptKind(quote) === 'plain') {
    const seller = quoteSellerCreatesOrder(quote);
    return {
      ...responses,
      accept: 'order',
      acceptLabelKey: `${K}${seller ? 'accept_and_send_order' : 'accept_and_order'}`,
      noteKey: `${K}${seller ? 'note_seller' : 'note_order'}`,
      noteInfo: seller,
    };
  }
  return {
    ...responses,
    accept: 'confirm',
    acceptBodyKey: `${K}accept_confirm_order_body`,
    noteKey: `${K}note_confirm_order`,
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
  reader: { rep?: boolean } = {},
): string | undefined {
  if (quote.status === 'pending' && reader.rep) {
    return `${K}status_info_pending_rep`;
  }
  if (quote.status === 'accepted' && quoteOrdersByAccept(quote)) {
    return quoteSellerCreatesOrder(quote)
      ? `${K}status_info_accepted_seller`
      : `${K}status_info_accepted_ordered`;
  }
  // Pending keeps its own text; its card offers the response.
  const order =
    quote.status !== 'pending' && !reader.rep && quoteCanOrder(quote)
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
