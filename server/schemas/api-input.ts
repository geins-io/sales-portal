import { z } from 'zod';
import { GeinsPaymentType } from '@geins/types';
import {
  QUOTE_LINE_MAX_QUANTITY,
  QUOTE_LIST_FILTERS,
  QUOTE_LIST_MAX_TAKE,
  QUOTE_LIST_PAGE_SIZE,
  QUOTE_MESSAGE_MAX_LENGTH,
  QUOTE_NAME_MAX_LENGTH,
  QUOTE_REQUEST_MAX_LINES,
  QUOTE_SEARCH_MAX_LENGTH,
} from '#shared/constants/quote';
import { DEFAULT_MENU_DEPTH, type MenuDepth } from '#shared/constants/cms';
import {
  ORDER_LIST_MAX_TAKE,
  ORDER_LIST_PAGE_SIZE,
  ORDER_SEARCH_MAX_LENGTH,
} from '#shared/constants/order';
import type {
  ConfigurationChange,
  CreateConfigurationInput,
  RestoreConfigurationInput,
} from '#shared/types/configurator';

/** `POST /api/sales-rep/session`: the company a rep starts working for. */
export const SalesRepSessionSchema = z.object({
  companyId: z.string().min(1).max(64),
});

export const LoginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
  rememberMe: z.boolean().optional(),
});

export const RegisterSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
  user: z.record(z.string(), z.unknown()).optional(),
});

export const PreviewSchema = z.object({
  loginToken: z.string().min(1),
});

export const NewsletterSubscribeSchema = z.object({
  email: z.email(),
});

export type LoginInput = z.infer<typeof LoginSchema>;
export type RegisterInput = z.infer<typeof RegisterSchema>;
export type PreviewInput = z.infer<typeof PreviewSchema>;
export type NewsletterSubscribeInput = z.infer<
  typeof NewsletterSubscribeSchema
>;

export const CmsPageSchema = z.object({
  alias: z.string().min(1).max(200),
});

/**
 * Page context for a CMS content area, used to resolve the container filters
 * a merchant sets in admin ("show this only on product X").
 *
 * Typed scalars rather than a client-supplied `filters` array: the server owns
 * which Geins filter keys may be sent. `categoryIds` is a comma-separated list
 * because a product belongs to a closure of categories and a filter may sit on
 * any of them; it is capped so a crafted query cannot inflate the upstream
 * request or the cache key.
 */
export const CmsAreaSchema = z.object({
  family: z.string().min(1).max(100),
  areaName: z.string().min(1).max(100),
  productAlias: z.string().min(1).max(200).optional(),
  brandAlias: z.string().min(1).max(200).optional(),
  categoryIds: z
    .string()
    .max(200)
    .regex(/^\d+(,\d+)*$/, 'categoryIds must be a comma-separated list of ids')
    .optional(),
});

/** Upper bound on category ids forwarded as filters, enforced after parsing. */
export const CMS_AREA_MAX_CATEGORY_IDS = 20;

export type CmsPageInput = z.infer<typeof CmsPageSchema>;
export type CmsAreaInput = z.infer<typeof CmsAreaSchema>;

export const CmsMenuSchema = z.object({
  menuLocationId: z.string().min(1).max(100),
  locale: z.string().min(2).max(10).optional(),
  depth: z
    .enum(['3', '4'])
    .optional()
    .transform((depth): MenuDepth => (depth === '4' ? 4 : DEFAULT_MENU_DEPTH)),
});

export type CmsMenuInput = z.infer<typeof CmsMenuSchema>;

/** A positive 32-bit integer, written plainly, as Geins takes its ids. */
const PositiveInt32Param = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .transform(Number)
  .refine((n) => n <= 2147483647);

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------
export const ProductAliasSchema = z.object({
  alias: z.string().min(1).max(200),
});
export type ProductAliasInput = z.infer<typeof ProductAliasSchema>;

/** A product id as a route parameter. */
export const ProductIdSchema = z.object({ productId: PositiveInt32Param });

export const ProductReviewsSchema = z.object({
  alias: z.string().min(1).max(200),
  skip: z.coerce.number().min(0).optional(),
  take: z.coerce.number().min(1).max(50).optional(),
});
export type ProductReviewsInput = z.infer<typeof ProductReviewsSchema>;

export const PostReviewSchema = z.object({
  alias: z.string().min(1).max(200),
  rating: z.number().min(1).max(5),
  author: z.string().min(1).max(100),
  comment: z.string().max(2000).optional(),
});
export type PostReviewInput = z.infer<typeof PostReviewSchema>;

export const MonitorAvailabilitySchema = z.object({
  email: z.string().email(),
  skuId: z.number(),
});
export type MonitorAvailabilityInput = z.infer<
  typeof MonitorAvailabilitySchema
>;

// ---------------------------------------------------------------------------
// Product Lists
// ---------------------------------------------------------------------------
const jsonFilter = z
  .union([
    z.record(z.string(), z.unknown()),
    z
      .string()
      .transform((s) => JSON.parse(s) as Record<string, unknown>)
      .pipe(z.record(z.string(), z.unknown())),
  ])
  .optional();

export const ProductListSchema = z.object({
  skip: z.coerce.number().min(0).optional(),
  take: z.coerce.number().min(1).max(100).optional(),
  categoryAlias: z.string().max(200).optional(),
  brandAlias: z.string().max(200).optional(),
  discountCampaignAlias: z.string().max(200).optional(),
  filter: jsonFilter,
});
export type ProductListInput = z.infer<typeof ProductListSchema>;

export const ListPageSchema = z.object({
  alias: z.string().min(1).max(200),
});
export type ListPageInput = z.infer<typeof ListPageSchema>;

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------
export const SearchProductsSchema = z.object({
  query: z.string().min(1).max(200),
  skip: z.coerce.number().min(0).optional(),
  take: z.coerce.number().min(1).max(50).optional(),
  filter: jsonFilter,
});
export type SearchProductsInput = z.infer<typeof SearchProductsSchema>;

// ---------------------------------------------------------------------------
// Cart
// ---------------------------------------------------------------------------
export const CartIdSchema = z.object({
  cartId: z.string().min(1),
});
export type CartIdInput = z.infer<typeof CartIdSchema>;

export const CartGetSchema = z.object({
  cartId: z.string().min(1).optional(),
});
export type CartGetInput = z.infer<typeof CartGetSchema>;

export const CartAddItemSchema = z.object({
  cartId: z.string().min(1),
  skuId: z.number(),
  quantity: z.number().min(1).max(999),
});
export type CartAddItemInput = z.infer<typeof CartAddItemSchema>;

export const CartUpdateItemSchema = z.object({
  cartId: z.string().min(1),
  itemId: z.string().min(1),
  quantity: z.number().min(0).max(999),
});
export type CartUpdateItemInput = z.infer<typeof CartUpdateItemSchema>;

export const CartDeleteItemSchema = z.object({
  cartId: z.string().min(1),
  itemId: z.string().min(1),
});
export type CartDeleteItemInput = z.infer<typeof CartDeleteItemSchema>;

export const CartPromoCodeSchema = z.object({
  cartId: z.string().min(1),
  promoCode: z.string().min(1).max(50),
});
export type CartPromoCodeInput = z.infer<typeof CartPromoCodeSchema>;

// ---------------------------------------------------------------------------
// Auth — Password Reset
// ---------------------------------------------------------------------------
export const ForgotPasswordSchema = z.object({
  email: z.string().email(),
});
export type ForgotPasswordInput = z.infer<typeof ForgotPasswordSchema>;

export const ResetPasswordSchema = z.object({
  resetKey: z.string().min(1),
  password: z.string().min(8),
});
export type ResetPasswordInput = z.infer<typeof ResetPasswordSchema>;

// ---------------------------------------------------------------------------
// User Profile
// ---------------------------------------------------------------------------
export const UpdateProfileSchema = z.object({
  address: z
    .object({
      firstName: z.string().min(1).max(100).optional(),
      lastName: z.string().min(1).max(100).optional(),
      company: z.string().max(200).optional(),
      phone: z.string().max(50).optional(),
      mobile: z.string().max(50).optional(),
      addressLine1: z.string().max(200).optional(),
      addressLine2: z.string().max(200).optional(),
      zip: z.string().max(20).optional(),
      city: z.string().max(100).optional(),
      country: z.string().max(100).optional(),
    })
    .optional(),
  newsletter: z.boolean().optional(),
});
export type UpdateProfileInput = z.infer<typeof UpdateProfileSchema>;

export const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8),
});
export type ChangePasswordInput = z.infer<typeof ChangePasswordSchema>;

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------
export const OrderIdSchema = z.object({
  id: z.string().min(1),
});
export type OrderIdInput = z.infer<typeof OrderIdSchema>;

/** An order number as Geins takes it. */
export const OrderNumberSchema = z.object({ number: PositiveInt32Param });

// ---------------------------------------------------------------------------
// Checkout
// ---------------------------------------------------------------------------
export const CheckoutAddressSchema = z.object({
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  addressLine1: z.string().min(1).max(200),
  addressLine2: z.string().max(200).optional(),
  addressLine3: z.string().max(200).optional(),
  entryCode: z.string().max(50).optional(),
  careOf: z.string().max(200).optional(),
  city: z.string().min(1).max(100),
  state: z.string().max(100).optional(),
  country: z.string().min(1).max(100),
  zip: z.string().min(1).max(20),
  company: z.string().max(200).optional(),
  mobile: z.string().max(50).optional(),
  phone: z.string().max(50).optional(),
});
export type CheckoutAddressInput = z.infer<typeof CheckoutAddressSchema>;

export const GetCheckoutSchema = z.object({
  cartId: z.string().min(1),
});
export type GetCheckoutInput = z.infer<typeof GetCheckoutSchema>;

export const PlaceOrderSchema = z
  .object({
    cartId: z.string().min(1),
    paymentId: z.number(),
    shippingId: z.number(),
    email: z.string().email(),
    identityNumber: z.string().max(50).optional(),
    message: z.string().max(2000).optional(),
    acceptedConsents: z.array(z.string()).optional(),
    // Company (B2B) checkout requires addressId pointing at a predefined
    // company address; consumer checkout sends the literal address.
    // Exactly one of the two shapes must be present for billing.
    billingAddress: CheckoutAddressSchema.optional(),
    billingAddressId: z.string().min(1).max(50).optional(),
    shippingAddress: CheckoutAddressSchema.optional(),
    shippingAddressId: z.string().min(1).max(50).optional(),
    customerType: z.string().max(50).optional(),
    customerOrderNumber: z.string().trim().max(200).optional(),
    /** A rep's contact person at the customer: the buyer's email. */
    contactId: z.string().email().max(200).optional(),
    goodsLabel: z.string().max(500).optional(),
    desiredDeliveryDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
  .refine((d) => !!d.billingAddress || !!d.billingAddressId, {
    message: 'billingAddress or billingAddressId is required',
    path: ['billingAddress'],
  });
export type PlaceOrderInput = z.infer<typeof PlaceOrderSchema>;

export const ValidateOrderSchema = z.object({
  cartId: z.string().min(1),
  email: z.string().email().optional(),
});
export type ValidateOrderInput = z.infer<typeof ValidateOrderSchema>;

export const CheckoutSummarySchema = z.object({
  orderId: z.string().min(1),
  // Sent to Geins as its `PaymentType`, which rejects anything else at the
  // GraphQL layer; refused here as a 400 instead of forwarded as a 502.
  paymentMethod: z.enum(GeinsPaymentType),
});
export type CheckoutSummaryInput = z.infer<typeof CheckoutSummarySchema>;

export const CheckoutTokenSchema = z.object({
  cartId: z.string().min(1),
});
export type CheckoutTokenInput = z.infer<typeof CheckoutTokenSchema>;

// ---------------------------------------------------------------------------
// Quotes
// ---------------------------------------------------------------------------
export const AcceptQuoteSchema = z.object({
  quoteId: z.string().min(1),
});
export type AcceptQuoteInput = z.infer<typeof AcceptQuoteSchema>;

/** A search on the quotation list, measured after trimming as Geins does. */
const QuoteSearchSchema = z.string().trim().max(QUOTE_SEARCH_MAX_LENGTH);

/** An instant with its offset, as Geins reads `createdFrom`/`createdBefore`. */
const QuoteCreatedSchema = z.iso.datetime({ offset: true });

export const ListQuotesSchema = z
  .object({
    tab: z.enum(QUOTE_LIST_FILTERS).default('all'),
    search: QuoteSearchSchema.optional(),
    createdFrom: QuoteCreatedSchema.optional(),
    createdBefore: QuoteCreatedSchema.optional(),
    skip: z.coerce.number().int().min(0).default(0),
    take: z.coerce
      .number()
      .int()
      .min(1)
      .max(QUOTE_LIST_MAX_TAKE)
      .default(QUOTE_LIST_PAGE_SIZE),
  })
  .refine(
    ({ createdFrom, createdBefore }) =>
      !createdFrom ||
      !createdBefore ||
      Date.parse(createdBefore) > Date.parse(createdFrom),
    { message: 'createdBefore must be after createdFrom' },
  )
  // A blank search is no search.
  .transform(({ search, ...query }): typeof query & { search?: string } =>
    search ? { ...query, search } : query,
  );
export type ListQuotesInput = z.infer<typeof ListQuotesSchema>;

/** One page of the order list: the company's orders, or with `mine` the buyer's. */
export const ListOrdersSchema = z
  .object({
    search: z.string().trim().max(ORDER_SEARCH_MAX_LENGTH).optional(),
    mine: z.stringbool().default(false),
    skip: z.coerce.number().int().min(0).default(0),
    take: z.coerce
      .number()
      .int()
      .min(1)
      .max(ORDER_LIST_MAX_TAKE)
      .default(ORDER_LIST_PAGE_SIZE),
  })
  // A blank search is no search.
  .transform(({ search, ...query }): typeof query & { search?: string } =>
    search ? { ...query, search } : query,
  );
export type ListOrdersInput = z.infer<typeof ListOrdersSchema>;

export const QuoteNamesSchema = z.object({
  search: QuoteSearchSchema.min(1),
});

// No cart id: the request is made from the cart in the buyer's cart cookie.
export const CreateQuoteRequestSchema = z.object({
  name: z.string().trim().min(1).max(QUOTE_NAME_MAX_LENGTH),
});
export type CreateQuoteRequestInput = z.infer<typeof CreateQuoteRequestSchema>;

const QuoteRequestLineSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  skuId: z.number().int().positive(),
  quantity: z.number().int().min(1).max(QUOTE_LINE_MAX_QUANTITY),
  configurationId: z.string().min(1).max(64).optional(),
  message: z.string().max(500).optional(),
});

// `items` is the whole new list of lines; the service checks configured ones.
// Geins refuses an empty list: "A request must keep at least one item."
export const UpdateQuoteRequestSchema = z.object({
  name: z.string().trim().min(1).max(QUOTE_NAME_MAX_LENGTH).optional(),
  items: z
    .array(QuoteRequestLineSchema)
    .min(1)
    .max(QUOTE_REQUEST_MAX_LINES)
    .optional(),
  comment: z.string().max(2000).optional(),
  desiredDeliveryDate: z.iso.date().optional(),
  customerOrderNumber: z.string().trim().max(30).optional(),
  // Geins' own limit, the same as the checkout's goods label.
  goodsLabel: z.string().trim().max(500).optional(),
  // A company buyer's id is their email; only a rep's customer session names one.
  contactId: z.email().max(254).optional(),
});
export type UpdateQuoteRequestInput = z.infer<typeof UpdateQuoteRequestSchema>;

/** A product added to a request draft: its SKU, at the amount on the page. */
export const QuoteDraftLineSchema = z.object({
  skuId: z.number().int().positive(),
  quantity: z.number().int().min(1).max(QUOTE_LINE_MAX_QUANTITY),
});

const QuoteNameSchema = z.string().trim().min(1).max(QUOTE_NAME_MAX_LENGTH);

/** A new request draft with the product in it. */
export const NewQuoteDraftSchema = QuoteDraftLineSchema.extend({
  name: QuoteNameSchema,
});

/**
 * The configuration on screen added to a request draft, or to a new one by its
 * name. The amount is the commit's, never the client's.
 */
export const ConfiguredQuoteAddSchema = z.union([
  z.object({ skuId: z.number().int().positive(), quoteId: z.guid() }),
  z.object({ skuId: z.number().int().positive(), name: QuoteNameSchema }),
]);

// A bare POST, with no body, places the order without a message.
export const FinalizeQuoteSchema = z
  .object({ message: z.string().max(2000).optional() })
  .optional()
  .transform((body) => body ?? {});
export type FinalizeQuoteInput = z.infer<typeof FinalizeQuoteSchema>;

// An accept, a decline or a withdrawal; a bare POST sends no message.
export const QuoteAnswerSchema = z
  .object({ message: z.string().max(QUOTE_MESSAGE_MAX_LENGTH).optional() })
  .optional()
  .transform((body) => body ?? {});
export type QuoteAnswerInput = z.infer<typeof QuoteAnswerSchema>;

// A message in a quotation's thread, counted as it is sent: trimmed.
export const QuoteMessageSchema = z.object({
  message: z.string().trim().min(1).max(QUOTE_MESSAGE_MAX_LENGTH),
  answerRef: z.guid().optional(),
});
export type QuoteMessageInput = z.infer<typeof QuoteMessageSchema>;

export const QuoteIdParamsSchema = z.object({ id: z.guid() });

export const QuoteMessageParamsSchema = QuoteIdParamsSchema.extend({
  messageId: z.guid(),
});

// Saved-list schemas removed — saved lists are entirely client-side
// (SDK ListsSession + localStorage). See `docs/patterns/lists.md`.

// ---------------------------------------------------------------------------
// Inbound URL resolver (404-miss safety net, see server/services/url-resolver.ts)
// ---------------------------------------------------------------------------
export const ResolveUrlSchema = z.object({
  path: z.string().min(1).max(500),
});
export type ResolveUrlInput = z.infer<typeof ResolveUrlSchema>;

// ---------------------------------------------------------------------------
// CMS page-link resolver
// ---------------------------------------------------------------------------
export const CmsPageLinkSchema = z.object({
  tag: z
    .string()
    .regex(/^[a-z][a-z0-9-]*$/)
    .max(50),
});
export type CmsPageLinkInput = z.infer<typeof CmsPageLinkSchema>;

// ---------------------------------------------------------------------------
// Configurator
//
// Annotated with the contract types rather than inferred: the schemas and
// `shared/types/configurator.ts` describe the same wire shape, and the
// annotation is what makes a drift between them a typecheck failure instead of
// a route that quietly accepts something the backend cannot read.
// ---------------------------------------------------------------------------
const configurationQuantity = z.number().int().min(1).max(999);

export const CreateConfigurationSchema: z.ZodType<CreateConfigurationInput> =
  z.object({
    productId: z.string().min(1),
    quantity: configurationQuantity,
  });

const configurationValue = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
]);

const ConfigurationChangeSchema: z.ZodType<ConfigurationChange> =
  z.discriminatedUnion('type', [
    z.object({
      type: z.literal('variable'),
      variableId: z.string().min(1),
      value: configurationValue,
    }),
    z.object({
      type: z.literal('option'),
      optionId: z.string().min(1),
      instanceId: z.string().min(1),
      selected: z.boolean(),
      quantity: configurationQuantity.optional(),
      lock: z.enum(['none', 'lock', 'unlock']),
    }),
    z.object({
      type: z.literal('quantity'),
      quantity: configurationQuantity,
    }),
  ]);

// The cap is the batch a UI can produce in one interaction with room to spare,
// not a contract figure: a larger batch is a client bug, and the engine
// evaluates the whole batch before it writes anything.
export const ConfigurationChangesSchema = z.object({
  changes: z.array(ConfigurationChangeSchema).min(1).max(100),
});
export type ConfigurationChangesInput = z.infer<
  typeof ConfigurationChangesSchema
>;

/** The committed id is the route's; the body names the cart and the line. */
export const ConfiguredCartItemSchema = z.object({
  cartId: z.string().min(1),
  skuId: z.number().int(),
  quantity: configurationQuantity,
});

/** A configured cart line, named by its cart and its own id. */
export const CartLineRefSchema = z.object({
  cartId: z.string().min(1),
  itemId: z.string().min(1),
});

/** An order row by its order's public id and its position in the order's rows. */
export const ReplayOrderLineSchema = z.object({
  productId: z.string().min(1),
  publicOrderId: z.guid(),
  row: z.number().int().min(0),
});

/**
 * A configured line of a quotation draft, by the draft's id and its own, on
 * the page of the product named: to open the line, and to save onto it.
 */
export const QuoteLineOfProductSchema = z.object({
  productId: z.string().min(1),
  quoteId: z.guid(),
  lineId: z.string().min(1).max(64),
});

// A document holds a few hundred nodes at most; the cap is room to spare.
const RESTORE_NODES = 500;

/** The choices of an expired session, for a new one at the quantity it held. */
export const RestoreConfigurationSchema: z.ZodType<RestoreConfigurationInput> =
  z.object({
    productId: z.string().min(1),
    quantity: configurationQuantity,
    variables: z
      .array(z.object({ id: z.string().min(1), value: configurationValue }))
      .max(RESTORE_NODES),
    options: z
      .array(
        z.object({
          id: z.string().min(1),
          // Not min(1): a document maps a missing instanceId to '', and that
          // row should fall back to the defaults, not fail the restore.
          instanceId: z.string(),
          // What the row holds, not what a buyer types: material parts come
          // in fractions (0.54 m), and 0 is how a buyer declines an extra.
          quantity: z.number().min(0),
        }),
      )
      .max(RESTORE_NODES),
  });
