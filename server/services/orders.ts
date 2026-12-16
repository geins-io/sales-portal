import type {
  CartItemType as SdkCartItemType,
  OrderSummaryType,
} from '@geins/types';
import { OrderError } from '@geins/core';
import type { H3Event } from 'h3';
import type {
  OrderDetailItem,
  OrderDetailType,
  OrderListItem,
  OrderListPage,
  RepOrderForContact,
} from '#shared/types/commerce';
import type { ListOrdersInput } from '../schemas/api-input';
import {
  getTenantSDK,
  buildRequestContext,
  getRequestChannelVariables,
} from './_sdk';
import { loadQuery } from './graphql/loader';
import { unwrapGraphQL } from './graphql/unwrap';
import { getCompany } from './company';
import type { ConfigurableCandidate } from './configurator';
import { configurableCheck } from './configurator';
import { lineConfiguration } from './line-configuration';
import { amountWriter } from './amount';
import { getCatalogueProducts } from './products';
import { getSalesRep } from './sales-rep';
import { salesRepClaimsOf } from '../utils/sales-rep';

/**
 * Puts each row's configurable flag and its configuration, as the buyer reads
 * it, on the row. The product's type is for the configurable check and goes
 * no further.
 */
export function toOrderDetail(
  order: OrderSummaryType,
  isConfigurable: (product: ConfigurableCandidate) => boolean,
): OrderDetailType {
  const { cart, sales: _sales, ...summary } = order;
  const toRow = (row: SdkCartItemType): OrderDetailItem => {
    if (!row) return row;
    const { configurationId: _id, configuration, ...item } = row;
    const detail: OrderDetailItem = configuration
      ? { ...item, configuration: lineConfiguration(configuration) }
      : item;
    if (!item.product) return detail;
    const { type, ...product } = item.product;
    const configurable =
      product.productId != null &&
      isConfigurable({
        productId: String(product.productId),
        type: type ?? null,
      });
    return {
      ...detail,
      product: configurable ? { ...product, configurable: true } : product,
    };
  };
  // A cart or its rows the SDK answered null for stay null.
  return {
    ...summary,
    cart: cart && { ...cart, items: cart.items && cart.items.map(toRow) },
  };
}

/**
 * The rep who placed the order for a contact person: the order names a rep,
 * came from no quotation (a rep's quotation is placed by the buyer who
 * accepts it), and has a customer, which is 0 when the rep named no contact.
 */
export function repOrderForContact(
  order: OrderSummaryType,
): Omit<RepOrderForContact, 'contact'> | null {
  const rep = order.sales?.repName?.trim();
  const { customerId } = order;
  if (!rep || order.quotationNumber || !customerId || customerId === '0') {
    return null;
  }
  return { rep, organisation: order.sales?.organizationName?.trim() || null };
}

/** The contact's name, from the company's buyer that is the order's customer. */
async function contactName(
  customerId: string,
  event: H3Event,
): Promise<string | null> {
  const company = await getCompany(event).catch(() => null);
  const buyer = company?.buyers?.find(
    (candidate) => String(candidate.internalId) === customerId,
  );
  if (!buyer) return null;
  return [buyer.firstName, buyer.lastName].join(' ').trim() || null;
}

export async function getOrder(
  args: { publicOrderId: string; checkoutMarketId?: string },
  event: H3Event,
): Promise<OrderDetailType | undefined> {
  const { oms } = await getTenantSDK(event);
  const requestContext = buildRequestContext(event);
  const order = await wrapServiceCall(
    () => oms.order.get(args, requestContext),
    'order',
    OrderError,
  );
  if (!order) return undefined;
  const placed = repOrderForContact(order);
  const [detail, contact] = await Promise.all([
    inPageLanguage(
      toOrderDetail(order, configurableCheck(event)),
      event,
      requestContext?.userToken,
    ),
    placed ? contactName(String(order.customerId), event) : null,
  ]);
  return placed ? { ...detail, repOrder: { ...placed, contact } } : detail;
}

/**
 * Each row's product name, alias, link and images in the language of the
 * page. The order carries them only in the language it was placed in; in any
 * other its alias is empty and its images null. A product the catalogue no
 * longer has keeps what the order carries.
 */
async function inPageLanguage(
  order: OrderDetailType,
  event: H3Event,
  userToken: string | undefined,
): Promise<OrderDetailType> {
  const cart = order.cart;
  const items = cart?.items;
  if (!cart || !items) return order;
  // Typed as a string by the SDK; Geins answers the number.
  const idOf = (row: OrderDetailItem | null | undefined) =>
    Number(row?.product?.productId ?? NaN);
  const productIds = [...new Set(items.map(idOf).filter(Number.isInteger))];
  if (!productIds.length) return order;
  const catalogue = await getCatalogueProducts(productIds, event, userToken);

  return {
    ...order,
    cart: {
      ...cart,
      items: items.map((row) => {
        const found = catalogue.get(idOf(row));
        const product = row?.product;
        if (!found || !product) return row;
        const images = (found.productImages ?? []).flatMap((image) =>
          image?.fileName
            ? [{ fileName: image.fileName, url: image.url ?? null }]
            : [],
        );
        return {
          ...row,
          product: {
            ...product,
            ...(found.name && { name: found.name }),
            ...(found.alias && { alias: found.alias }),
            ...(found.canonicalUrl && { canonicalUrl: found.canonicalUrl }),
            ...(images.length && { productImages: images }),
          },
        };
      }),
    },
  };
}

/**
 * The public id of an order known by its number, which is all a quotation
 * knows of the order it became. Geins answers null alike for an order not
 * readable yet, one of another company and one that does not exist.
 */
export async function findOrderPublicId(
  orderNumber: number,
  event: H3Event,
): Promise<string | undefined> {
  const sdk = await getTenantSDK(event);
  const requestContext = buildRequestContext(event);
  const result = await wrapServiceCall(
    () =>
      sdk.core.graphql.query({
        queryAsString: loadQuery('orders/order-public-id.graphql'),
        variables: {
          orderId: orderNumber,
          ...getRequestChannelVariables(sdk, event),
        },
        userToken: requestContext?.userToken,
      }),
    'order',
    OrderError,
  );
  const order = unwrapGraphQL(result) as { publicId?: string } | null;
  return order?.publicId || undefined;
}

/** The order by its number, read as the portal reads every order. */
export async function getOrderByNumber(
  orderNumber: number,
  event: H3Event,
): Promise<OrderDetailType | undefined> {
  const publicOrderId = await findOrderPublicId(orderNumber, event);
  return publicOrderId ? getOrder({ publicOrderId }, event) : undefined;
}

/** The order's total written as the order page writes it, from the numbers. */
function withTotalWritten(order: OrderListItem, locale: string): OrderListItem {
  const total = order.orderTotal;
  if (!total) return order;
  const amount = amountWriter(order.currency, locale);
  return {
    ...order,
    orderTotal: {
      ...total,
      sellingPriceIncVatFormatted: amount(
        total.sellingPriceIncVat,
        total.sellingPriceIncVatFormatted,
      ),
      sellingPriceExVatFormatted: amount(
        total.sellingPriceExVat,
        total.sellingPriceExVatFormatted,
      ),
    },
  };
}

/** A row of the order list as Geins answers it. */
interface RawOrderListRow extends OrderListItem {
  quotationNumber?: string | null;
  sales?: { repName?: string | null } | null;
}

/** A page of orders as Geins answers it. */
interface RawOrderPage {
  count?: number | null;
  orders?: RawOrderListRow[] | null;
}

/**
 * Reads a page of orders together with the company buyer roster, and puts
 * on each order who placed it and its written total.
 */
async function readOrderPage(
  queryFile: string,
  variables: Record<string, unknown>,
  event: H3Event,
  requestContext: ReturnType<typeof buildRequestContext>,
): Promise<OrderListPage> {
  const sdk = await getTenantSDK(event);
  const channel = getRequestChannelVariables(sdk, event);
  const [orderResult, company] = await Promise.all([
    wrapServiceCall(
      () =>
        sdk.core.graphql.query({
          queryAsString: loadQuery(queryFile),
          variables: { ...variables, ...channel },
          userToken: requestContext?.userToken,
        }),
      'order',
      OrderError,
    ),
    getCompany(event).catch(() => null),
  ]);
  // Each query asks for one root, so one key comes back.
  const page = unwrapGraphQL(orderResult) as RawOrderPage | null;
  // The order's numeric customerId matches CompanyBuyer.internalId, which is
  // per order and reliable; customerEmail is the fallback for orders from
  // before customerId. An unresolved row stays null so the table shows a dash,
  // never the billing contact, who did not necessarily place the order.
  const nameByInternalId = new Map<string, string>();
  const nameByEmail = new Map<string, string>();
  for (const buyer of company?.buyers ?? []) {
    const name = [buyer.firstName, buyer.lastName]
      .filter(Boolean)
      .join(' ')
      .trim();
    if (!name) continue;
    if (buyer.internalId) nameByInternalId.set(String(buyer.internalId), name);
    if (buyer.id) nameByEmail.set(buyer.id.toLowerCase(), name);
  }
  const orders = (page?.orders ?? []).map((raw) => {
    const { quotationNumber, sales, ...order } = raw;
    // A rep placed the order when it carries the rep and no quotation; an
    // order from a rep's quotation was placed by the buyer who accepted it.
    const repName = !quotationNumber ? sales?.repName?.trim() : undefined;
    const internalId =
      order.customerId !== undefined && order.customerId !== null
        ? String(order.customerId)
        : null;
    const email = order.customerEmail?.toLowerCase();
    const placedBy =
      repName ||
      (internalId && nameByInternalId.get(internalId)) ||
      (email && nameByEmail.get(email)) ||
      null;
    return { ...withTotalWritten(order, channel.languageId), placedBy };
  });
  return { orders, total: page?.count ?? 0 };
}

/** A row of `salesRepOrders` as Geins answers it. */
interface RawSalesRepOrder {
  id?: number | null;
  publicId?: string | null;
  createdAt?: string | null;
  status: string;
  currency?: string | null;
  sumExVat?: number | null;
  sumIncVat?: number | null;
}

/** A page of `salesRepQuotations` as the finalized-quotations read selects it. */
interface RawFinalizedQuotationPage {
  count?: number | null;
  quotationCarts?: Array<{
    quotation?: {
      orderId?: string | null;
      customer?: { firstName?: string | null; lastName?: string | null } | null;
    } | null;
  } | null> | null;
}

const FINALIZED_QUOTATIONS_PAGE = 100;

/**
 * The buyer's name by the id of the order each of the rep's finalized
 * quotations became, read page by page; an empty name for a buyer the
 * quotation does not name.
 */
async function readBuyersOfFinalizedQuotations(
  sdk: Awaited<ReturnType<typeof getTenantSDK>>,
  token: string,
  companyId: string,
): Promise<Map<string, string>> {
  const buyerByOrderId = new Map<string, string>();
  for (let skip = 0; ; skip += FINALIZED_QUOTATIONS_PAGE) {
    const result = await wrapServiceCall(
      () =>
        sdk.core.graphql.query({
          queryAsString: loadQuery(
            'sales-rep/sales-rep-finalized-quotations.graphql',
          ),
          variables: { companyId, skip, take: FINALIZED_QUOTATIONS_PAGE },
          userToken: token,
        }),
      'quotes',
    );
    const page = unwrapGraphQL(result) as RawFinalizedQuotationPage | null;
    const carts = page?.quotationCarts ?? [];
    for (const cart of carts) {
      const quotation = cart?.quotation;
      if (!quotation?.orderId) continue;
      const { firstName, lastName } = quotation.customer ?? {};
      buyerByOrderId.set(
        quotation.orderId,
        [firstName, lastName].join(' ').trim(),
      );
    }
    if (!carts.length || skip + carts.length >= (page?.count ?? 0)) {
      return buyerByOrderId;
    }
  }
}

/**
 * One page of the orders the rep placed for the company of the customer
 * session `token`, in the list's shape, with `search` only those whose order
 * number matches. A row the buyer placed from the rep's quotation names the
 * buyer; every other row names the rep.
 */
export async function listSalesRepOrders(
  event: H3Event,
  session: { token: string; companyId: string },
  page: { skip: number; take: number; search?: string },
): Promise<OrderListPage> {
  const { token, companyId } = session;
  const sdk = await getTenantSDK(event);
  const { languageId } = getRequestChannelVariables(sdk, event);
  const [result, rep, buyerByOrderId] = await Promise.all([
    // The field takes no channel, language or market arguments.
    wrapServiceCall(
      () =>
        sdk.core.graphql.query({
          queryAsString: loadQuery('sales-rep/sales-rep-orders.graphql'),
          variables: { companyId, ...page },
          userToken: token,
        }),
      'order',
      OrderError,
    ),
    getSalesRep(event, token).catch(() => null),
    // Without it every row names the rep, as before the buyer could be told.
    readBuyersOfFinalizedQuotations(sdk, token, companyId).catch(
      () => new Map<string, string>(),
    ),
  ]);
  const raw = unwrapGraphQL(result) as {
    count?: number | null;
    orders?: RawSalesRepOrder[] | null;
  } | null;
  const repName = rep?.name || null;
  const orders = (raw?.orders ?? []).map((order): OrderListItem => ({
    ...withTotalWritten(
      {
        id: order.id,
        publicId: order.publicId,
        createdAt: order.createdAt,
        status: order.status,
        currency: order.currency,
        orderTotal: {
          sellingPriceIncVat: order.sumIncVat ?? undefined,
          sellingPriceExVat: order.sumExVat ?? undefined,
        },
      },
      languageId,
    ),
    placedBy: buyerByOrderId.has(String(order.id))
      ? buyerByOrderId.get(String(order.id)) || null
      : repName,
  }));
  return { orders, total: raw?.count ?? 0 };
}

/**
 * One page of the order list, newest first as Geins sends it: the company's
 * orders, or with `mine` the buyer's own. A rep in a customer session gets
 * only the orders they placed there, so `mine` means nothing for them.
 */
export function listOrders(
  query: ListOrdersInput,
  event: H3Event,
): Promise<OrderListPage> {
  const requestContext = buildRequestContext(event);
  const token = requestContext?.userToken;
  const companyId = salesRepClaimsOf(token)?.sessionCompanyId;
  if (token && companyId) {
    return listSalesRepOrders(
      event,
      { token, companyId },
      { skip: query.skip, take: query.take, search: query.search },
    );
  }
  return readOrderPage(
    'orders/order-list-page.graphql',
    query,
    event,
    requestContext,
  );
}

/** The start page's newest company orders and how many the company has. */
export function getOrderOverview(event: H3Event): Promise<OrderListPage> {
  return readOrderPage(
    'orders/order-overview.graphql',
    {},
    event,
    buildRequestContext(event),
  );
}
