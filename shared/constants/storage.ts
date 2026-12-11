/**
 * Server-side Storage Key Constants
 *
 * Centralized constants for KV storage keys used throughout the application.
 * These are primarily used for tenant data storage in the server-side KV store.
 */

/**
 * Storage key prefixes for tenant data in KV storage
 */
export const KV_STORAGE_KEYS = {
  /** Prefix for tenant ID mappings (hostname -> tenant ID) */
  TENANT_ID_PREFIX: 'tenant:id:',
  /** Prefix for tenant configuration storage */
  TENANT_CONFIG_PREFIX: 'tenant:config:',
  /** Prefix for webhook delivery deduplication */
  WEBHOOK_PROCESSED_PREFIX: 'webhook:processed:',
} as const;

/**
 * Type for the KV storage keys object
 */
export type KvStorageKeys = typeof KV_STORAGE_KEYS;

/**
 * Cookie name constants used by both server and client
 */
/**
 * LocalStorage key prefixes used by client-side composables
 */
export const LOCAL_STORAGE_KEYS = {
  /** Prefix for per-tenant analytics consent flag */
  ANALYTICS_CONSENT_PREFIX: 'analytics-consent-',
  /** The Geins SDK's saved lists; each identity's under `<key>:<page identity>` */
  SAVED_LISTS: 'geins-lists',
  /** Per-row quantities for saved lists, keyed by list id then product alias; per identity as the lists */
  SAVED_LIST_QUANTITIES: 'saved-list-quantities',
} as const;

/**
 * Cookie name constants used by both server and client
 */
export const COOKIE_NAMES = {
  AUTH_TOKEN: 'auth_token',
  REFRESH_TOKEN: 'refresh_token',
  /** Set at sign-in without "remember me", so every rotation keeps that choice. */
  SESSION_ONLY: 'session_only',
  TENANT_ID: 'tenant_id',
  LOCALE: 'locale',
  MARKET: 'market',
  /** The market id (`DK|DKK`) among the markets that share the URL's alias. */
  MARKET_ID: 'market-id',
  CART_ID: 'cart_id',
  /** Server-only: which signed-in buyer in this browser had which cart. */
  CART_OWNER: 'cart_owner',
  /** Server-only: a rep's customer session token, on top of the rep's own pair. */
  SALES_REP_SESSION: 'sales_rep_session',
  /** Server-only: the company of that session, `id|active|name`, kept as `lost` or `inactive` once it ends. */
  SALES_REP_COMPANY: 'sales_rep_company',
  /** Server-only: a rep who also buys chose to work at its own company since signing in. */
  SALES_REP_OWN: 'sales_rep_own',
  PREVIEW_MODE: 'preview_mode',
  /** Server-only: the Merchant Center preview token, a key to CMS drafts. */
  CMS_PREVIEW_TOKEN: 'cms_preview_token',
  SPOOFED_BY: 'geins-spoofed-by',
  VAT_DISPLAY: 'vat_display',
} as const;
