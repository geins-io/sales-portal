import type {
  BrandType,
  CartItemType as SdkCartItemType,
  CartType as SdkCartType,
  GeinsProductImageTypeType,
  OrderSummaryType,
  PriceType,
  ProductType,
  StockType,
  SkuType,
  MetadataType,
  VariantGroupType,
  VariantType,
  GeinsProductTextsTypeType,
  GeinsVariantAttributeTypeType,
  GeinsVariantDimensionTypeType,
} from '@geins/types';
import type { CategoryAncestor } from '../utils/breadcrumb-trail';
import type { ConfigurationValue } from './configurator';

export type {
  ProductType,
  PriceType,
  StockType,
  SkuType,
  CurrencyType,
  BrandType,
  CategoryType,
  VariantType,
  VariantGroupType,
  AttributeType,
  BreadcrumbType,
  MetadataType,
  RatingType,
  LowestPriceType,
} from '@geins/types';

/**
 * A product image as the portal's queries select it. The SDK's own
 * `ProductImageType` makes `fileName` optional and `isPrimary` required; the
 * schema type has the nullability the API sends (`url` is null outside the
 * asset library).
 */
export interface ProductImageType extends Pick<
  GeinsProductImageTypeType,
  'fileName' | 'url'
> {
  /** No query selects it today. */
  isPrimary?: boolean;
  /** No query selects it today. */
  altText?: string | null;
}

/**
 * Parameter group as returned by the GraphQL API.
 * NOTE: The SDK's ParameterGroupType uses `groupName` but the actual
 * GraphQL schema returns `name`. This local type matches the real response.
 */
export interface ParameterGroupType {
  name: string;
  parameterGroupId: number;
  parameters: {
    name?: string;
    label?: string;
    description?: string;
    value?: string;
    show: boolean;
    identifier?: string;
  }[];
}

/** Stock availability state — derived from StockType fields */
export type StockStatus =
  'in-stock' | 'low-stock' | 'out-of-stock' | 'on-demand';

/**
 * Derive stock status from StockType.
 * Geins stock field mapping
 */
export function getStockStatus(
  stock: { totalStock: number; inStock: number; static: number },
  threshold = 5,
): StockStatus {
  if (stock.totalStock === 0 && stock.static > 0) return 'on-demand';
  if (stock.totalStock === 0) return 'out-of-stock';
  if (stock.totalStock <= threshold) return 'low-stock';
  return 'in-stock';
}

/**
 * Format a raw price number using Intl.NumberFormat.
 * Fallback when API-formatted strings are missing.
 */
export function formatPrice(
  value: number,
  currencyCode = 'SEK',
  locale = 'sv-SE',
): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: currencyCode,
  }).format(value);
}

// ---------------------------------------------------------------------------
// Cart types (re-exported from SDK, a line extended with its configuration)
// ---------------------------------------------------------------------------
export type {
  CartItemInputType,
  CartItemProductType,
  CartSummaryType,
} from '@geins/types';

export interface CartLineConfigurationRow {
  label: string;
  value: string;
}

/** A chosen option as it was committed. */
export interface LineConfigurationOption {
  name: string;
  quantity?: number;
  /** One of the option, net of its own discount. */
  unitPrice?: PriceType;
}

export interface LineConfigurationGroup {
  id: string;
  name: string;
  sortIndex: number | null;
  options: LineConfigurationOption[];
  optionGroups: LineConfigurationGroup[];
}

export interface LineConfigurationVariable {
  id: string;
  name: string;
  sortIndex: number | null;
  value: ConfigurationValue;
  unit?: string;
  decimals?: number;
}

/** A section as it was committed: only what the buyer saw and chose. */
export interface LineConfigurationSection {
  name: string;
  sortIndex: number | null;
  variables: LineConfigurationVariable[];
  optionGroups: LineConfigurationGroup[];
  sections: LineConfigurationSection[];
}

/** What a configured line was committed with, as the buyer reads it. */
export interface LineConfigurationSummary {
  summary: CartLineConfigurationRow[];
  /** Absent on a configuration committed before its structure was recorded. */
  sections?: LineConfigurationSection[];
}

/** What a configured line was committed with, as the cart carries it. */
export interface CartLineConfiguration extends LineConfigurationSummary {
  configurationId: string;
}

/** The SDK's line, its configuration fields read into one. */
export type CartItemType = Omit<
  SdkCartItemType,
  'configurationId' | 'configuration'
> & {
  configuration?: CartLineConfiguration;
};

export type CartType = Omit<SdkCartType, 'items'> & { items: CartItemType[] };

// ---------------------------------------------------------------------------
// Discount & lowest-price types (from enriched pricing GraphQL fragments)
// ---------------------------------------------------------------------------
export type ProductDiscountType =
  'NONE' | 'SALE_PRICE' | 'PRICE_CAMPAIGN' | 'PRICE_LIST' | 'EXTERNAL';

export interface LowestPriceInfo {
  lowestPriceIncVat: number;
  lowestPriceIncVatFormatted?: string;
  lowestPriceExVat: number;
  lowestPriceExVatFormatted?: string;
  comparisonPriceIncVat: number;
  comparisonPriceIncVatFormatted?: string;
  comparisonPriceExVat: number;
  comparisonPriceExVatFormatted?: string;
  isDiscounted: boolean;
  discountPercentage: number;
}

// ---------------------------------------------------------------------------
// Campaign types & utilities
// ---------------------------------------------------------------------------

/** Minimal campaign shape shared across product, cart item, and cart-level campaigns */
export interface CampaignInfo {
  name: string;
  hideTitle: boolean;
}

/** Filter campaigns to only those with visible titles */
export function filterVisibleCampaigns<T extends { hideTitle?: boolean }>(
  campaigns: T[],
): T[] {
  return campaigns.filter((c) => !c.hideTitle);
}

// ---------------------------------------------------------------------------
// Per-locale alternate URL (from the GraphQL `alternativeUrls` selection)
// ---------------------------------------------------------------------------
/**
 * Cross-language URL for an entity, as returned by the GraphQL
 * `alternativeUrls` field (GeinsAlternativeUrlTypeType).
 *
 * NOTE: this is intentionally NOT the SDK's hand-written
 * `AlternativeUrlType` from @geins/types/dist/pim (which is the narrower
 * `{ url, type }` shape and does NOT match the GraphQL response). The array
 * can be empty/absent and individual entries may be null, so consumers must
 * null-guard.
 */
export interface LocaleAlternateUrl {
  language: string;
  culture: string;
  country?: string | null;
  url: string;
  channelId: string;
}

// ---------------------------------------------------------------------------
// List Product (subset of ProductType returned by product-list queries)
// ---------------------------------------------------------------------------
export interface ListProduct {
  productId: number;
  name: string;
  alias: string;
  canonicalUrl: string;
  articleNumber: string;
  brand: { name: string };
  primaryCategory: { name: string };
  unitPrice: PriceType;
  productImages: ProductImageType[];
  totalStock: StockType;
  skus: SkuType[];
  discountCampaigns: { name: string; hideTitle: boolean }[];
  lowestPrice?: LowestPriceInfo;
  discountType?: ProductDiscountType;
  alternativeUrls?: LocaleAlternateUrl[];
  /**
   * Set when the product is configured through the CPQ service. The portal-side
   * name is ours and stays stable whatever the API calls the field.
   */
  configurable?: boolean;
}

// ---------------------------------------------------------------------------
// Detail Product (ProductType with enriched pricing fields from GraphQL)
// ---------------------------------------------------------------------------
/**
 * The brand fields `products/product.graphql` actually selects. The SDK's
 * `BrandType` stops at brandId/name/logoUrl; the query also asks for `alias`
 * and `canonicalUrl`, and the alias is what a CMS container's Brand filter
 * matches on.
 */
export interface DetailBrand extends BrandType {
  alias?: string;
  canonicalUrl?: string;
}

/**
 * The SDK's hand-written type makes these non-null strings; the schema allows
 * null and `adminText` relies on it.
 */
export type ProductTextsType = GeinsProductTextsTypeType;

/**
 * One `variantDimensions` row: the query returns a row per (dimension, value)
 * pair, not the SDK's `{ dimensionName, values }`.
 */
export type VariantDimensionRow = Pick<
  GeinsVariantDimensionTypeType,
  'dimension' | 'value' | 'level' | 'label'
>;

/**
 * A node of `variantGroup.variants` as the GraphQL query returns it: a tree one
 * level per variant dimension, top dimension first. The node carrying `alias`
 * is the variant's product (`level` 1); below it hang its SKUs (`level` 0,
 * dimension "DefaultSku"). With one dimension the top node is the product node.
 */
export interface VariantNode {
  alias?: string | null;
  dimension?: string | null;
  value?: string | null;
  label?: string | null;
  level?: number | null;
  productId?: number | null;
  skuId?: number | null;
  stock?: StockType | null;
  attributes?: GeinsVariantAttributeTypeType[] | null;
  variants?: VariantNode[] | null;
}

/**
 * A row of `ProductType.assets` as `products/product.graphql` selects it. The
 * SDK types have no `assets`. Images and files share the list; `linkType`
 * tells them apart. `description` carries one entry per language that has
 * text, so the account's default language can be missing from it.
 */
export interface ProductAsset {
  id: string;
  name: string;
  url: string;
  linkType: string;
  sizeBytes: number;
  description?: { language: string; value: string }[] | null;
}

/**
 * Extends the SDK ProductType with fields that come from our enriched
 * GraphQL product queries (discount campaigns, discount type, lowest price).
 * The SDK types use different shapes (e.g. DiscountType enum vs string,
 * LowestPriceType vs LowestPriceInfo) so we augment rather than re-export.
 */
export interface DetailProduct extends Omit<
  ProductType,
  | 'discountType'
  | 'lowestPrice'
  | 'parameterGroups'
  | 'alternativeUrls'
  | 'brand'
  | 'variantGroup'
  | 'variantDimensions'
  | 'texts'
  | 'productImages'
> {
  productImages?: ProductImageType[];
  brand?: DetailBrand;
  texts?: ProductTextsType;
  variantDimensions?: VariantDimensionRow[];
  variantGroup?: Omit<VariantGroupType, 'variants'> & {
    variants: (VariantType & VariantNode)[];
  };
  parameterGroups?: ParameterGroupType[];
  discountCampaigns?: { name: string; hideTitle: boolean }[];
  lowestPrice?: LowestPriceInfo;
  discountType?: ProductDiscountType;
  // Overrides the inherited narrow SDK `alternativeUrls` shape with the
  // actual GraphQL response shape (channelId/country/culture/language/url).
  alternativeUrls?: LocaleAlternateUrl[];
  /**
   * Set when the product is configured through the CPQ service. The portal-side
   * name is ours and stays stable whatever the API calls the field.
   */
  configurable?: boolean;
  /**
   * Ancestor categories of the product's PRIMARY category, root first, walked
   * server-side in `/api/products/[alias]` out of the category closure the Geins
   * response carries. Empty when the primary category is top-level, or when the
   * chain could not be resolved in full — see `ancestorsFromCategories`.
   */
  ancestors?: CategoryAncestor[];
  /**
   * Ids of every category the product is assigned to, ancestors included, from
   * the closure the Geins response carries. Only the ids are forwarded — the
   * closure itself is dropped in `/api/products/[alias]` for payload size — and
   * they exist for the CMS content area's Category filters.
   */
  categoryIds?: number[];
  /** Images and files linked to the product; empty on accounts without them. */
  assets?: ProductAsset[];
}

// ---------------------------------------------------------------------------
// Filter types (from ListFilters GraphQL fragment)
// ---------------------------------------------------------------------------
export interface FilterFacet {
  filterId: string;
  group: string;
  label: string;
  type: string;
  values: FilterValue[];
}

export interface FilterValue {
  _id: string;
  count: number;
  facetId: string;
  parentId: string | null;
  // Geins returns null here for facets it has no localized label for (e.g. the
  // `ParameterValue` facet), so consumers must guard before calling string
  // methods on it.
  label: string | null;
  order: number;
  hidden: boolean;
}

// ---------------------------------------------------------------------------
// Page info (from ListInfo GraphQL fragment — for category/brand page headers)
// ---------------------------------------------------------------------------
export interface ListPageInfo {
  alias: string;
  canonicalUrl: string;
  primaryImage: string;
  name: string;
  /** The categoryId; `/api/product-lists/category/[alias]` relies on that. */
  id: number;
  primaryDescription: string;
  secondaryDescription: string;
  hideTitle: boolean;
  hideDescription: boolean;
  logo: string;
  meta: MetadataType;
  subCategories?: { name: string; alias: string; canonicalUrl: string }[];
  alternativeUrls?: LocaleAlternateUrl[];
  /** Ancestor categories, root first. See `DetailProduct.ancestors`. */
  ancestors?: CategoryAncestor[];
}

// ---------------------------------------------------------------------------
// Review types
// ---------------------------------------------------------------------------
export interface ProductReview {
  rating: number;
  comment: string;
  reviewDate: string;
  author: string;
}

export interface ReviewsResponse {
  count: number;
  reviews: ProductReview[];
  averageRating: number;
}

// ---------------------------------------------------------------------------
// Product list response
// ---------------------------------------------------------------------------
export interface ProductListResponse {
  products: ListProduct[];
  count: number;
}

export interface ProductFiltersResponse {
  count: number;
  filters: { facets: FilterFacet[] };
}

// ---------------------------------------------------------------------------
// Checkout payment terms (extended — not yet available in SDK types)
// ---------------------------------------------------------------------------
export interface CheckoutPaymentTerms {
  name: string;
  description?: string;
  days?: number;
}

// ---------------------------------------------------------------------------
// Order list item (subset of OrderSummaryType for list views)
// ---------------------------------------------------------------------------
export interface OrderListItem {
  id?: number | null;
  publicId?: string | null;
  status: string;
  createdAt?: string | null;
  customerId?: number | null;
  customerEmail?: string | null;
  /** The currency code, e.g. "SEK". */
  currency?: string | null;
  placedBy?: string | null;
  orderTotal?: {
    sellingPriceIncVat?: number;
    sellingPriceIncVatFormatted?: string;
    sellingPriceExVat?: number;
    sellingPriceExVatFormatted?: string;
  } | null;
}

/** One page of the order list, or the start page's newest orders. */
export interface OrderListPage {
  orders: OrderListItem[];
  /** Every order the read covers, not only the page's. */
  total: number;
}

// ---------------------------------------------------------------------------
// Order detail (the SDK's order, a row extended with its configuration)
// ---------------------------------------------------------------------------
export type OrderDetailItem = Omit<
  SdkCartItemType,
  'product' | 'configurationId' | 'configuration'
> & {
  product?: Omit<
    NonNullable<SdkCartItemType['product']>,
    'type' | 'productImages'
  > & {
    productImages: ProductImageType[];
    configurable?: true;
  };
  configuration?: LineConfigurationSummary;
};

/** A rep's order for a contact person: who placed it, and for whom. */
export interface RepOrderForContact {
  rep: string;
  organisation: string | null;
  /** Null when the company's buyer list does not have the contact. */
  contact: string | null;
}

/** The order's attribution reaches the page only as `repOrder`. */
export type OrderDetailType = Omit<OrderSummaryType, 'cart' | 'sales'> & {
  cart?: Omit<SdkCartType, 'items'> & { items: OrderDetailItem[] };
  repOrder?: RepOrderForContact;
};

// ---------------------------------------------------------------------------
// Purchased product (aggregated from order history)
// ---------------------------------------------------------------------------
/** What every purchased-product reader shows of a product. */
interface PurchasedProductBase {
  name: string;
  articleNumber: string;
  alias?: string | null;
  imageFileName?: string | null;
  imageUrl?: string | null;
  priceExVat?: number;
  priceExVatFormatted?: string;
  priceIncVat?: number;
  priceIncVatFormatted?: string;
}

/** A row of "Köpta produkter". */
export interface PurchasedProduct extends PurchasedProductBase {
  totalQuantity: number;
  latestOrderDate: string;
  latestOrderId: string;
  latestOrderPublicId: string | null;
  latestBuyerName: string;
}

/** A start-page card of a purchased product. */
export interface PurchasedProductCard extends PurchasedProductBase {
  /** The sku of the latest order line, which the card adds to the cart. */
  skuId?: number;
  /** The product's SKUs in the catalogue, not only the ones bought. */
  skuCount?: number;
  /** Set when the product is configured through the CPQ service. */
  configurable?: boolean;
}

/** The start page's purchased products: the newest few, the count of all, the most bought. */
export interface PurchasedProductsOverview {
  products: PurchasedProductCard[];
  total: number;
  mostPurchasedName: string | null;
}

/** The company's newest order holding a product, as the product page shows it. */
export interface LatestProductOrder {
  id: string;
  publicId: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Checkout & Order types (re-exported from SDK)
// ---------------------------------------------------------------------------
export type {
  CheckoutType,
  CheckoutInputType,
  AddressInputType,
  CreateOrderOptions,
  CreateOrderResponseType,
  ValidateOrderCreationResponseType,
  CheckoutSummaryType,
  CheckoutSummaryOrderType,
  CheckoutSummaryOrderRowType,
  CheckoutSummaryOrderTotalType,
  CheckoutSummaryPriceType,
  ConsentType,
  PaymentOptionType,
  ShippingOptionType,
  OrderSummaryType,
  AddressType,
  GetCheckoutOptions,
} from '@geins/types';
export { PaymentOptionCheckoutType } from '@geins/types';
