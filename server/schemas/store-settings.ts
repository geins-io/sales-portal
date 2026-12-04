import { z } from 'zod';

import { coerceToOklch } from '../utils/color-coercion';

// Accepts any CSS color string the merchant admin can produce
// (hex/rgb/hsl/named/oklch) and normalises to OKLCH. Alpha is preserved
// verbatim: opaque values emit `oklch(L C H)`, translucent values emit
// `oklch(L C H / A)`. The admin's saved value is the truth and downstream
// CSS variable injection forwards the OKLCH string as-is.
// Unparseable input fails with a Zod issue so the resilient parser can
// strip just the offending leaf rather than blanking the whole tenant.
const CoercedColorSchema = z.string().transform((raw, ctx) => {
  const result = coerceToOklch(raw);
  if (!result) {
    // Truncate so attacker-controlled large strings can't be echoed back
    // verbatim into error responses or logs through Zod's issue chain.
    const safe = raw.length > 40 ? `${raw.slice(0, 40)}...` : raw;
    ctx.addIssue({
      code: 'custom',
      message: `invalid color: ${safe}`,
    });
    return z.NEVER;
  }
  return result.value;
});

export const ThemeColorsSchema = z.object({
  primary: CoercedColorSchema,
  primaryForeground: CoercedColorSchema,
  secondary: CoercedColorSchema,
  secondaryForeground: CoercedColorSchema,
  background: CoercedColorSchema,
  foreground: CoercedColorSchema,

  // Optional palette: null from API = derive server-side.
  card: CoercedColorSchema.nullable().optional(),
  cardForeground: CoercedColorSchema.nullable().optional(),
  popover: CoercedColorSchema.nullable().optional(),
  popoverForeground: CoercedColorSchema.nullable().optional(),
  muted: CoercedColorSchema.nullable().optional(),
  mutedForeground: CoercedColorSchema.nullable().optional(),
  accent: CoercedColorSchema.nullable().optional(),
  accentForeground: CoercedColorSchema.nullable().optional(),
  destructive: CoercedColorSchema.nullable().optional(),
  destructiveForeground: CoercedColorSchema.nullable().optional(),
  border: CoercedColorSchema.nullable().optional(),
  input: CoercedColorSchema.nullable().optional(),
  ring: CoercedColorSchema.nullable().optional(),
  chart1: CoercedColorSchema.nullable().optional(),
  chart2: CoercedColorSchema.nullable().optional(),
  chart3: CoercedColorSchema.nullable().optional(),
  chart4: CoercedColorSchema.nullable().optional(),
  chart5: CoercedColorSchema.nullable().optional(),
  sidebar: CoercedColorSchema.nullable().optional(),
  sidebarForeground: CoercedColorSchema.nullable().optional(),
  sidebarPrimary: CoercedColorSchema.nullable().optional(),
  sidebarPrimaryForeground: CoercedColorSchema.nullable().optional(),
  sidebarAccent: CoercedColorSchema.nullable().optional(),
  sidebarAccentForeground: CoercedColorSchema.nullable().optional(),
  sidebarBorder: CoercedColorSchema.nullable().optional(),
  sidebarRing: CoercedColorSchema.nullable().optional(),

  // Surface keys: the tenant-css emitter resolves missing values to a
  // fallback CSS variable so components can blindly reference bg-<surface>.
  topBarBackground: CoercedColorSchema.nullable().optional(),
  footerBackground: CoercedColorSchema.nullable().optional(),
  navBarBackground: CoercedColorSchema.nullable().optional(),
  siteBackground: CoercedColorSchema.nullable().optional(),
  buttonBackground: CoercedColorSchema.nullable().optional(),
  buttonPurchaseBackground: CoercedColorSchema.nullable().optional(),
  topBarText: CoercedColorSchema.nullable().optional(),
  footerText: CoercedColorSchema.nullable().optional(),
  navBarText: CoercedColorSchema.nullable().optional(),
  buttonText: CoercedColorSchema.nullable().optional(),
  buttonPurchaseText: CoercedColorSchema.nullable().optional(),
});

export const ThemeTypographySchema = z.object({
  fontFamily: z.string(),
  headingFontFamily: z.string().nullable().optional(),
  monoFontFamily: z.string().nullable().optional(),
});

export const ThemeConfigSchema = z.object({
  // Cosmetic CSS selector label. Synthesized from accountName in
  // buildTenantConfig when the API omits it — the merchant API has
  // started returning themes without this field and we don't want
  // to hard-fail tenant resolution over a missing label.
  name: z.string().optional(),
  displayName: z.string().nullable().optional(),
  colors: ThemeColorsSchema,
  radius: z.string().nullable().optional(),
  // Studio's boolean toggle. Unset means on, so tenants saved before the
  // setting existed keep their card borders.
  cardBorders: z.boolean().nullable().optional(),
  typography: ThemeTypographySchema.nullable().optional(),
});

/**
 * IANA timezone identifier (e.g. 'Europe/Stockholm'), never a raw UTC offset.
 *
 * Validated by attempting construction rather than against
 * Intl.supportedValuesOf('timeZone'), which omits 'UTC' itself. Offsets are
 * refused explicitly: Intl accepts "+01:00" and "-0500" as timeZone values,
 * but an offset cannot express DST, so a tenant stored as "+01:00" reads an
 * hour wrong for the whole summer — the precise failure a named zone exists
 * to prevent.
 *
 * Deliberately carries no `.default()`. See the field on TenantConfig.
 */
export const TimezoneSchema = z.string().refine(
  (val) => {
    if (/^[+-]/.test(val)) return false;
    try {
      new Intl.DateTimeFormat(undefined, { timeZone: val });
      return true;
    } catch {
      return false;
    }
  },
  {
    message:
      'Must be a valid IANA timezone identifier, e.g. "Europe/Stockholm"',
  },
);

/**
 * The merchant API's `channelSettings`, with its own field names. Routing
 * (`defaultHostName`, `hostNames`) is not kept here: the adapter turns it into
 * `hostname` and `aliases`.
 */
export const ChannelSettingsSchema = z.object({
  // `"1|se"`: channel and tld. Without a `|` there is no tld, which the SDK
  // cannot be built without.
  channelId: z.string().refine((id) => id.includes('|'), {
    message: 'Must be "channel|tld"',
  }),
  // The channel's customer-facing name. Anything but a string reads as
  // absent: channelSettings is a fatal path, so a refusal here would take the
  // storefront down instead of falling back to the account name.
  channelDisplayName: z.string().optional().catch(undefined),
  defaultLocale: z.string(),
  defaultMarket: z.string(),
  locales: z.array(z.string()).default([]),
  markets: z.array(z.string()).default([]),
});

/**
 * URL validator that accepts only HTTP(S) URLs.
 * Rejects javascript:, data:, and other non-HTTP protocols.
 * Empty strings are also rejected (use .nullable().optional() on the field).
 */
const SafeUrlSchema = z.string().refine(
  (val) => {
    try {
      return ['https:', 'http:'].includes(new URL(val).protocol);
    } catch {
      return false;
    }
  },
  { message: 'Must be a valid HTTP(S) URL' },
);

export const BrandingConfigSchema = z.object({
  name: z.string(),
  watermark: z.enum(['full', 'minimal', 'none']),
  logoUrl: SafeUrlSchema.nullable().optional(),
  logoDarkUrl: SafeUrlSchema.nullable().optional(),
  logoSymbolUrl: SafeUrlSchema.nullable().optional(),
  faviconUrl: SafeUrlSchema.nullable().optional(),
  ogImageUrl: SafeUrlSchema.nullable().optional(),
});

/**
 * Feature access control as it arrives on the wire — who can access a feature.
 * - "all": everyone
 * - "authenticated": logged-in users only
 *
 * `{ group }`, `{ accountType }`, `{ permission }` and `{ role }` are accepted
 * for backwards compatibility and retired in server/utils/tenant.ts.
 */
export const FeatureAccessSchema = z.union([
  z.literal('all'),
  z.literal('authenticated'),
  z.object({ group: z.string() }),
  z.object({ role: z.string() }),
  z.object({ permission: z.string() }),
  z.object({ accountType: z.string() }),
]);

export const FeatureConfigSchema = z.object({
  enabled: z.boolean(),
  access: FeatureAccessSchema.optional(),
  /**
   * Only features.quotes carries these. Studio writes a boolean; the older
   * boolean-choice card wrote 'enabled' | 'disabled'. tenant.ts reads both.
   */
  quoteRequests: z
    .union([z.enum(['enabled', 'disabled']), z.boolean()])
    .optional(),
  quoteConversation: z
    .union([z.enum(['enabled', 'disabled']), z.boolean()])
    .optional(),
  /** Any string: tenant.ts reads an unknown one as the default. */
  displayNumber: z.string().optional(),
});

/**
 * Input form of a feature flag. A feature with no access dimension is a pure
 * on/off switch, so the merchant API may send it as a bare boolean shorthand
 * (`"newsletterSignup": true`) instead of the full object (`{ enabled: true }`).
 * Coerce the bool to `{ enabled }` before validation (mirroring the
 * `TenantModeSchema` preprocess idiom) so the normalized OUTPUT shape stays
 * `{ enabled, access? }` and every downstream consumer sees one shape. Objects
 * pass through untouched; genuinely invalid values (numbers, strings) still
 * fail `FeatureConfigSchema`.
 */
export const FeatureConfigInputSchema = z.preprocess(
  (v) => (typeof v === 'boolean' ? { enabled: v } : v),
  FeatureConfigSchema,
);

/**
 * Meta keywords arrive from the merchant API as a single comma-separated
 * string (the Studio "Default keywords" field is free text, e.g.
 * "shoes,boots,sneakers"). Older configs and our own fixtures use a string
 * array. Accept both and normalise to a trimmed array with empties dropped so
 * every consumer renders one shape: "" / [] -> [], absent stays absent,
 * explicit null stays null. Splitting and trimming preserves the merchant's
 * terms verbatim; only the comma delimiter and surrounding whitespace go.
 */
function normalizeKeywords(
  input: string | string[] | null | undefined,
): string[] | null | undefined {
  if (input === undefined) return undefined;
  if (input === null) return null;
  const parts = Array.isArray(input) ? input : [input];
  return parts
    .flatMap((part) => part.split(','))
    .map((keyword) => keyword.trim())
    .filter((keyword) => keyword.length > 0);
}

export const SeoConfigSchema = z.object({
  defaultTitle: z.string().nullable().optional(),
  titleTemplate: z.string().nullable().optional(),
  defaultDescription: z.string().nullable().optional(),
  // Merchant API sends a comma-separated string; arrays are accepted for
  // back-compat. Normalised to string[] via normalizeKeywords.
  defaultKeywords: z
    .union([z.string(), z.array(z.string())])
    .nullable()
    .optional()
    .transform(normalizeKeywords),
  robots: z.string().nullable().optional(),
  googleAnalyticsId: z.string().nullable().optional(),
  googleTagManagerId: z.string().nullable().optional(),
  // Google Search Console verification token (the Studio "Search console
  // verification" field). Sent by the merchant API as a flat string and
  // rendered as the google-site-verification meta.
  verification: z.string().nullable().optional(),
});

export const ContactAddressSchema = z.object({
  street: z.string().nullable().optional(),
  city: z.string().nullable().optional(),
  postalCode: z.string().nullable().optional(),
  country: z.string().nullable().optional(),
});

export const ContactSocialSchema = z.object({
  facebook: SafeUrlSchema.nullable().optional(),
  instagram: SafeUrlSchema.nullable().optional(),
  twitter: SafeUrlSchema.nullable().optional(),
  linkedin: SafeUrlSchema.nullable().optional(),
  youtube: SafeUrlSchema.nullable().optional(),
});

export const ContactConfigSchema = z.object({
  email: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  address: ContactAddressSchema.nullable().optional(),
  social: ContactSocialSchema.nullable().optional(),
});

export const OverrideConfigSchema = z
  .object({
    css: z.record(z.string(), z.string()).nullable().optional(),
    features: z
      .record(z.string(), FeatureConfigInputSchema)
      .nullable()
      .optional(),
  })
  .nullable()
  .optional();

/**
 * CMS slot + menu config carried through the merchant API's `appSettings.cms`
 * block. Loosely typed here (record-of-record) — the strict shape lives in
 * `shared/types/cms-slots.ts` and `shared/constants/cms.ts`.
 */
const CmsConfigSchema = z
  .object({
    slots: z
      .record(
        z.string(),
        z.object({
          family: z.string(),
          areaName: z.string(),
        }),
      )
      .optional(),
    menus: z
      .record(
        z.string(),
        z.object({
          menuLocationId: z.string(),
        }),
      )
      .optional(),
  })
  .optional();

/**
 * Presentation choices Studio keeps under `layout`. Every key is optional and
 * absent means today's look.
 */
export const LayoutConfigSchema = z.object({
  menu: z
    .object({
      type: z.enum(['megaMenu', 'catalogue']).nullable().optional(),
      navbarAlignment: z.enum(['left', 'center']).nullable().optional(),
      collapsibleCategories: z.boolean().nullable().optional(),
    })
    .nullable()
    .optional(),
  variantSelector: z
    .object({
      display: z.enum(['panel', 'dropdown']).nullable().optional(),
      grouping: z.enum(['dimension', 'none']).nullable().optional(),
    })
    .nullable()
    .optional(),
});

/**
 * Tenant mode. Merchant admin has historically emitted both `catalog`
 * (US) and `catalogue` (UK) spellings; we normalise to `catalog` so
 * downstream code only sees one. `z.preprocess` runs before validation
 * so unknown values still fail enum validation cleanly.
 */
export const TenantModeSchema = z.preprocess(
  (v) => (v === 'catalogue' ? 'catalog' : v),
  z.enum(['commerce', 'catalog']),
);

/**
 * Complete Store Settings schema — the contract the sales portal expects from the merchant API.
 */
export const StoreSettingsSchema = z.object({
  accountName: z.string(),
  apiKey: z.string(),
  hostname: z.string(),
  aliases: z.array(z.string()).optional(),
  channelSettings: ChannelSettingsSchema,
  mode: TenantModeSchema,
  checkoutMode: z.enum(['custom', 'hosted']).default('custom'),
  timezone: TimezoneSchema.optional(),
  theme: ThemeConfigSchema,
  branding: BrandingConfigSchema,
  layout: LayoutConfigSchema.nullable().optional(),
  features: z.record(z.string(), FeatureConfigInputSchema).default({}),
  seo: SeoConfigSchema.nullable().optional(),
  contact: ContactConfigSchema.nullable().optional(),
  /** Any value: tenant.ts reads one that is not a list sort as A-Ö. */
  productList: z.unknown().optional(),
  /** Any value: tenant.ts reads anything but a saved true as off. */
  productConfigurator: z.unknown().optional(),
  overrides: OverrideConfigSchema,
  cms: CmsConfigSchema,
  assetPath: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});

// Inferred types from Zod schemas
export type StoreSettings = z.infer<typeof StoreSettingsSchema>;
export type ThemeColors = z.infer<typeof ThemeColorsSchema>;
export type ThemeConfig = z.infer<typeof ThemeConfigSchema>;
export type ThemeTypography = z.infer<typeof ThemeTypographySchema>;
export type ChannelSettings = z.infer<typeof ChannelSettingsSchema>;
export type BrandingConfig = z.infer<typeof BrandingConfigSchema>;
/** Wire shape, wider than the evaluable `FeatureAccess` in shared/types. */
export type FeatureAccessInput = z.infer<typeof FeatureAccessSchema>;
export type FeatureConfig = z.infer<typeof FeatureConfigSchema>;
export type SeoConfig = z.infer<typeof SeoConfigSchema>;
export type ContactConfig = z.infer<typeof ContactConfigSchema>;
export type OverrideConfig = z.infer<typeof OverrideConfigSchema>;
