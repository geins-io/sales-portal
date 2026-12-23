import { ServerResponse } from 'node:http';
import { isDeepStrictEqual } from 'node:util';
import * as Sentry from '@sentry/nuxt';
import type { H3Event } from 'h3';
import { LRUCache } from 'lru-cache';
import type { FeatureAccess, TenantConfig } from '#shared/types/tenant-config';
import { CMS_SLOTS } from '#shared/types/cms-slots';
import { CMS_MENUS } from '#shared/constants/cms';
import type {
  StoreSettings,
  FeatureAccessInput,
  FeatureConfig,
} from '../schemas/store-settings';
import { StoreSettingsSchema } from '../schemas/store-settings';
import { deriveThemeColors } from './theme';
import { coerceToOklch } from './color-coercion';
import {
  STOREFRONT_SETTINGS_DEFAULTS,
  mergeStorefrontSettings,
} from './storefront-settings-defaults';
import { KV_STORAGE_KEYS } from '#shared/constants/storage';
import { normalizeListDefaultSort } from '#shared/utils/filters';
import { navBarAlignment } from '#shared/utils/menu';
import { logger } from './logger';
import { isDevMode } from './dev-mode';
import { TENANT_LOOKUP_TIMEOUT_MS } from './outbound-timeouts';
import { canonicalHostname } from './hostname';
import { createSingleFlight } from './single-flight';
import { clearSdkCache } from '../services/_sdk';
import {
  createDefaultTheme,
  generateTenantCss,
  generateThemeHash,
} from './tenant-css';

/**
 * Default CMS slot + menu mapping using Geins's out-of-box admin family and
 * areaName values. Applied when a tenant's StoreSettings does not define
 * `cms` explicitly, so every Geins tenant works without per-tenant config.
 *
 * A tenant CAN override by setting `cms` on its StoreSettings. Verified
 * against pinchtab + Geins admin (see MEMORY: Portal (Customer logged in),
 * Frontpage, Productlist, Product, main/footer/info-pages).
 */
export const DEFAULT_CMS_CONFIG: NonNullable<TenantConfig['cms']> = {
  slots: {
    [CMS_SLOTS.PORTAL_HERO]: {
      family: 'Portal (Customer logged in)',
      areaName: 'Above Content',
    },
    [CMS_SLOTS.FRONTPAGE_CONTENT]: {
      family: 'Frontpage',
      areaName: 'Content',
    },
    [CMS_SLOTS.PRODUCT_LIST_TOP]: {
      family: 'Productlist',
      areaName: 'Above List',
    },
    [CMS_SLOTS.PRODUCT_LIST_BOTTOM]: {
      family: 'Productlist',
      areaName: 'Below List',
    },
    [CMS_SLOTS.PRODUCT_DETAIL]: {
      family: 'Product',
      areaName: 'Below Details',
    },
  },
  menus: {
    [CMS_MENUS.HEADER_MAIN]: { menuLocationId: 'main' },
    // The three footer columns share one dash-numbered convention:
    // footer-1, footer-2, footer-3. The legacy single 'footer' location is
    // empty on configured tenants, so column 1 reads footer-1 like its
    // siblings. A tenant can still point this key elsewhere via its cms config.
    [CMS_MENUS.FOOTER]: { menuLocationId: 'footer-1' },
    [CMS_MENUS.FOOTER_2]: { menuLocationId: 'footer-2' },
    [CMS_MENUS.FOOTER_3]: { menuLocationId: 'footer-3' },
    [CMS_MENUS.MOBILE_DRAWER]: { menuLocationId: 'main' },
    [CMS_MENUS.SIDEBAR_FALLBACK]: { menuLocationId: 'info-pages' },
  },
};

// ---------------------------------------------------------------------------
// Negative cache
// ---------------------------------------------------------------------------

/**
 * Negative cache — hostnames that resolved to inactive/missing tenants.
 * Prevents thundering herd of API calls for unknown hostnames (bots, scanners).
 * Entries expire after NEGATIVE_CACHE_TTL_MS. A transport failure is never
 * cached: it says nothing about the hostname, and caching it would make a
 * registered tenant answer 404 for the whole TTL after a short outage.
 */
const NEGATIVE_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const NEGATIVE_CACHE_MAX_SIZE = 1000;

interface NegativeCacheEntry {
  expiresAt: number;
  cachedAt: number;
  /** Why the hostname was cached, so a later lookup can say what it repeats. */
  outcome: TenantResolutionOutcome;
}

const negativeCache = new Map<string, NegativeCacheEntry>();

function getNegativeCacheEntry(hostname: string): NegativeCacheEntry | null {
  const entry = negativeCache.get(hostname);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    negativeCache.delete(hostname);
    return null;
  }
  return entry;
}

function addToNegativeCache(
  hostname: string,
  outcome: TenantResolutionOutcome,
): void {
  if (negativeCache.size >= NEGATIVE_CACHE_MAX_SIZE) {
    const oldest = negativeCache.keys().next().value;
    if (oldest !== undefined) negativeCache.delete(oldest);
  }
  const now = Date.now();
  negativeCache.set(hostname, {
    expiresAt: now + NEGATIVE_CACHE_TTL_MS,
    cachedAt: now,
    outcome,
  });
}

/** Clears negative cache entries for a hostname (called on webhook invalidation). */
export function clearNegativeCache(hostname: string): void {
  negativeCache.delete(hostname);
}

// ---------------------------------------------------------------------------
// Resolution trace (development diagnostics)
// ---------------------------------------------------------------------------

/**
 * How a lookup ended. The first token after `outcome=` in the log line, so
 * the two failure modes can be told apart by filtering on one word:
 *
 * - `resolved`          a config was found (KV or merchant API)
 * - `unknown-tenant`    the merchant API answered 404, or the tenant is inactive
 * - `transport-failure` the merchant API gave no answer about the tenant:
 *                       fetch threw (refused, DNS, timeout) or answered a
 *                       non-404 error status
 * - `invalid-config`    the merchant API answered 200 but the payload was
 *                       unusable (unreadable body, rejected by the schema)
 * - `negative-cache`    an earlier failed lookup is still cached; nothing was
 *                       queried
 */
export type TenantResolutionOutcome =
  | 'resolved'
  | 'unknown-tenant'
  | 'transport-failure'
  | 'invalid-config'
  | 'negative-cache';

/** One lookup's path through `resolveTenant()`. Rendered by {@link formatTenantResolution}. */
export interface TenantResolutionTrace {
  hostname: string;
  /** `stale` is a hit whose config no longer claims the hostname; the lookup then falls through. */
  kv: 'hit' | 'stale' | 'miss' | 'skipped';
  /** The merchant API call, when one was made: its URL and status or error. */
  api?: { url: string; result: string };
  outcome: TenantResolutionOutcome;
  tenantId?: string;
  /** Extra text appended to the outcome in parentheses (e.g. what the negative cache holds). */
  detail?: string;
}

/**
 * One line per lookup, constant field order so it can be grepped:
 * `[tenant] resolve host=… kv=… api=… outcome=…`. The same string is
 * shown in the development 404 page.
 */
export function formatTenantResolution(trace: TenantResolutionTrace): string {
  const api = trace.api
    ? `GET ${trace.api.url} → ${trace.api.result}`
    : 'skipped';
  let outcome = `outcome=${trace.outcome}`;
  if (trace.tenantId) outcome += ` tenant=${trace.tenantId}`;
  if (trace.detail) outcome += ` (${trace.detail})`;
  return `[tenant] resolve host=${trace.hostname} kv=${trace.kv} api=${api} ${outcome}`;
}

/**
 * Names a thrown fetch error by the code undici puts on `cause`
 * (ECONNREFUSED, ENOTFOUND, UND_ERR_CONNECT_TIMEOUT, …), falling back to the
 * error's own name (TimeoutError, AbortError), with the message after it.
 */
export function describeTransportError(error: unknown): string {
  const err = error instanceof Error ? error : new Error(String(error));
  const cause = (err as Error & { cause?: unknown }).cause;
  const code =
    cause && typeof cause === 'object' && 'code' in cause
      ? (cause as { code?: unknown }).code
      : undefined;
  const label = typeof code === 'string' && code ? code : err.name;
  const message =
    cause instanceof Error && cause.message ? cause.message : err.message;
  return message && message !== label ? `${label} (${message})` : label;
}

/**
 * Development only: logs the lookup (debug when resolved, warn otherwise)
 * and leaves the same line on the event for the 404 page. A no-op in a
 * production build, so nothing about the merchant API call reaches its
 * logs or responses.
 */
function reportTenantResolution(
  trace: TenantResolutionTrace,
  event?: H3Event,
): void {
  if (!isDevMode()) return;
  const line = formatTenantResolution(trace);
  if (trace.outcome === 'resolved') {
    logger.debug(line);
  } else {
    logger.warn(line);
  }
  if (event) event.context.tenantResolution = line;
}

// ---------------------------------------------------------------------------
// KV key generators
// ---------------------------------------------------------------------------

export function tenantIdKey(hostname: string): string {
  return `${KV_STORAGE_KEYS.TENANT_ID_PREFIX}${hostname}`;
}

export function tenantConfigKey(storefrontKey: string): string {
  return `${KV_STORAGE_KEYS.TENANT_CONFIG_PREFIX}${storefrontKey}`;
}

/**
 * Identifies one storefront in every per-tenant cache: Geins account and
 * channel (`monitor:1|se`), which every alias shares and a domain change
 * keeps. Not the account name alone: two channels on one account would share
 * one entry and serve each other's config. The schema lets these fields
 * through empty, hence the hostname fallback.
 */
export function storefrontKey(
  config:
    | Pick<TenantConfig, 'hostname' | 'accountName' | 'channelSettings'>
    | null
    | undefined,
  requestHostname: string,
): string {
  const [channel, tld] = (config?.channelSettings?.channelId ?? '').split('|');
  if (config?.accountName && channel && tld) {
    return `${config.accountName}:${channel}|${tld}`;
  }
  return config?.hostname || requestHostname;
}

/** The `getChannelMarkets` function-cache name; the config webhook clears it too. */
export const CHANNEL_MARKETS_CACHE_NAME = 'channel-markets';

/**
 * The `getChannelMarkets` cache key for a storefront. Nitro stores a cached
 * function's key unescaped, and a colon in it becomes a storage level: hex
 * keeps the storefront key one flat, safe segment.
 */
export function marketsResponseCacheKey(storefront: string): string {
  return Buffer.from(storefront).toString('hex');
}

/** {@link storefrontKey} for the tenant on this request. */
export function storefrontCacheKey(event: H3Event): string {
  const tenant = event.context.tenant;
  return storefrontKey(tenant?.config, tenant?.hostname || 'unknown');
}

// ---------------------------------------------------------------------------
// Hostname utilities
// ---------------------------------------------------------------------------

/**
 * Every hostname a tenant config claims, its own and its aliases, in the
 * canonical form requests are looked up by.
 */
export function collectAllHostnames(config: TenantConfig): Set<string> {
  const hostnames = new Set<string>();
  if (config.hostname) hostnames.add(canonicalHostname(config.hostname));
  if (config.aliases) {
    for (const alias of config.aliases) {
      if (alias) hostnames.add(canonicalHostname(alias));
    }
  }
  return hostnames;
}

/**
 * Whether a merchant-API payload, as `adaptMerchantApiResponse` shapes it,
 * registers `hostname` as its `hostname` or one of its `aliases`.
 *
 * The merchant API matches the `hostname` query as a substring, so a 200 can
 * carry another tenant: `de.example.com` can come back with the settings of
 * `shade.example.com`. Only a name the payload itself lists resolves. The
 * legacy `appSettings.hostname` counts, since the adapter falls back to it
 * as `hostname` when Geins carries no `defaultHostName`.
 */
export function claimsHostname(
  candidate: Record<string, unknown>,
  hostname: string,
): boolean {
  const wanted = canonicalHostname(hostname);
  const aliases = Array.isArray(candidate.aliases) ? candidate.aliases : [];
  return [candidate.hostname, ...aliases].some(
    (name) => typeof name === 'string' && canonicalHostname(name) === wanted,
  );
}

/**
 * Writes hostname → storefront key mappings for all hostnames in the config.
 *
 * Logs a loud warning when a hostname is being remapped from one
 * storefront to another — this usually means two merchant-API tenant
 * configs claim the same alias (tenant misconfiguration, e.g. a copy
 * paste bug in the admin). We still perform the write so recoverable
 * reconfigurations work, but the warning makes the misconfig visible.
 */
export async function writeHostnameMappings(
  storage: ReturnType<typeof useStorage>,
  config: TenantConfig,
  key: string = storefrontKey(config, config.hostname),
): Promise<void> {
  const hostnames = collectAllHostnames(config);
  await Promise.all(
    [...hostnames].map(async (h) => {
      const existing = await storage.getItem<string>(tenantIdKey(h));
      if (existing && existing !== key) {
        logger.warn(
          `[tenant] Hostname "${h}" remapped ${existing} → ${key}. ` +
            `Two tenant configs may claim the same alias.`,
          { hostname: h, previousStorefront: existing, newStorefront: key },
        );
      }
      await storage.setItem(tenantIdKey(h), key);
    }),
  );
}

// ---------------------------------------------------------------------------
// Settings transform
// ---------------------------------------------------------------------------

/**
 * The merchant API's `channelSettings` as we keep it: the channel, locale and
 * market fields under their own names. Routing (`defaultHostName`,
 * `hostNames`) becomes `hostname` and `aliases` in the adapter instead.
 */
export function readChannelSettings(
  channelSettings: Record<string, unknown>,
): Record<string, unknown> {
  return {
    channelId: channelSettings.channelId,
    channelDisplayName: channelSettings.channelDisplayName,
    defaultLocale: channelSettings.defaultLocale,
    defaultMarket: channelSettings.defaultMarket,
    locales: channelSettings.locales ?? [],
    markets: channelSettings.markets ?? [],
  };
}

// ---------------------------------------------------------------------------
// Config building & fetching
// ---------------------------------------------------------------------------

/**
 * The rules the app can evaluate, as a lookup. `satisfies` is what keeps it from
 * drifting from the union: a member added to `FeatureAccess` is a compile error
 * here until it is listed.
 */
const EVALUABLE_ACCESS = {
  all: true,
  authenticated: true,
} satisfies Record<FeatureAccess, true>;

/**
 * Fail-closed, deliberately: any rule added to `FeatureAccessSchema` later is
 * retired by default — even with an evaluator written for it — until it is
 * listed in `EVALUABLE_ACCESS` too. That covers string literals as well as
 * object rules.
 */
function isEvaluableAccess(
  access: FeatureAccessInput | undefined,
): access is FeatureAccess | undefined {
  return (
    access === undefined ||
    (typeof access === 'string' && access in EVALUABLE_ACCESS)
  );
}

/**
 * Rewrite a feature whose access rule the app cannot evaluate to
 * `{ enabled: false }`, logging why. It happens here rather than in the schema
 * because rejecting the rule would put the Zod issue on
 * `features.<name>.access`; `parseStoreSettingsResilient` strips that leaf, and
 * a feature with no `access` is open to everyone. See ADR-007.
 */
function normalizeFeatureAccess(
  features: Record<string, FeatureConfig>,
  hostname: string,
): TenantConfig['features'] {
  const normalized: TenantConfig['features'] = {};
  for (const [name, { enabled, access }] of Object.entries(features)) {
    if (isEvaluableAccess(access)) {
      normalized[name] =
        access === undefined ? { enabled } : { enabled, access };
      continue;
    }
    // Zod strips unknown keys, so a parsed object carries exactly the one key of
    // the union member that matched. A string rule is its own name — passing one
    // to Object.keys() would name its character indices.
    const retired =
      typeof access === 'string' ? access : Object.keys(access).join(', ');
    logger.warn(
      `[tenant] Feature "${name}" for ${hostname} uses the retired access rule "${retired}"; disabling the feature`,
    );
    normalized[name] = { enabled: false };
  }
  return normalized;
}

/**
 * Builds a TenantConfig from validated StoreSettings.
 * Derives colors, merges override features, generates CSS + hash.
 */
export function buildTenantConfig(settings: StoreSettings): TenantConfig {
  // Per-field deep merge of canonical defaults under the API response.
  // Missing keys inherit; explicit "" / false / null from API win. See
  // server/utils/storefront-settings-defaults.ts for the canonical shape.
  const merged = mergeStorefrontSettings(settings);

  const derivedColors = deriveThemeColors(merged.theme.colors);

  // Portal feature flag layer. The canonical defaults already live in
  // STOREFRONT_SETTINGS_DEFAULTS.features (priceVisibility, orderPlacement,
  // stockStatus carry the {enabled, access} shape; the other 11 portal
  // features default to {enabled: true}). overrides.features takes final
  // precedence below.
  const rawFeatures: Record<string, FeatureConfig> = {
    ...STOREFRONT_SETTINGS_DEFAULTS.features,
    ...merged.features,
  };
  if (merged.overrides?.features) {
    for (const [key, value] of Object.entries(merged.overrides.features)) {
      rawFeatures[key] = value;
    }
  }
  // Studio keeps the request and conversation switches under quotes; the
  // portal reads each as its own flag. Both the boolean and the older
  // 'enabled' mean on. A top-level key of either name is overwritten.
  const { quotes } = rawFeatures;
  const on = (value: boolean | 'enabled' | 'disabled' | undefined) =>
    value === true || value === 'enabled';
  rawFeatures.quoteRequests = {
    enabled: quotes?.enabled === true && on(quotes.quoteRequests),
  };
  rawFeatures.quoteConversation = {
    enabled: quotes?.enabled === true && on(quotes.quoteConversation),
  };
  const quoteDisplayNumber =
    quotes?.displayNumber === 'externalNumber'
      ? 'externalNumber'
      : 'quotationNumber';
  const features = normalizeFeatureAccess(rawFeatures, merged.hostname);
  const productList = {
    defaultSort: normalizeListDefaultSort(
      isPlainObject(merged.productList)
        ? merged.productList.defaultSort
        : undefined,
    ),
  };
  const productConfigurator = {
    hideUnavailableOptions:
      isPlainObject(merged.productConfigurator) &&
      merged.productConfigurator.hideUnavailableOptions === true,
  };

  // Server-only, but typed with the same narrowed FeatureAccess.
  const overrides: TenantConfig['overrides'] = merged.overrides
    ? {
        ...merged.overrides,
        features: merged.overrides.features
          ? normalizeFeatureAccess(merged.overrides.features, merged.hostname)
          : merged.overrides.features,
      }
    : merged.overrides;

  const themeName = merged.theme.name ?? merged.accountName;

  // The saved alignment stays in `layout` for when the merchant switches
  // back from the catalogue to the mega menu.
  const css = generateTenantCss(
    themeName,
    derivedColors,
    merged.theme.radius,
    merged.overrides?.css,
    merged.theme.typography,
    merged.theme.cardBorders,
    navBarAlignment(merged.layout?.menu),
  );

  const theme: TenantConfig['theme'] = {
    ...merged.theme,
    name: themeName,
    colors: derivedColors,
  };

  const themeHash = generateThemeHash(theme);

  // The store's name: the channel's display name, else the account name, else
  // the hostname. A stored `branding.name` is not read: Studio has no field
  // for it, so it can only be a leftover.
  const brandingName =
    merged.channelSettings.channelDisplayName?.trim() ||
    merged.accountName?.trim() ||
    merged.hostname;
  const branding = { ...merged.branding, name: brandingName };

  // CMS: deep-merge the code-defined defaults UNDER the tenant config so a
  // tenant that configures any cms key still inherits every default it did
  // not override. A plain `?? DEFAULT_CMS_CONFIG` was all-or-nothing: any
  // tenant with a `cms` block lost every default, so newly added slots/menus
  // (e.g. footer-2/footer-3) never reached a configured tenant. The `cms`
  // shape has exactly two sub-objects (slots, menus); each merges per key
  // with the tenant value winning.
  const tenantCms = (merged as { cms?: TenantConfig['cms'] }).cms;
  const cms: TenantConfig['cms'] = {
    ...DEFAULT_CMS_CONFIG,
    ...tenantCms,
    slots: { ...DEFAULT_CMS_CONFIG.slots, ...(tenantCms?.slots ?? {}) },
    menus: { ...DEFAULT_CMS_CONFIG.menus, ...(tenantCms?.menus ?? {}) },
  };

  return {
    accountName: merged.accountName,
    hostname: merged.hostname,
    aliases: merged.aliases,
    apiKey: merged.apiKey,
    channelSettings: merged.channelSettings,
    mode: merged.mode,
    checkoutMode: merged.checkoutMode,
    timezone: merged.timezone,
    theme,
    branding,
    layout: merged.layout,
    features,
    quoteDisplayNumber,
    productList,
    productConfigurator,
    seo: merged.seo,
    contact: merged.contact,
    overrides,
    cms,
    css,
    themeHash,
    assetPath: merged.assetPath,
    createdAt: merged.createdAt,
    updatedAt: merged.updatedAt,
  };
}

/**
 * Adapt the merchant API response to our internal `StoreSettings` shape, or
 * null when it carries no `channelSettings`: without it there is no channel
 * and no hostname, so it cannot be a storefront.
 *
 * The API returns the account at the root (`accountName`, `apiKey`,
 * `assetPath`), the channel in `channelSettings` (channel id, locales,
 * markets, every hostname), and the per-tenant config (theme, branding,
 * features, cms) in `appSettings`. The older `geinsSettings`, root
 * `tenantId` and `isActive` are never read: an inactive storefront answers
 * 404, so an answer means active.
 *
 * Steps:
 *   1. Pull `appSettings` to root (or fall back to the raw response if a
 *      future merchant API serves a flat shape — we don't fight it). The
 *      account and routing fields are set after it, so it cannot override
 *      them.
 *   2. Take `hostname` from `channelSettings.defaultHostName`, and `aliases`
 *      from `channelSettings.hostNames` minus that default — see the routing
 *      note below.
 *   3. Keep the root account fields, and `channelSettings` via
 *      `readChannelSettings`.
 *   4. Drop a couple of legacy fields the API still emits but our schema
 *      doesn't care about (`id`, `geinsApiSettings`).
 *
 * Routing truth is `channelSettings` alone. `appSettings.hostname` and
 * `appSettings.aliases` are legacy fields from before the merchant API had
 * hostname fields of its own; nothing writes them any more and they survive
 * only on older records. Every name in this config becomes a
 * `hostname → storefront` routing entry (`collectAllHostnames` →
 * `writeHostnameMappings`), so reading them routed hostnames the merchant API
 * refuses — including another tenant's registered hostname, which then served
 * the wrong storefront until the next restart. They are no longer read for
 * routing; the schema still accepts them so no stored config becomes invalid.
 *
 * `appSettings.hostname` survives as a last resort only when the channel
 * carries no `defaultHostName`: `hostname` is required and fatal
 * (`FATAL_PATHS`), so without the fallback such a tenant would resolve to
 * nothing at all.
 */
export function adaptMerchantApiResponse(
  raw: Record<string, unknown>,
): Record<string, unknown> | null {
  const appSettings = (raw.appSettings as Record<string, unknown>) ?? raw;
  const channelSettings = raw.channelSettings as
    Record<string, unknown> | undefined;
  if (!channelSettings) return null;

  // `hostNames` lists the default host too; an alias is every other name.
  const aliases = Array.isArray(channelSettings.hostNames)
    ? Array.from(new Set(channelSettings.hostNames as string[])).filter(
        (h) => h !== channelSettings.defaultHostName,
      )
    : [];

  const defaultHostName =
    typeof channelSettings.defaultHostName === 'string' &&
    channelSettings.defaultHostName
      ? channelSettings.defaultHostName
      : undefined;

  const assetPath =
    typeof raw.assetPath === 'string' && raw.assetPath ? raw.assetPath : null;

  const candidate: Record<string, unknown> = {
    // Root-level timestamps the API emits outside appSettings.
    // appSettings spreads on top and wins when both define one.
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    ...appSettings,
    // After the spread: the API owns the account and routing, so these win
    // over whatever the tenant saved. `appSettings.hostname` is only the
    // fallback.
    accountName: raw.accountName,
    apiKey: raw.apiKey,
    assetPath,
    hostname: defaultHostName ?? appSettings.hostname,
    channelSettings: readChannelSettings(channelSettings),
    aliases,
  };
  delete candidate.geinsApiSettings;
  delete candidate.id;
  resolveNavBarCustomColours(candidate);
  return candidate;
}

/**
 * Studio stores the nav bar background as a preset colour or the literal
 * `"custom"`, with the custom colours in `navBarCustomBackground` and
 * `navBarText`. Studio also saves those hidden fields' defaults, so they are
 * present whichever background is chosen. Leaves a real colour in
 * `navBarBackground` and a text colour only for a usable Custom choice:
 * light text on the white default would be unreadable.
 */
function resolveNavBarCustomColours(candidate: Record<string, unknown>): void {
  const theme = candidate.theme;
  if (!isPlainObject(theme) || !isPlainObject(theme.colors)) return;
  // A copy: `theme` is still the merchant API answer's own object.
  const {
    navBarCustomBackground: custom,
    navBarText,
    navBarBackground,
    ...colors
  } = theme.colors;
  if (navBarBackground !== 'custom') {
    if (navBarBackground !== undefined)
      colors.navBarBackground = navBarBackground;
  } else if (typeof custom === 'string' && coerceToOklch(custom)) {
    colors.navBarBackground = custom;
    if (navBarText !== undefined) colors.navBarText = navBarText;
  }
  candidate.theme = { ...theme, colors };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function mergeDeep(
  base: Record<string, unknown>,
  override: Record<string, unknown>,
): Record<string, unknown> {
  const result = { ...base };
  for (const key of Object.keys(override)) {
    const b = base[key];
    const o = override[key];
    result[key] = isPlainObject(b) && isPlainObject(o) ? mergeDeep(b, o) : o;
  }
  return result;
}

/**
 * Six required core OKLCH keys the storefront cannot render without.
 * Missing values are backfilled from `createDefaultTheme(hostname)` after a
 * successful parse so a tenant that only saved surface colors in admin still
 * boots with a sensible palette.
 */
const CORE_COLOR_KEYS = [
  'primary',
  'primaryForeground',
  'secondary',
  'secondaryForeground',
  'background',
  'foreground',
] as const;

/**
 * Walks a path of object keys / array indices and deletes the leaf.
 * Array indices use `splice` so we don't leave a hole that breaks `.length`.
 * Returns true if a leaf was actually removed.
 */
const FORBIDDEN_PATH_SEGMENTS = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);

export function deleteAtPath(
  root: unknown,
  path: ReadonlyArray<string | number>,
): boolean {
  if (path.length === 0 || root === null || typeof root !== 'object') {
    return false;
  }
  // Defense-in-depth: refuse to walk segments that could touch the
  // prototype chain. The schema is a plain `z.object`, which strips unknown
  // keys, so Zod won't emit such paths; a future switch to `.passthrough()` /
  // `.catchall()` could let attacker-controlled keys reach this helper.
  for (const segment of path) {
    if (typeof segment === 'string' && FORBIDDEN_PATH_SEGMENTS.has(segment)) {
      return false;
    }
  }
  let cursor: unknown = root;
  for (let i = 0; i < path.length - 1; i++) {
    if (cursor === null || typeof cursor !== 'object') return false;
    const segment = path[i] as string | number;
    cursor = (cursor as Record<string | number, unknown>)[segment];
  }
  if (cursor === null || typeof cursor !== 'object') return false;
  const leaf = path[path.length - 1] as string | number;
  if (Array.isArray(cursor) && typeof leaf === 'number') {
    if (leaf < 0 || leaf >= cursor.length) return false;
    cursor.splice(leaf, 1);
    return true;
  }
  const container = cursor as Record<string | number, unknown>;
  if (!(leaf in container)) return false;
  // Reflect.deleteProperty (vs. `delete container[leaf]`) sidesteps the
  // no-dynamic-delete lint; the salvager walks Zod-issue paths whose
  // leaves are inherently dynamic.
  return Reflect.deleteProperty(container, leaf as PropertyKey);
}

/**
 * Fills any missing core OKLCH colors on `theme.colors` from
 * `createDefaultTheme(hostname).colors`. Existing values (including the
 * caller's intentional non-default values) are left untouched. Returns the
 * list of keys that were backfilled so callers can log the diff.
 */
export function backfillCoreColors(
  theme: StoreSettings['theme'],
  hostname: string,
): readonly (typeof CORE_COLOR_KEYS)[number][] {
  const defaults = createDefaultTheme(hostname).colors;
  const filled: (typeof CORE_COLOR_KEYS)[number][] = [];
  for (const key of CORE_COLOR_KEYS) {
    if (theme.colors[key] === undefined) {
      // Core keys in DEFAULT_CORE_COLORS are always non-null strings; the
      // widened type permits null because surface keys can be null.
      const value = defaults[key];
      if (typeof value === 'string') {
        theme.colors[key] = value;
        filled.push(key);
      }
    }
  }
  return filled;
}

/**
 * Parse a candidate StoreSettings tolerantly.
 *
 * Strict `StoreSettingsSchema.safeParse` is the happy path. When the merchant
 * API ships unexpected data the parser walks a three-stage salvage so a tenant
 * never blanks because of presentation config drift:
 *
 *   1. Top-level substitute. If a Zod issue's path is a single segment and
 *      the field has a SALVAGE_DEFAULTS entry, swap the whole top-level value
 *      for the conservative default (merged deeply with the existing value
 *      when both are plain objects). Bounded by MAX_SUBSTITUTIONS.
 *
 *   2. Deep leaf-strip. If the issue path is longer than one segment, delete
 *      the single failing leaf from the working object via path-walk and
 *      re-parse. Lets ~30 bad surface colors evaporate without burning the
 *      top-level substitution budget. Bounded by MAX_LEAF_STRIPS. Stripped
 *      paths are recorded in `seenPaths` so a logic bug can't loop on the
 *      same key.
 *
 *   3. Core-color backfill. After a successful parse, any of the six required
 *      core OKLCH keys still missing from `theme.colors` get filled from
 *      `createDefaultTheme(hostname).colors`. This is what guarantees that
 *      a payload with empty / missing / garbage `theme.colors` still produces
 *      a renderable tenant. Color values are presentation data, never fatal.
 *
 * FATAL_PATHS (e.g. `accountName`, `apiKey`) bypass all salvage
 * and return null so we never serve a tenant claiming wrong credentials.
 */
export function parseStoreSettingsResilient(
  candidate: unknown,
  hostname: string,
): StoreSettings | null {
  if (typeof candidate !== 'object' || candidate === null) {
    logger.error(
      `[tenant] Schema validation failed for ${hostname}: candidate is not an object`,
    );
    return null;
  }

  const SALVAGE_DEFAULTS: Record<string, unknown> = {
    mode: 'commerce',
    checkoutMode: 'custom',
    aliases: [],
    seo: null,
    contact: null,
    overrides: null,
    cms: undefined,
    // Presentation config: a malformed value must degrade to unset, not fail
    // the parse. Without an entry the issue path is a single segment, which
    // skips the leaf-strip branch and returns null — and a null resolution is
    // negative-cached, so one bad date field takes a storefront down.
    timezone: undefined,
    layout: undefined,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    // `theme` intentionally omitted: it's computed lazily from
    // `createDefaultTheme(hostname)` at substitution time so the salvage
    // palette can't drift from the canonical default.
    // `buildTenantConfig` sets the name; the schema still requires one.
    branding: {
      name: '',
      watermark: 'full',
    },
    features: {},
  };
  const FATAL_PATHS = new Set([
    'accountName',
    'apiKey',
    'hostname',
    'channelSettings',
  ]);

  const MAX_SUBSTITUTIONS = 12;
  // ThemeColorsSchema declares 42 color keys (6 core + 26 optional + 10
  // surface). 64 gives comfortable headroom for "every declared color value
  // is garbage" plus a few unknown keys, so the hard guarantee that no
  // combination of color inputs blanks a tenant holds at full strength.
  const MAX_LEAF_STRIPS = 64;

  // Deep-clone so the salvage loop can mutate (deleteAtPath splices arrays
  // and deletes object keys). `structuredClone` preserves Date, Map, Set,
  // typed arrays, etc., where a JSON round-trip would silently lose them,
  // and it's a touch faster than JSON.parse(JSON.stringify(...)) on the
  // payloads we see in practice.
  let work: Record<string, unknown> = structuredClone(candidate) as Record<
    string,
    unknown
  >;
  let parsed = StoreSettingsSchema.safeParse(work);
  if (parsed.success) {
    const filled = backfillCoreColors(parsed.data.theme, hostname);
    if (filled.length > 0) {
      logger.warn(
        `[tenant] Backfilled ${filled.length} missing core color(s) for ${hostname}: ${filled.join(', ')}`,
      );
    }
    return parsed.data;
  }

  const substituted: string[] = [];
  const strippedLeaves: string[] = [];
  const seenStripPaths = new Set<string>();
  let substitutions = 0;
  let leafStrips = 0;

  while (!parsed.success) {
    const issue = parsed.error.issues[0];
    if (!issue) break;
    const dotted = issue.path.map(String).join('.');
    const top = String(issue.path[0] ?? '');

    if (!top || FATAL_PATHS.has(dotted) || FATAL_PATHS.has(top)) {
      logger.error(
        `[tenant] Schema validation failed for ${hostname} on a fatal path (${dotted}): ${issue.message}`,
      );
      return null;
    }

    if (issue.path.length > 1) {
      // Deep failure: strip the single bad leaf instead of replacing the
      // whole top-level container. Required-but-missing keys (e.g. the six
      // core colors) are NOT salvaged here; they fall through to the
      // top-level substitute path which carries a complete theme default,
      // or to the post-parse backfill once a parse succeeds.
      const stripPath = issue.path.filter(
        (p): p is string | number =>
          typeof p === 'string' || typeof p === 'number',
      );
      const stripped = deleteAtPath(work, stripPath);
      if (stripped) {
        if (seenStripPaths.has(dotted)) {
          // Same leaf re-emerged after we already removed it. Indicates a
          // logic bug or a Zod re-emission loop; bail to avoid spinning.
          logger.error(
            `[tenant] Schema validation for ${hostname} did not converge on path ${dotted} after strip`,
          );
          return null;
        }
        seenStripPaths.add(dotted);
        strippedLeaves.push(dotted);
        leafStrips++;
        if (leafStrips > MAX_LEAF_STRIPS) {
          logger.error(
            `[tenant] Schema validation for ${hostname} exceeded ${MAX_LEAF_STRIPS} leaf strips; giving up`,
          );
          return null;
        }
        parsed = StoreSettingsSchema.safeParse(work);
        continue;
      }
      // Leaf wasn't actually present (missing required field). Fall through
      // to top-level substitution so the SALVAGE_DEFAULTS theme/branding/etc
      // can fill the gap.
    }

    const hasSalvage = top === 'theme' || top in SALVAGE_DEFAULTS;
    if (!hasSalvage) {
      logger.error(
        `[tenant] Schema validation failed for ${hostname} (${dotted}): ${issue.message}; no salvage default`,
      );
      return null;
    }
    const existing = work[top];
    // `theme` is computed lazily from `createDefaultTheme(hostname)` so the
    // salvage palette is always the canonical default for this hostname.
    let salvage: unknown;
    if (top === 'theme') {
      salvage = { colors: createDefaultTheme(hostname).colors };
    } else {
      salvage = SALVAGE_DEFAULTS[top];
    }
    work = {
      ...work,
      [top]:
        isPlainObject(existing) && isPlainObject(salvage)
          ? mergeDeep(salvage as Record<string, unknown>, existing)
          : salvage,
    };
    substituted.push(`${dotted} → default`);
    substitutions++;
    if (substitutions > MAX_SUBSTITUTIONS) {
      logger.error(
        `[tenant] Schema validation for ${hostname} exceeded ${MAX_SUBSTITUTIONS} top-level substitutions; giving up`,
      );
      return null;
    }
    parsed = StoreSettingsSchema.safeParse(work);
  }

  if (!parsed.success) {
    logger.error(
      `[tenant] Schema validation failed for ${hostname} after ${substituted.length} substitution(s) and ${strippedLeaves.length} leaf-strip(s): ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(', ')}`,
    );
    return null;
  }

  const filled = backfillCoreColors(parsed.data.theme, hostname);

  if (substituted.length || strippedLeaves.length || filled.length) {
    const parts: string[] = [];
    if (substituted.length)
      parts.push(
        `${substituted.length} substitution(s): ${substituted.join('; ')}`,
      );
    if (strippedLeaves.length)
      parts.push(
        `${strippedLeaves.length} leaf-strip(s): ${strippedLeaves.join('; ')}`,
      );
    if (filled.length)
      parts.push(`${filled.length} core backfill(s): ${filled.join(', ')}`);
    logger.warn(
      `[tenant] Schema salvaged for ${hostname}: ${parts.join(' | ')}`,
    );
  }

  return parsed.data;
}

/**
 * A lookup the merchant API did not answer is logged in every build: on a
 * first lookup it is a 503 for the buyer. Without the URL: the hostname and
 * why are enough.
 */
function reportUnanswered(
  hostname: string,
  why: string,
  error: Error,
  correlationId?: string,
): void {
  logger.error(
    `[tenant] merchant API gave no answer for ${hostname}: ${why}`,
    error,
    { correlationId, hostname },
  );
  Sentry.captureException(error, { tags: { 'tenant.hostname': hostname } });
}

/** The merchant API's answer for a hostname it knows. */
interface TenantAnswer {
  /** The JSON as received. */
  answer: Record<string, unknown>;
  /** `answer` as `adaptMerchantApiResponse` shapes it; not yet validated. */
  candidate: Record<string, unknown>;
  /** When the request was sent, so of two answers the later question wins. */
  fetchedAt: number;
}

interface NoTenantAnswer {
  outcome: Exclude<TenantResolutionOutcome, 'resolved' | 'negative-cache'>;
}

/**
 * Asks the merchant API for a hostname's settings. Takes its address and no
 * request, so a refresh can outlive the request that started it.
 */
async function fetchTenantAnswer(
  apiUrl: string,
  hostname: string,
  trace?: TenantResolutionTrace,
  correlationId?: string,
): Promise<TenantAnswer | NoTenantAnswer> {
  const url = `${apiUrl}?hostname=${hostname}`;
  const fetchedAt = Date.now();

  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(TENANT_LOOKUP_TIMEOUT_MS),
    });
  } catch (error) {
    const why = describeTransportError(error);
    if (trace) trace.api = { url, result: why };
    reportUnanswered(
      hostname,
      why,
      error instanceof Error ? error : new Error(why),
      correlationId,
    );
    return { outcome: 'transport-failure' };
  }

  if (trace) trace.api = { url, result: String(response.status) };

  if (!response.ok) {
    // 404 is the merchant API saying "no such hostname". Any other error
    // status is the API failing to answer the question at all.
    if (response.status === 404) return { outcome: 'unknown-tenant' };
    reportUnanswered(
      hostname,
      String(response.status),
      new Error(`The merchant API answered ${response.status}`),
      correlationId,
    );
    return { outcome: 'transport-failure' };
  }

  const answer: unknown = await response.json().catch(() => undefined);
  if (!isPlainObject(answer)) {
    if (trace) {
      trace.api = { url, result: `${response.status} (unreadable body)` };
    }
    return { outcome: 'invalid-config' };
  }

  const candidate = adaptMerchantApiResponse(answer);
  if (!candidate) {
    logger.error(
      `[tenant] Store settings for ${hostname} carry no channelSettings; the storefront does not resolve`,
      undefined,
      { hostname },
    );
    return { outcome: 'invalid-config' };
  }
  // Before the parse, so a refused hostname costs no salvage work. The trace
  // names the other tenant's hostname; it reaches a response only through
  // `reportTenantResolution`, which does nothing in a production build.
  if (!claimsHostname(candidate, hostname)) {
    const answeredFor = String(candidate.hostname);
    logger.warn(
      `[tenant] Hostname not registered: "${hostname}" was answered with the settings of "${answeredFor}"`,
      { hostname, answeredFor },
    );
    if (trace) {
      trace.api = {
        url,
        result: `${response.status} (not registered; tenant answers for ${answeredFor})`,
      };
    }
    return { outcome: 'unknown-tenant' };
  }

  return { answer, candidate, fetchedAt };
}

/** The working config, or null (and logged) when the schema refuses it. */
function buildFromCandidate(
  candidate: Record<string, unknown>,
  hostname: string,
): TenantConfig | null {
  const settings = parseStoreSettingsResilient(candidate, hostname);
  return settings && buildTenantConfig(settings);
}

/**
 * Fetches a hostname's settings from the merchant API and builds its config.
 * Returns null when the hostname does not resolve, for whatever reason; the
 * reason itself is recorded on `trace` when one is passed, so
 * `resolveTenant()` can tell an unknown hostname from an unreachable merchant
 * API.
 */
export async function fetchTenantConfig(
  hostname: string,
  event?: H3Event,
  trace?: TenantResolutionTrace,
): Promise<StoredTenantConfig | null> {
  const { tenantApiUrl } = useRuntimeConfig(event).geins;
  const fetched = await fetchTenantAnswer(
    tenantApiUrl,
    hostname,
    trace,
    event?.context.correlationId,
  );
  if ('outcome' in fetched) {
    if (trace) trace.outcome = fetched.outcome;
    return null;
  }

  const config = buildFromCandidate(fetched.candidate, hostname);
  if (trace) trace.outcome = config ? 'resolved' : 'invalid-config';
  if (!config) return null;
  return { answer: fetched.answer, fetchedAt: fetched.fetchedAt, config };
}

/**
 * Resolves a tenant config from the merchant API by combining the live
 * appSettings with the unpublished preview appSettings overlay. Fetches both
 * payloads in parallel, deep-merges preview values on top of live, and parses
 * the result through the same resilient pipeline used for the live config.
 *
 * No-KV invariant: this function never writes to KV storage. Preview state
 * must stay request-scoped so it cannot leak into the cached live tenant
 * config keys. Callers wire this up only when the request carries ?preview=1
 * (query-gated, never inferred from a cookie).
 */
export async function resolvePreviewTenant(
  hostname: string,
  event?: H3Event,
): Promise<TenantConfig | null> {
  const runtimeConfig = useRuntimeConfig(event);
  const baseUrl = `${runtimeConfig.geins.tenantApiUrl}?hostname=${hostname}`;
  const previewUrl = `${baseUrl}&previewKey=preview`;

  const lookup = (url: string) =>
    fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(TENANT_LOOKUP_TIMEOUT_MS),
    });
  const [liveResult, previewResult] = await Promise.allSettled([
    lookup(baseUrl),
    lookup(previewUrl),
  ]);

  async function adaptFulfilled(
    result: PromiseSettledResult<Response>,
  ): Promise<Record<string, unknown> | null> {
    if (result.status !== 'fulfilled') return null;
    const response = result.value;
    if (!response.ok) return null;
    try {
      const raw = (await response.json()) as Record<string, unknown>;
      const adapted = adaptMerchantApiResponse(raw);
      // Same check as `fetchTenantConfig`: `?preview=1` is a query flag any
      // client can send, so this path sees every hostname the live one does.
      return adapted && claimsHostname(adapted, hostname) ? adapted : null;
    } catch {
      return null;
    }
  }

  const liveAdapted = await adaptFulfilled(liveResult);
  const previewAdapted = await adaptFulfilled(previewResult);

  let merged: Record<string, unknown> | null;
  if (liveAdapted && previewAdapted) {
    merged = mergeDeep(liveAdapted, previewAdapted);
  } else if (liveAdapted) {
    logger.warn(
      `[tenant] STORE_SETTINGS_PREVIEW_FETCH_FAILED: preview fetch failed for ${hostname}, falling back to live appSettings`,
    );
    merged = liveAdapted;
  } else if (previewAdapted) {
    logger.warn(
      `[tenant] STORE_SETTINGS_PREVIEW_FETCH_FAILED: live fetch failed for ${hostname}, returning preview-only appSettings`,
    );
    merged = previewAdapted;
  } else {
    merged = null;
  }

  if (!merged) return null;

  const settings = parseStoreSettingsResilient(merged, hostname);
  if (!settings) return null;
  return buildTenantConfig(settings);
}

// ---------------------------------------------------------------------------
// Stored config
// ---------------------------------------------------------------------------

/** How old a stored config may be before a request starts a refresh of it. */
const TENANT_CONFIG_MAX_AGE_MS = 60 * 60 * 1000;

/** At most one age refresh per storefront in this time, failed ones included. */
const TENANT_REFRESH_INTERVAL_MS = 60 * 1000;

/** What `kv` holds under `tenantConfigKey`. */
interface StoredTenant {
  answer: Record<string, unknown>;
  fetchedAt: number;
}

/** A stored answer with the config this instance built from it. */
interface StoredTenantConfig extends StoredTenant {
  config: TenantConfig;
}

type Kv = ReturnType<typeof useStorage>;

/**
 * This instance's built configs, by storefront key. Shared by every request
 * of the storefront: never write to a config.
 */
const tenantCopies = new LRUCache<string, StoredTenantConfig>({ max: 1000 });

const ageRefreshes = createSingleFlight<unknown>(TENANT_REFRESH_INTERVAL_MS);

function isStoredTenant(value: unknown): value is StoredTenant {
  return (
    isPlainObject(value) &&
    isPlainObject(value.answer) &&
    typeof value.fetchedAt === 'number'
  );
}

/** Drops what this instance built from a storefront's earlier config. */
async function clearBuiltFromConfig(
  key: string,
  hostnames: Iterable<string>,
): Promise<void> {
  clearSdkCache(key);
  // The negative cache is read before `kv`: a name probed while it was
  // unknown would keep answering 404 with its config already stored.
  for (const hostname of hostnames) clearNegativeCache(hostname);
  // Nitro 2.x stores `defineCachedFunction` entries under this key, with
  // `getKey()` as is; the `/cache:` base is the storage's own.
  await useStorage('cache').removeItem(
    `nitro/functions:${CHANNEL_MARKETS_CACHE_NAME}:${marketsResponseCacheKey(key)}.json`,
  );
}

/**
 * A storefront's stored config, or null when there is none that builds. The
 * newer of `kv` and this instance's copy wins, and the config is built only
 * when the answer differs from the copy's.
 */
async function readStoredTenant(
  kv: Kv,
  key: string,
  hostname: string,
): Promise<StoredTenantConfig | null> {
  const stored = await kv.getItem(tenantConfigKey(key));
  if (!isStoredTenant(stored)) return null;

  const copy = tenantCopies.get(key);
  if (copy && copy.fetchedAt >= stored.fetchedAt) return copy;
  if (copy && isDeepStrictEqual(copy.answer, stored.answer)) {
    const renewed = { ...copy, fetchedAt: stored.fetchedAt };
    tenantCopies.set(key, renewed);
    return renewed;
  }

  const candidate = adaptMerchantApiResponse(stored.answer);
  const config = candidate && buildFromCandidate(candidate, hostname);
  if (!config) return null;
  const { answer, fetchedAt } = stored;
  const built = { answer, fetchedAt, config };
  tenantCopies.set(key, built);
  await clearBuiltFromConfig(key, collectAllHostnames(config));
  return built;
}

/** Removes the mappings of `hostnames` that still point at the storefront. */
async function dropHostnameMappings(
  kv: Kv,
  hostnames: Iterable<string>,
  key: string,
): Promise<void> {
  await Promise.all(
    [...hostnames].map(async (hostname) => {
      const mapped = await kv.getItem<string>(tenantIdKey(hostname));
      if (mapped === key) await kv.removeItem(tenantIdKey(hostname));
    }),
  );
}

/**
 * Stores a fetched answer over `previous`, the storefront's stored config as
 * just read. An answer asked for before the stored one is ignored: it may
 * describe the settings from before a save the stored one already has.
 */
async function storeTenant(
  kv: Kv,
  key: string,
  next: StoredTenantConfig,
  previous: StoredTenantConfig | null,
): Promise<void> {
  // Compared with the copy, not `previous`: another refresh may have stored a
  // later answer since that was read.
  const copy = tenantCopies.get(key);
  if (copy && copy.fetchedAt > next.fetchedAt) return;

  // Before the first await, so a concurrent read or refresh in this instance
  // already compares with it.
  tenantCopies.set(key, next);
  const { answer, fetchedAt, config } = next;
  const changed = !previous || !isDeepStrictEqual(previous.answer, answer);
  const hostnames = collectAllHostnames(config);
  // Before the write: were it to fail, the next refresh would find the copy
  // unchanged and clear nothing.
  if (changed) await clearBuiltFromConfig(key, hostnames);
  await kv.setItem(tenantConfigKey(key), { answer, fetchedAt });
  if (!changed) return;

  await writeHostnameMappings(kv, config, key);
  if (previous) {
    const dropped = [...collectAllHostnames(previous.config)].filter(
      (hostname) => !hostnames.has(hostname),
    );
    await dropHostnameMappings(kv, dropped, key);
  }
}

interface TenantRefresh {
  key: string;
  apiUrl: string;
  /** Asked for first; the storefront's other hostnames follow. */
  hostname: string;
  /** Whether to remove a storefront the merchant API knows under no name. */
  removeUnknown: boolean;
}

/**
 * Asks the merchant API for a stored storefront again. Any failure keeps the
 * stored config and is logged; nothing is thrown. A hostname the API does not
 * know is not the end of the storefront: it may be an alias taken off it, so
 * the other hostnames are asked too.
 */
async function refreshTenant(refresh: TenantRefresh): Promise<void> {
  const { key, hostname } = refresh;
  const context = { hostname, storefront: key };
  try {
    const kept = await tryRefreshTenant(refresh);
    if (kept) {
      logger.warn(
        `[tenant] Refresh of ${key} got ${kept}; keeping the stored config`,
        context,
      );
    }
  } catch (error) {
    logger.error(
      `[tenant] Refresh of ${key} failed; keeping the stored config`,
      error instanceof Error ? error : new Error(String(error)),
      context,
    );
  }
}

/** Answers why the stored config was kept, or undefined when it was not. */
async function tryRefreshTenant({
  key,
  apiUrl,
  hostname,
  removeUnknown,
}: TenantRefresh): Promise<TenantResolutionOutcome | undefined> {
  const kv = useStorage('kv');
  const known = await readStoredTenant(kv, key, hostname);
  if (!known) return undefined;

  const hostnames = new Set([hostname, ...collectAllHostnames(known.config)]);
  const unknown: string[] = [];
  for (const name of hostnames) {
    const fetched = await fetchTenantAnswer(apiUrl, name);
    if ('outcome' in fetched) {
      if (fetched.outcome !== 'unknown-tenant') return fetched.outcome;
      unknown.push(name);
      continue;
    }

    // Read again: the webhook may have replaced or removed it meanwhile.
    const previous = await readStoredTenant(kv, key, name);
    if (!previous) return undefined;
    const { answer, candidate, fetchedAt } = fetched;
    const config = isDeepStrictEqual(previous.answer, answer)
      ? previous.config
      : buildFromCandidate(candidate, name);
    if (!config) return 'invalid-config';
    if (storefrontKey(config, name) !== key) {
      // Another storefront's by now; its next request finds it there.
      await dropHostnameMappings(kv, [name], key);
      continue;
    }

    await storeTenant(kv, key, { answer, fetchedAt, config }, previous);
    const listed = collectAllHostnames(config);
    await dropHostnameMappings(
      kv,
      unknown.filter((name) => !listed.has(name)),
      key,
    );
    return undefined;
  }

  if (!removeUnknown) return 'unknown-tenant';
  tenantCopies.delete(key);
  await kv.removeItem(tenantConfigKey(key));
  await dropHostnameMappings(kv, hostnames, key);
  return undefined;
}

/**
 * Starts an age refresh once the response is sent, so the page that finds the
 * config old does not mix it with the new one. The calls a page makes to our own API while it
 * renders start none: they carry no real response, and the page starts it.
 */
function refreshAfterResponse(
  key: string,
  hostname: string,
  event: H3Event | undefined,
): void {
  const apiUrl = useRuntimeConfig(event).geins.tenantApiUrl;
  const start = () =>
    void ageRefreshes(key, () =>
      refreshTenant({ key, apiUrl, hostname, removeUnknown: false }),
    );
  const res = event?.node?.res;
  if (!res) start();
  else if (res instanceof ServerResponse) res.once('close', start);
}

/**
 * The config webhook's refresh, done when it returns: Studio waits for the
 * webhook inside its save. It fetches for itself, never joining an age refresh
 * that may have asked before the save, and clears what this instance built
 * from the config even when the answer is unchanged.
 */
export async function refreshFromWebhook(
  requested: string,
  apiUrl: string,
): Promise<void> {
  const hostname = canonicalHostname(requested);
  const kv = useStorage('kv');
  const key = await kv.getItem<string>(tenantIdKey(hostname));
  const known = key ? await readStoredTenant(kv, key, hostname) : null;
  if (key && known) {
    await refreshTenant({ key, apiUrl, hostname, removeUnknown: true });
  }
  await clearBuiltFromConfig(key ?? hostname, [
    hostname,
    ...(known ? collectAllHostnames(known.config) : []),
  ]);
}

// ---------------------------------------------------------------------------
// Tenant resolution
// ---------------------------------------------------------------------------

/** A lookup's config (null when none) and how it ended. */
export interface TenantResolution {
  config: TenantConfig | null;
  outcome: TenantResolutionOutcome;
}

/**
 * Resolves a tenant config from a hostname using the 2-step KV model:
 *   1. tenant:id:{hostname} → storefront key (`storefrontKey`)
 *   2. tenant:config:{storefront key} → the merchant API's answer, which this
 *      instance builds the TenantConfig from once per answer
 *
 * A stored answer 60 minutes old or more is still used, and refreshed behind
 * the request. On cache miss, fetches from the API and writes both hostname
 * mappings and the answer keyed by the storefront key.
 */
export async function resolveTenant(
  hostname: string,
  event?: H3Event,
): Promise<TenantConfig | null> {
  return (await resolveTenantOutcome(hostname, event)).config;
}

/**
 * `resolveTenant()` plus the outcome, so a caller can answer 503 for a
 * merchant API that could not be reached and 404 for a hostname it does
 * not know.
 */
export async function resolveTenantOutcome(
  hostname: string,
  event?: H3Event,
): Promise<TenantResolution> {
  const trace: TenantResolutionTrace = {
    hostname,
    kv: 'skipped',
    outcome: 'unknown-tenant',
  };
  try {
    const config = await resolveTenantTraced(hostname, event, trace);
    return { config, outcome: trace.outcome };
  } finally {
    reportTenantResolution(trace, event);
  }
}

async function resolveTenantTraced(
  hostname: string,
  event: H3Event | undefined,
  trace: TenantResolutionTrace,
): Promise<TenantConfig | null> {
  const cached = getNegativeCacheEntry(hostname);
  if (cached) {
    trace.outcome = 'negative-cache';
    const ageSeconds = Math.round((Date.now() - cached.cachedAt) / 1000);
    trace.detail = `${cached.outcome}, ${ageSeconds}s ago`;
    return null;
  }

  const storage = useStorage('kv');
  trace.kv = 'miss';

  // Step 1: hostname → storefront key
  const storefront = await storage.getItem<string>(tenantIdKey(hostname));

  if (storefront) {
    const stored = await readStoredTenant(storage, storefront, hostname);
    if (stored) {
      const { config, fetchedAt } = stored;
      // Defensive re-validation: make sure the config we loaded actually
      // claims the hostname we were asked about. If two tenants claimed
      // the same alias at some point, the KV entry for that hostname may
      // still point at the WRONG tenantId even after the merchant admin
      // corrected the alias — nothing invalidates stale mappings.
      //
      // Re-validating here lets us self-heal: delete the bad KV key,
      // fall through to the fresh merchant-API fetch, which writes the
      // correct mapping. Costs one Set membership check per cache hit.
      const claimed = collectAllHostnames(config);
      if (claimed.has(hostname)) {
        trace.kv = 'hit';
        trace.outcome = 'resolved';
        trace.tenantId = config.accountName;
        if (Date.now() - fetchedAt >= TENANT_CONFIG_MAX_AGE_MS) {
          refreshAfterResponse(storefront, hostname, event);
        }
        return config;
      }
      trace.kv = 'stale';
      logger.warn(
        `[tenant] Stale hostname mapping: "${hostname}" → "${storefront}" ` +
          `but that tenant no longer claims the hostname. Busting KV and ` +
          `re-fetching.`,
        { hostname, staleStorefront: storefront },
      );
      await storage.removeItem(tenantIdKey(hostname));
    }
  }

  // Cache miss — fetch from API
  const fetched = await fetchTenantConfig(hostname, event, trace);
  if (!fetched) {
    if (trace.outcome !== 'transport-failure') {
      addToNegativeCache(hostname, trace.outcome);
    }
    return null;
  }

  const { config } = fetched;
  const key = storefrontKey(config, hostname);
  // Stored already when another of its hostnames was asked for first.
  const previous = await readStoredTenant(storage, key, hostname);
  await storeTenant(storage, key, fetched, previous);
  await storage.setItem(tenantIdKey(hostname), key);
  trace.tenantId = config.accountName || hostname;
  return config;
}
