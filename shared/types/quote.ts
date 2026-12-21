import type { CartLineConfiguration, PriceType } from './commerce';
import type { QuoteListFilter } from '../constants/quote';
import type { QuoteVersionName } from '../utils/quote-versions';

// ---------------------------------------------------------------------------
// Quote Status
// ---------------------------------------------------------------------------
export type QuoteStatus =
  | 'request_draft'
  | 'requested'
  | 'pending'
  | 'accepted'
  | 'confirmed'
  | 'finalized'
  | 'rejected'
  | 'canceled'
  | 'expired'
  | 'revised'
  | 'unknown';

// ---------------------------------------------------------------------------
// Quote Line Item
// ---------------------------------------------------------------------------
export interface QuoteLineItem {
  /** The line's id on the quotation's cart; a kept line is sent back by it. */
  id: string;
  productId: number;
  alias?: string | null;
  /** The product page's path; a configured line opens its configurator there. */
  canonicalUrl?: string;
  skuId: number;
  name: string;
  articleNumber: string;
  quantity: number;
  unitPrice: number;
  unitPriceFormatted: string;
  totalPrice: number;
  totalPriceFormatted: string;
  unitPriceExVat: number;
  unitPriceExVatFormatted: string;
  totalPriceExVat: number;
  totalPriceExVatFormatted: string;
  imageFileName?: string;
  imageUrl?: string | null;
  /** Set on a configured line: what it was committed with. */
  configuration?: CartLineConfiguration;
  /** A configured line's prices, which its specification totals. */
  linePrices?: { unit?: PriceType; total?: PriceType };
  /** Not shown; sent back unchanged, so a write of the lines keeps it. */
  message?: string;
}

// ---------------------------------------------------------------------------
// Quote Address (billing / shipping)
// ---------------------------------------------------------------------------
export interface QuoteAddress {
  email?: string;
  phone?: string;
  company?: string;
  firstName?: string;
  lastName?: string;
  addressLine1?: string;
  addressLine2?: string;
  addressLine3?: string;
  zip?: string;
  city?: string;
  region?: string;
  country?: string;
}

// ---------------------------------------------------------------------------
// Quote Company
// ---------------------------------------------------------------------------
export interface QuoteCompany {
  companyId?: string;
  name?: string;
  vatNumber?: string;
}

// ---------------------------------------------------------------------------
// Quote Payment Method (a method the order from this quotation may use)
// ---------------------------------------------------------------------------
export interface QuotePaymentMethod {
  id: string;
  name?: string;
  /** The name the buyer reads; none on quotations built before Geins had it. */
  displayName?: string;
  /** Unformatted, and the API does not say on which side of VAT. */
  fee?: number;
}

// ---------------------------------------------------------------------------
// Quote Customer (the buyer the quotation is for)
// ---------------------------------------------------------------------------
export interface QuoteCustomer {
  /** The buyer's email. */
  id?: string;
  firstName?: string;
  lastName?: string;
}

// ---------------------------------------------------------------------------
// Quote Order Details (what the order from the quotation gets)
// ---------------------------------------------------------------------------
export interface QuoteOrderDetails {
  /** The buyer's PO number */
  customerOrderNumber?: string;
  /** A calendar day, `YYYY-MM-DD` */
  desiredDeliveryDate?: string;
  goodsLabel?: string;
}

// ---------------------------------------------------------------------------
// Quote
// ---------------------------------------------------------------------------
/**
 * Who creates a quotation's order: the platform from the buyer's order
 * (`PLATFORM`), an external system on the buyer's accept (`ON_ACCEPT`), or the
 * seller after it (`SELLER`).
 */
export type QuoteOrderCreation = 'PLATFORM' | 'ON_ACCEPT' | 'SELLER';

export interface Quote {
  id: string;
  quoteNumber: string;
  createdBy: string;
  contactEmail: string;
  status: QuoteStatus;
  name?: string;
  internalNotes?: string;
  lineItems: QuoteLineItem[];
  subtotal: number;
  subtotalFormatted: string;
  tax: number;
  taxFormatted: string;
  shipping: number;
  shippingFormatted: string;
  total: number;
  totalFormatted: string;
  subtotalExVat: number;
  subtotalExVatFormatted: string;
  shippingExVat: number;
  shippingExVatFormatted: string;
  totalExVat: number;
  totalExVatFormatted: string;
  /** The seller's discount as a positive amount; 0 without one. Not formatted by the API. */
  discount?: number;
  discountExVat?: number;
  /** The rate, only when the seller gave the discount as a percent. */
  discountPercent?: number;
  currency: string;
  paymentTerms?: string;
  expiresAt?: string;
  createdAt: string;
  updatedAt: string;
  billingAddress?: QuoteAddress;
  shippingAddress?: QuoteAddress;
  company?: QuoteCompany;
  /** The seller confirms an accepted quotation before the order. */
  requiresConfirmation?: boolean;
  /** Who creates the order, as Geins says on the quotation. */
  orderCreation: QuoteOrderCreation;
  /** The seller's reference person, only when the merchant set one; never the owner. */
  ourReference?: { name: string; phone?: string };
  /** When the buyer accepted, once the API sets it. */
  acceptedAt?: string;
  acceptedBy?: string;
  /** Set once the quotation is finalized into an order. */
  orderId?: string;
  /** The order's public id, the key its page takes; only once the order is readable. */
  orderPublicId?: string;
  /** Read from the quotation's customer alone, never the seller. */
  customer?: QuoteCustomer;
  paymentMethods?: QuotePaymentMethod[];
  /** Only on the single quotation read. */
  orderDetails?: QuoteOrderDetails;
  /**
   * What the buyer sent with the request; only on the single quotation read.
   * The seller may change `orderDetails`, never this.
   */
  request?: QuoteRequestDetails;
  /** When the buyer sent the request; every version of the chain carries it. */
  requestSentAt?: string;
  /**
   * Every version the buyer can see, newest first, this one included; the
   * request, when there is one, last and without `validFrom`.
   */
  versions: QuoteVersion[];
}

/** One version of a quotation, as `revisions` lists it. */
export interface QuoteVersion {
  quotationId: string;
  /** Geins' own number, as messages and the status history name a version. */
  quotationNumber: string;
  /** The number the tenant shows; `''` when it has none for this version. */
  quoteNumber: string;
  status: QuoteStatus;
  /** When the seller sent it. */
  validFrom?: string;
  validTo?: string;
}

// ---------------------------------------------------------------------------
// Quote List Item
// ---------------------------------------------------------------------------
/** A row of the quotation list, and of the start page's pending quotations. */
export interface QuoteListItem {
  id: string;
  quoteNumber: string;
  name?: string;
  /** The seller who owns it; internal, never shown to a buyer. */
  ownerName: string;
  /** The seller's reference person; '' when the merchant set none. Never the owner. */
  ourReferenceName: string;
  /** The customer's contact person; never the owner. */
  customerName: string;
  status: QuoteStatus;
  total: number;
  totalFormatted: string;
  totalExVat: number;
  totalExVatFormatted: string;
  createdAt: string;
}

/** One page of the quotation list; `total` counts every page. */
export interface QuoteListPage {
  quotes: QuoteListItem[];
  total: number;
}

/** How many quotations each tab of the list holds. */
export type QuoteListCounts = Record<QuoteListFilter, number>;

/** The start page's pending quotations: the newest rows and every end date. */
export interface QuotePendingOverview {
  quotes: QuoteListItem[];
  total: number;
  expiries: { id: string; expiresAt: string }[];
}

/** A draft the add-to-quote menu offers. */
export interface QuoteDraftChoice {
  id: string;
  name: string;
  /** When the draft last changed; '' when Geins gives no time. */
  updatedAt: string;
  itemCount: number;
}

// ---------------------------------------------------------------------------
// Quote Inputs
// ---------------------------------------------------------------------------
export interface CreateQuoteInput {
  cartId: string;
  message?: string;
  poNumber?: string;
  paymentTerms?: string;
}

export interface AcceptQuoteInput {
  quoteId: string;
}

/** The details of `UpdateQuotationRequestInputType` the request page writes. */
export interface QuoteRequestDetails {
  comment?: string;
  /** A calendar day, `YYYY-MM-DD` */
  desiredDeliveryDate?: string;
  /** The buyer's PO number, at most 30 characters */
  customerOrderNumber?: string;
  goodsLabel?: string;
}

/**
 * A line as `updateQuotationRequest` takes it. A kept line carries its `id`, a
 * configured one its `configurationId`; a line without an `id` is added.
 */
/** Where an add goes: a request draft the buyer has, or a new one by its name. */
export type QuoteAddTarget = { quoteId: string } | { name: string };

export interface QuoteRequestLine {
  id?: string;
  skuId: number;
  quantity: number;
  configurationId?: string;
  message?: string;
}

/**
 * A write to a `REQUEST_DRAFT`. `items` is the whole new list of lines: a line
 * left out is removed. Without `items` the lines stay as they are.
 */
export interface QuoteRequestUpdate extends QuoteRequestDetails {
  name?: string;
  items?: QuoteRequestLine[];
  /** The contact person a rep names: an active buyer's email. */
  contactId?: string;
}

// ---------------------------------------------------------------------------
// Quote thread: the quotation's messages, oldest first
// ---------------------------------------------------------------------------

/**
 * What a message written with a status change did. `declined` and
 * `withdrawn` are the buyer's; `quote_rejected` and `request_rejected` the
 * seller's.
 */
export type QuoteThreadEventType =
  | 'request_sent'
  | 'quote_sent'
  | 'revision_sent'
  | 'accepted'
  | 'confirmed'
  | 'declined'
  | 'withdrawn'
  | 'quote_rejected'
  | 'request_rejected'
  | 'ordered'
  | 'canceled'
  | 'expired'
  | 'extended';

export interface QuoteThreadEvent {
  type: QuoteThreadEventType;
  /** The status change; each only when it is a known status. */
  from?: QuoteStatus;
  to?: QuoteStatus;
  /** A placed order's number, when the quotation names it. */
  orderNumber?: string;
}

export interface QuoteThreadEntry {
  id: string;
  /** An instant (ISO 8601). */
  at: string;
  /** `system`: a change nobody made, such as expiry. */
  side: 'buyer' | 'seller' | 'system';
  authorName?: string;
  text?: string;
  event?: QuoteThreadEvent;
  /** The message this one answers, when it is still there. */
  replyTo?: { authorName?: string; text?: string };
  /** The buyer may delete it: their own message, nothing after it yet. */
  deletable?: true;
  /** The version it was written or made on; only with several versions. */
  version?: QuoteVersionName;
}

export interface QuoteThread {
  entries: QuoteThreadEntry[];
  /** Entries with text: what the button counts. */
  messageCount: number;
}
