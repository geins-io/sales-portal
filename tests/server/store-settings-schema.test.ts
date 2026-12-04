import { describe, it, expect } from 'vitest';
import {
  StoreSettingsSchema,
  ChannelSettingsSchema,
  BrandingConfigSchema,
  ContactConfigSchema,
  SeoConfigSchema,
} from '../../server/schemas/store-settings';
import {
  deriveThemeColors,
  parseOklch,
  formatOklch,
} from '../../server/utils/theme';
import { readChannelSettings } from '../../server/utils/tenant';
import {
  generateFontCss,
  generateTenantCss,
} from '../../server/utils/tenant-css';
import { buildGoogleFontsUrl } from '#shared/utils/fonts';
import type { ThemeColors } from '../../server/schemas/store-settings';

// Full tenant mock configs inlined so tests are self-contained
const ALPHA_MOCK = {
  accountName: 'monitor',
  hostname: 'alpha.example',
  aliases: ['alpha.localhost'],
  apiKey: 'key',
  channelSettings: {
    channelId: '1|se',
    defaultLocale: 'sv-SE',
    defaultMarket: 'se',
    locales: ['sv-SE'],
    markets: ['se'],
  },
  mode: 'commerce',
  theme: {
    name: 'teal',
    displayName: 'Teal — Default',
    colors: {
      primary: 'oklch(0.47 0.13 195.71)',
      primaryForeground: 'oklch(0.985 0 0)',
      secondary: 'oklch(0.97 0.001 286.38)',
      secondaryForeground: 'oklch(0.21 0.006 285.88)',
      background: 'oklch(1 0 0)',
      foreground: 'oklch(0.145 0 0)',
      card: null,
      cardForeground: null,
      popover: null,
      popoverForeground: null,
      muted: null,
      mutedForeground: null,
      accent: null,
      accentForeground: null,
      destructive: null,
      destructiveForeground: null,
      border: null,
      input: null,
      ring: null,
      chart1: null,
      chart2: null,
      chart3: null,
      chart4: null,
      chart5: null,
      sidebar: null,
      sidebarForeground: null,
      sidebarPrimary: null,
      sidebarPrimaryForeground: null,
      sidebarAccent: null,
      sidebarAccentForeground: null,
      sidebarBorder: null,
      sidebarRing: null,
    },
    radius: '0.625rem',
    typography: {
      fontFamily: 'Inter',
      headingFontFamily: 'Inter',
      monoFontFamily: null,
    },
  },
  branding: {
    name: 'Alpha Store',
    watermark: 'minimal',
    logoUrl: 'https://placehold.co/200x60/0d9488/white?text=Tenant+A',
    logoDarkUrl: null,
    logoSymbolUrl: null,
    faviconUrl: 'https://placehold.co/32x32/0d9488/white?text=A',
    ogImageUrl: null,
  },
  features: {
    search: { enabled: true },
    cart: { enabled: true, access: 'authenticated' },
    checkout: { enabled: true, access: 'authenticated' },
    wishlist: { enabled: true, access: 'authenticated' },
    lists: { enabled: true, access: 'authenticated' },
    reorder: { enabled: true, access: 'authenticated' },
    newsletter: { enabled: true },
    orderHistory: { enabled: true, access: 'authenticated' },
    productComparison: { enabled: false },
    quotes: { enabled: false },
    mfa: { enabled: false },
  },
  seo: {
    defaultTitle: 'Alpha Store',
    titleTemplate: '%s | Alpha Store',
    defaultDescription: 'B2B sales portal for Alpha',
    defaultKeywords: null,
    robots: 'noindex, nofollow',
    googleAnalyticsId: null,
    googleTagManagerId: null,
    verification: null,
  },
  contact: {
    email: 'support@alpha.example',
    phone: '+46 8 123 456',
    address: {
      street: 'Storgatan 1',
      city: 'Stockholm',
      postalCode: '111 22',
      country: 'SE',
    },
    social: null,
  },
  overrides: null,
  createdAt: '2026-01-15T10:00:00.000Z',
  updatedAt: '2026-02-10T12:00:00.000Z',
};

const BETA_MOCK = {
  accountName: 'monitor',
  hostname: 'beta.example',
  aliases: ['beta.localhost'],
  apiKey: 'key',
  channelSettings: {
    channelId: '1|se',
    defaultLocale: 'sv-SE',
    defaultMarket: 'se',
    locales: ['sv-SE'],
    markets: ['se'],
  },
  mode: 'commerce',
  theme: {
    name: 'rose',
    displayName: 'Rose — Custom',
    colors: {
      primary: 'oklch(0.637 0.237 25.33)',
      primaryForeground: 'oklch(0.985 0 0)',
      secondary: 'oklch(0.97 0.001 286.38)',
      secondaryForeground: 'oklch(0.21 0.006 285.88)',
      background: 'oklch(1 0 0)',
      foreground: 'oklch(0.145 0 0)',
      card: null,
      cardForeground: null,
      popover: null,
      popoverForeground: null,
      muted: null,
      mutedForeground: null,
      accent: null,
      accentForeground: null,
      destructive: 'oklch(0.577 0.245 27.33)',
      destructiveForeground: null,
      border: null,
      input: null,
      ring: null,
      chart1: null,
      chart2: null,
      chart3: null,
      chart4: null,
      chart5: null,
      sidebar: null,
      sidebarForeground: null,
      sidebarPrimary: null,
      sidebarPrimaryForeground: null,
      sidebarAccent: null,
      sidebarAccentForeground: null,
      sidebarBorder: null,
      sidebarRing: null,
    },
    radius: '0.5rem',
    typography: {
      fontFamily: 'DM Sans',
      headingFontFamily: 'Carter One',
      monoFontFamily: null,
    },
  },
  branding: {
    name: 'Acme Corporation',
    watermark: 'full',
    logoUrl: 'https://placehold.co/200x60/e11d48/white?text=ACME',
    logoDarkUrl: 'https://placehold.co/200x60/fda4af/1f2937?text=ACME',
    logoSymbolUrl: null,
    faviconUrl: 'https://placehold.co/32x32/e11d48/white?text=A',
    ogImageUrl: 'https://placehold.co/1200x630/e11d48/white?text=Acme+Corp',
  },
  features: {
    search: { enabled: true },
    cart: { enabled: true, access: 'authenticated' },
    checkout: { enabled: true, access: 'authenticated' },
    wishlist: { enabled: false },
    newsletter: { enabled: true },
    orderHistory: { enabled: true, access: 'authenticated' },
    productComparison: { enabled: false },
    quotes: { enabled: true, access: { role: 'order_placer' } },
    quoteApproval: { enabled: true, access: { role: 'order_approver' } },
    mfa: { enabled: true, access: 'authenticated' },
  },
  seo: {
    defaultTitle: 'Acme Corporation',
    titleTemplate: '%s — Acme Corp',
    defaultDescription: 'Acme Corporation sales portal',
    defaultKeywords: null,
    robots: 'noindex, nofollow',
    googleAnalyticsId: null,
    googleTagManagerId: null,
    verification: null,
  },
  contact: {
    email: 'orders@acme-corp.example.com',
    phone: '+44 20 7946 0958',
    address: {
      street: '123 Commerce Street',
      city: 'London',
      postalCode: 'EC1A 1BB',
      country: 'GB',
    },
    social: {
      facebook: null,
      instagram: null,
      twitter: null,
      linkedin: 'https://linkedin.com/company/acme-corp',
      youtube: null,
    },
  },
  overrides: {
    css: {
      '--bg-btn-buy': 'oklch(0.696 0.17 162.48)',
      '--text-heading': 'oklch(0.637 0.237 25.33)',
    },
    features: {
      staffPricing: { enabled: true, access: { group: 'staff' } },
    },
  },
  createdAt: '2026-02-01T08:00:00.000Z',
  updatedAt: '2026-02-11T09:00:00.000Z',
};

describe('StoreSettingsSchema', () => {
  describe('valid input', () => {
    it('should validate alpha mock', () => {
      const result = StoreSettingsSchema.safeParse(ALPHA_MOCK);
      expect(result.success).toBe(true);
    });

    it('should validate beta mock', () => {
      const result = StoreSettingsSchema.safeParse(BETA_MOCK);
      expect(result.success).toBe(true);
    });

    it('should accept a theme without `name` (merchant API dropped the field)', () => {
      const withoutThemeName = {
        accountName: 'gamma',
        hostname: 'gamma.litium.store',
        apiKey: 'key',
        channelSettings: {
          channelId: '1|se',
          defaultLocale: 'sv-SE',
          defaultMarket: 'se',
          locales: ['sv-SE'],
          markets: ['se'],
        },
        mode: 'commerce',
        theme: {
          colors: {
            primary: 'oklch(0.55 0.03 235)',
            primaryForeground: 'oklch(0.985 0 0)',
            secondary: 'oklch(0.93 0.05 90)',
            secondaryForeground: 'oklch(0.25 0.02 235)',
            background: 'oklch(1 0 0)',
            foreground: 'oklch(0.145 0 0)',
          },
          radius: '0.625rem',
        },
        branding: { name: 'Gamma', watermark: 'minimal' },
        features: {},
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      };
      const result = StoreSettingsSchema.safeParse(withoutThemeName);
      expect(result.success).toBe(true);
    });

    it('normalises mode "catalogue" (UK spelling) to "catalog"', () => {
      const config = {
        accountName: 'acct',
        hostname: 'cat.example.com',
        apiKey: 'key',
        channelSettings: {
          channelId: '1|se',
          defaultLocale: 'sv-SE',
          defaultMarket: 'se',
          locales: ['sv-SE'],
          markets: ['se'],
        },
        mode: 'catalogue',
        theme: {
          colors: {
            primary: 'oklch(0.5 0.1 200)',
            primaryForeground: 'oklch(0.9 0 0)',
            secondary: 'oklch(0.8 0 0)',
            secondaryForeground: 'oklch(0.2 0 0)',
            background: 'oklch(1 0 0)',
            foreground: 'oklch(0.1 0 0)',
          },
        },
        branding: { name: 'Cat', watermark: 'full' },
        features: {},
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      };
      const result = StoreSettingsSchema.safeParse(config);
      expect(result.success).toBe(true);
      if (result.success) expect(result.data.mode).toBe('catalog');
    });

    it('should validate minimal required config', () => {
      const minimal = {
        accountName: 'acct',
        hostname: 'test.example.com',
        apiKey: 'key',
        channelSettings: {
          channelId: '1|se',
          defaultLocale: 'sv-SE',
          defaultMarket: 'se',
          locales: ['sv-SE'],
          markets: ['se'],
        },
        mode: 'commerce',
        theme: {
          name: 'default',
          colors: {
            primary: 'oklch(0.5 0.1 200)',
            primaryForeground: 'oklch(0.9 0 0)',
            secondary: 'oklch(0.8 0 0)',
            secondaryForeground: 'oklch(0.2 0 0)',
            background: 'oklch(1 0 0)',
            foreground: 'oklch(0.1 0 0)',
          },
        },
        branding: {
          name: 'Test',
          watermark: 'full',
        },
        features: {},
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      };
      const result = StoreSettingsSchema.safeParse(minimal);
      expect(result.success).toBe(true);
    });
  });

  describe('theme.cardBorders', () => {
    const withCardBorders = (cardBorders: unknown) => ({
      ...ALPHA_MOCK,
      theme: { ...ALPHA_MOCK.theme, cardBorders },
    });

    it('accepts the boolean the Studio toggle saves', () => {
      for (const value of [true, false]) {
        const result = StoreSettingsSchema.safeParse(withCardBorders(value));
        expect(result.success, String(value)).toBe(true);
        expect(result.data?.theme.cardBorders, String(value)).toBe(value);
      }
    });

    it('accepts a theme without cardBorders', () => {
      const result = StoreSettingsSchema.safeParse(ALPHA_MOCK);
      expect(result.success).toBe(true);
      expect(result.data?.theme.cardBorders).toBeUndefined();
    });

    it('rejects a cardBorders that is not a boolean', () => {
      for (const value of ['false', 'off', 0]) {
        const result = StoreSettingsSchema.safeParse(withCardBorders(value));
        expect(result.success, String(value)).toBe(false);
        expect(result.error?.issues[0]?.path, String(value)).toEqual([
          'theme',
          'cardBorders',
        ]);
      }
    });
  });

  describe('layout.menu', () => {
    const withMenu = (menu: unknown) => ({
      ...ALPHA_MOCK,
      layout: { menu },
    });

    it('accepts the menu type and collapsibleCategories Studio saves', () => {
      for (const menu of [
        { type: 'megaMenu', collapsibleCategories: false },
        { type: 'catalogue', collapsibleCategories: true },
        { type: null, collapsibleCategories: null },
      ]) {
        const result = StoreSettingsSchema.safeParse(withMenu(menu));
        expect(result.success, JSON.stringify(menu)).toBe(true);
        expect(result.data?.layout?.menu, JSON.stringify(menu)).toEqual(menu);
      }
    });

    it('rejects a menu type outside megaMenu and catalogue', () => {
      const result = StoreSettingsSchema.safeParse(withMenu({ type: 'mega' }));
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(['layout', 'menu', 'type']);
    });

    it('rejects a collapsibleCategories that is not a boolean', () => {
      const result = StoreSettingsSchema.safeParse(
        withMenu({ collapsibleCategories: 'true' }),
      );
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual([
        'layout',
        'menu',
        'collapsibleCategories',
      ]);
    });
  });

  describe('layout.variantSelector', () => {
    const withVariantSelector = (variantSelector: unknown) => ({
      ...ALPHA_MOCK,
      layout: { variantSelector },
    });

    it('accepts every display and grouping Studio saves, null and absent', () => {
      for (const variantSelector of [
        { display: 'panel', grouping: 'dimension' },
        { display: 'panel', grouping: 'none' },
        { display: 'dropdown', grouping: 'dimension' },
        { display: 'dropdown', grouping: 'none' },
        { display: null, grouping: null },
        {},
        null,
      ]) {
        const result = StoreSettingsSchema.safeParse(
          withVariantSelector(variantSelector),
        );
        const label = JSON.stringify(variantSelector);
        expect(result.success, label).toBe(true);
        expect(result.data?.layout?.variantSelector, label).toEqual(
          variantSelector,
        );
      }
    });

    it('rejects a display outside panel and dropdown', () => {
      const result = StoreSettingsSchema.safeParse(
        withVariantSelector({ display: 'list' }),
      );
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual([
        'layout',
        'variantSelector',
        'display',
      ]);
    });

    it('rejects a grouping outside dimension and none', () => {
      const result = StoreSettingsSchema.safeParse(
        withVariantSelector({ grouping: 'colour' }),
      );
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual([
        'layout',
        'variantSelector',
        'grouping',
      ]);
    });
  });

  describe('missing required fields', () => {
    it('should reject missing required color fields', () => {
      const incomplete = {
        accountName: 'acct',
        hostname: 'test.example.com',
        apiKey: 'key',
        channelSettings: {
          channelId: '1|se',
          defaultLocale: 'sv-SE',
          defaultMarket: 'se',
          locales: ['sv-SE'],
          markets: ['se'],
        },
        mode: 'commerce',
        theme: {
          name: 'default',
          colors: {
            primary: 'oklch(0.5 0.1 200)',
            // Missing primaryForeground, secondary, etc.
          },
        },
        branding: { name: 'Test', watermark: 'full' },
        features: {},
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      };
      const result = StoreSettingsSchema.safeParse(incomplete);
      expect(result.success).toBe(false);
    });

    it('should reject missing mode field', () => {
      const noMode = {
        accountName: 'acct',
        hostname: 'test.example.com',
        apiKey: 'key',
        channelSettings: {
          channelId: '1|se',
          defaultLocale: 'sv-SE',
          defaultMarket: 'se',
          locales: ['sv-SE'],
          markets: ['se'],
        },
        theme: {
          name: 'default',
          colors: {
            primary: 'oklch(0.5 0.1 200)',
            primaryForeground: 'oklch(0.9 0 0)',
            secondary: 'oklch(0.8 0 0)',
            secondaryForeground: 'oklch(0.2 0 0)',
            background: 'oklch(1 0 0)',
            foreground: 'oklch(0.1 0 0)',
          },
        },
        branding: { name: 'Test', watermark: 'full' },
        features: {},
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      };
      const result = StoreSettingsSchema.safeParse(noMode);
      expect(result.success).toBe(false);
    });

    it('should reject missing branding.watermark', () => {
      const noWatermark = {
        accountName: 'acct',
        hostname: 'test.example.com',
        apiKey: 'key',
        channelSettings: {
          channelId: '1|se',
          defaultLocale: 'sv-SE',
          defaultMarket: 'se',
          locales: ['sv-SE'],
          markets: ['se'],
        },
        mode: 'commerce',
        theme: {
          name: 'default',
          colors: {
            primary: 'oklch(0.5 0.1 200)',
            primaryForeground: 'oklch(0.9 0 0)',
            secondary: 'oklch(0.8 0 0)',
            secondaryForeground: 'oklch(0.2 0 0)',
            background: 'oklch(1 0 0)',
            foreground: 'oklch(0.1 0 0)',
          },
        },
        branding: { name: 'Test' },
        features: {},
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      };
      const result = StoreSettingsSchema.safeParse(noWatermark);
      expect(result.success).toBe(false);
    });
  });

  describe('color coercion at the schema boundary', () => {
    it('should coerce hex colors to oklch', () => {
      const hexColors = {
        accountName: 'acct',
        hostname: 'test.example.com',
        apiKey: 'key',
        channelSettings: {
          channelId: '1|se',
          defaultLocale: 'sv-SE',
          defaultMarket: 'se',
          locales: ['sv-SE'],
          markets: ['se'],
        },
        mode: 'commerce',
        theme: {
          name: 'default',
          colors: {
            primary: '#ff0000',
            primaryForeground: '#ffffff',
            secondary: '#00ff00',
            secondaryForeground: '#000000',
            background: '#ffffff',
            foreground: '#000000',
          },
        },
        branding: { name: 'Test', watermark: 'full' },
        features: {},
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      };
      const result = StoreSettingsSchema.safeParse(hexColors);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.theme.colors.primary).toMatch(
          /^oklch\([\d.]+ [\d.]+ [\d.]+\)$/,
        );
      }
    });

    it('should coerce rgb colors to oklch', () => {
      const config = {
        accountName: 'acct',
        hostname: 'test.example.com',
        apiKey: 'key',
        channelSettings: {
          channelId: '1|se',
          defaultLocale: 'sv-SE',
          defaultMarket: 'se',
          locales: ['sv-SE'],
          markets: ['se'],
        },
        mode: 'commerce',
        theme: {
          name: 'default',
          colors: {
            primary: 'rgb(255, 0, 0)',
            primaryForeground: 'oklch(0.9 0 0)',
            secondary: 'oklch(0.8 0 0)',
            secondaryForeground: 'oklch(0.2 0 0)',
            background: 'oklch(1 0 0)',
            foreground: 'oklch(0.1 0 0)',
          },
        },
        branding: { name: 'Test', watermark: 'full' },
        features: {},
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      };
      const result = StoreSettingsSchema.safeParse(config);
      expect(result.success).toBe(true);
    });

    it('still rejects unparseable garbage', () => {
      const config = {
        accountName: 'acct',
        hostname: 'test.example.com',
        apiKey: 'key',
        channelSettings: {
          channelId: '1|se',
          defaultLocale: 'sv-SE',
          defaultMarket: 'se',
          locales: ['sv-SE'],
          markets: ['se'],
        },
        mode: 'commerce',
        theme: {
          name: 'default',
          colors: {
            primary: 'not-a-color',
            primaryForeground: 'oklch(0.9 0 0)',
            secondary: 'oklch(0.8 0 0)',
            secondaryForeground: 'oklch(0.2 0 0)',
            background: 'oklch(1 0 0)',
            foreground: 'oklch(0.1 0 0)',
          },
        },
        branding: { name: 'Test', watermark: 'full' },
        features: {},
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      };
      const result = StoreSettingsSchema.safeParse(config);
      expect(result.success).toBe(false);
    });
  });

  describe('feature access variants', () => {
    it('should accept features with string access', () => {
      const config = createMinimalConfig({
        features: {
          cart: { enabled: true, access: 'authenticated' },
          search: { enabled: true, access: 'all' },
        },
      });
      const result = StoreSettingsSchema.safeParse(config);
      expect(result.success).toBe(true);
    });

    // Backwards compatibility: { group }, { accountType }, { permission } and
    // { role } are retired from FeatureAccess but must still parse, or
    // parseStoreSettingsResilient would strip the access leaf and open the
    // feature to everyone. They are normalised to { enabled: false } in
    // buildTenantConfig instead.
    it('should accept features with object access', () => {
      const config = createMinimalConfig({
        features: {
          quotes: { enabled: true, access: { role: 'order_placer' } },
          staffPricing: { enabled: true, access: { group: 'staff' } },
          enterprise: { enabled: true, access: { accountType: 'enterprise' } },
        },
      });
      const result = StoreSettingsSchema.safeParse(config);
      expect(result.success).toBe(true);
    });

    it('should accept features without access (defaults to all)', () => {
      const config = createMinimalConfig({
        features: {
          search: { enabled: true },
          newsletter: { enabled: false },
        },
      });
      const result = StoreSettingsSchema.safeParse(config);
      expect(result.success).toBe(true);
    });

    it('accepts a bare-boolean feature alongside object features and normalizes it', () => {
      const config = createMinimalConfig({
        features: {
          newsletter: false,
          search: true,
          cart: { enabled: true, access: 'authenticated' },
        },
      });
      const result = StoreSettingsSchema.safeParse(config);
      expect(result.success).toBe(true);
      if (result.success) {
        // Bare booleans normalize to the canonical { enabled } object shape.
        expect(result.data.features.newsletter).toEqual({ enabled: false });
        expect(result.data.features.search).toEqual({ enabled: true });
        expect(result.data.features.cart).toEqual({
          enabled: true,
          access: 'authenticated',
        });
      }
    });

    it.each(['enabled', 'disabled', true, false] as const)(
      'keeps the quoteRequests choice %s of the Studio quotes card',
      (choice) => {
        const result = StoreSettingsSchema.safeParse(
          createMinimalConfig({
            features: { quotes: { enabled: true, quoteRequests: choice } },
          }),
        );
        expect(result.success && result.data.features.quotes).toEqual({
          enabled: true,
          quoteRequests: choice,
        });
      },
    );

    it('refuses a quoteRequests value other than enabled, disabled, true or false', () => {
      const result = StoreSettingsSchema.safeParse(
        createMinimalConfig({
          features: { quotes: { enabled: true, quoteRequests: 'yes' } },
        }),
      );
      expect(result.success).toBe(false);
    });

    it.each(['enabled', 'disabled', true, false] as const)(
      'keeps the quoteConversation choice %s of the Studio quotes card',
      (choice) => {
        const result = StoreSettingsSchema.safeParse(
          createMinimalConfig({
            features: { quotes: { enabled: true, quoteConversation: choice } },
          }),
        );
        expect(result.success && result.data.features.quotes).toEqual({
          enabled: true,
          quoteConversation: choice,
        });
      },
    );

    it('refuses a quoteConversation value other than enabled, disabled, true or false', () => {
      const result = StoreSettingsSchema.safeParse(
        createMinimalConfig({
          features: { quotes: { enabled: true, quoteConversation: 'yes' } },
        }),
      );
      expect(result.success).toBe(false);
    });

    it('rejects a feature whose value is neither a boolean nor a valid object', () => {
      const config = createMinimalConfig({
        features: {
          newsletter: 'yes',
        },
      });
      const result = StoreSettingsSchema.safeParse(config);
      expect(result.success).toBe(false);
    });
  });
});

describe('SeoConfigSchema defaultKeywords normalization', () => {
  function parseKeywords(input: unknown) {
    const result = SeoConfigSchema.safeParse({ defaultKeywords: input });
    if (!result.success) return result;
    return result.data.defaultKeywords;
  }

  it('splits the merchant API comma-separated string into an array', () => {
    expect(parseKeywords('shoes,boots,sneakers')).toEqual([
      'shoes',
      'boots',
      'sneakers',
    ]);
  });

  it('trims whitespace around each keyword and drops empties', () => {
    expect(parseKeywords(' shoes , boots ,, sneakers , ')).toEqual([
      'shoes',
      'boots',
      'sneakers',
    ]);
  });

  it('returns an empty array for an empty string (blank Studio field)', () => {
    expect(parseKeywords('')).toEqual([]);
  });

  it('accepts a string array for back-compat and re-trims it', () => {
    expect(parseKeywords([' shoes ', 'boots'])).toEqual(['shoes', 'boots']);
  });

  it('splits comma-joined entries inside an array too', () => {
    expect(parseKeywords(['shoes,boots', 'sneakers'])).toEqual([
      'shoes',
      'boots',
      'sneakers',
    ]);
  });

  it('preserves explicit null', () => {
    expect(parseKeywords(null)).toBeNull();
  });

  it('leaves the field absent when omitted', () => {
    const result = SeoConfigSchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.defaultKeywords).toBeUndefined();
    }
  });
});

describe('SeoConfigSchema verification', () => {
  function parseVerification(input: unknown) {
    const result = SeoConfigSchema.safeParse({ verification: input });
    if (!result.success) return result;
    return result.data.verification;
  }

  it('accepts the merchant API flat Google Search Console token string', () => {
    expect(parseVerification('test-verify-abc123')).toBe('test-verify-abc123');
  });

  it('preserves explicit null and leaves the field absent when omitted', () => {
    expect(parseVerification(null)).toBeNull();
    const result = SeoConfigSchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.verification).toBeUndefined();
    }
  });
});

describe('StoreSettingsSchema seo with real merchant API shape', () => {
  // Mirrors the live merchant API payload observed for another tenant:
  // keywords sent as a comma string, blank description, empty title template.
  function withSeo(seo: unknown) {
    return {
      accountName: 'acct',
      hostname: 'real.litium.store',
      apiKey: 'key',
      channelSettings: {
        channelId: '1|se',
        defaultLocale: 'sv-SE',
        defaultMarket: 'se',
        locales: ['sv-SE'],
        markets: ['se'],
      },
      mode: 'commerce' as const,
      theme: {
        colors: {
          primary: 'oklch(0.5 0.1 200)',
          primaryForeground: 'oklch(0.9 0 0)',
          secondary: 'oklch(0.8 0 0)',
          secondaryForeground: 'oklch(0.2 0 0)',
          background: 'oklch(1 0 0)',
          foreground: 'oklch(0.1 0 0)',
        },
      },
      branding: { name: 'Real', watermark: 'minimal' as const },
      features: {},
      seo,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
  }

  it('parses a seo block whose defaultKeywords is a comma string', () => {
    const result = StoreSettingsSchema.safeParse(
      withSeo({
        defaultTitle: 'Tinas Default',
        titleTemplate: '',
        defaultDescription: '',
        defaultKeywords: 'test,test2,test3',
        robots: 'noindex, nofollow',
      }),
    );
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.seo?.defaultKeywords).toEqual([
        'test',
        'test2',
        'test3',
      ]);
      // Title and the rest survive alongside the (previously dropped) keywords.
      expect(result.data.seo?.defaultTitle).toBe('Tinas Default');
      expect(result.data.seo?.robots).toBe('noindex, nofollow');
    }
  });

  it('parses a seo block that only carries a title (elproman shape)', () => {
    const result = StoreSettingsSchema.safeParse(
      withSeo({ defaultTitle: 'Produktsortiment på Elproman' }),
    );
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.seo?.defaultTitle).toBe(
        'Produktsortiment på Elproman',
      );
    }
  });

  it('parses the full alpha shape: flat verification token + analytics IDs', () => {
    const result = StoreSettingsSchema.safeParse(
      withSeo({
        defaultTitle: 'Alpha Store',
        defaultKeywords: 'test,test2,test3',
        googleAnalyticsId: 'G-TEST12345',
        googleTagManagerId: 'GTM-TEST99',
        verification: 'test-verify-abc123',
      }),
    );
    expect(result.success).toBe(true);
    if (result.success) {
      // Flat verification token survives instead of being stripped as a type
      // mismatch, and renders as the google-site-verification meta.
      expect(result.data.seo?.verification).toBe('test-verify-abc123');
      expect(result.data.seo?.googleAnalyticsId).toBe('G-TEST12345');
      expect(result.data.seo?.googleTagManagerId).toBe('GTM-TEST99');
      expect(result.data.seo?.defaultKeywords).toEqual([
        'test',
        'test2',
        'test3',
      ]);
    }
  });
});

describe('BrandingConfigSchema URL validation', () => {
  const basebranding = { name: 'Test Store', watermark: 'full' as const };

  describe('logoUrl', () => {
    it('accepts a valid https URL', () => {
      const result = BrandingConfigSchema.safeParse({
        ...basebranding,
        logoUrl: 'https://cdn.example.com/logo.png',
      });
      expect(result.success).toBe(true);
    });

    it('accepts a valid http URL', () => {
      const result = BrandingConfigSchema.safeParse({
        ...basebranding,
        logoUrl: 'http://cdn.example.com/logo.png',
      });
      expect(result.success).toBe(true);
    });

    it('accepts null', () => {
      const result = BrandingConfigSchema.safeParse({
        ...basebranding,
        logoUrl: null,
      });
      expect(result.success).toBe(true);
    });

    it('accepts undefined (field omitted)', () => {
      const result = BrandingConfigSchema.safeParse({ ...basebranding });
      expect(result.success).toBe(true);
    });

    it('rejects javascript: protocol', () => {
      const result = BrandingConfigSchema.safeParse({
        ...basebranding,
        logoUrl: 'javascript:alert(1)',
      });
      expect(result.success).toBe(false);
    });

    it('rejects empty string', () => {
      const result = BrandingConfigSchema.safeParse({
        ...basebranding,
        logoUrl: '',
      });
      expect(result.success).toBe(false);
    });
  });

  describe('all five URL fields reject unsafe values', () => {
    const urlFields = [
      'logoUrl',
      'logoDarkUrl',
      'logoSymbolUrl',
      'faviconUrl',
      'ogImageUrl',
    ] as const;

    for (const field of urlFields) {
      it(`${field}: rejects javascript: URL`, () => {
        const result = BrandingConfigSchema.safeParse({
          ...basebranding,
          [field]: 'javascript:alert(1)',
        });
        expect(result.success).toBe(false);
      });

      it(`${field}: rejects empty string`, () => {
        const result = BrandingConfigSchema.safeParse({
          ...basebranding,
          [field]: '',
        });
        expect(result.success).toBe(false);
      });

      it(`${field}: accepts https URL`, () => {
        const result = BrandingConfigSchema.safeParse({
          ...basebranding,
          [field]: 'https://cdn.example.com/asset.png',
        });
        expect(result.success).toBe(true);
      });

      it(`${field}: accepts null`, () => {
        const result = BrandingConfigSchema.safeParse({
          ...basebranding,
          [field]: null,
        });
        expect(result.success).toBe(true);
      });

      it(`${field}: accepts undefined`, () => {
        const result = BrandingConfigSchema.safeParse({
          ...basebranding,
          [field]: undefined,
        });
        expect(result.success).toBe(true);
      });
    }
  });

  // The five social URLs are parsed by the same `SafeUrlSchema` as the branding
  // ones, so the same boundary holds for them — but nothing asserted it, and
  // the coverage map records `contact.social.*.empty` as a state production
  // cannot produce. That claim needs this, not a sentence.
  describe('all five social URL fields reject unsafe values', () => {
    const socialFields = [
      'facebook',
      'instagram',
      'twitter',
      'linkedin',
      'youtube',
    ] as const;

    for (const field of socialFields) {
      it(`social.${field}: rejects javascript: URL`, () => {
        const result = ContactConfigSchema.safeParse({
          social: { [field]: 'javascript:alert(1)' },
        });
        expect(result.success).toBe(false);
      });

      it(`social.${field}: rejects empty string`, () => {
        const result = ContactConfigSchema.safeParse({
          social: { [field]: '' },
        });
        expect(result.success).toBe(false);
      });

      it(`social.${field}: accepts https URL`, () => {
        const result = ContactConfigSchema.safeParse({
          social: { [field]: 'https://example.com/alpha' },
        });
        expect(result.success).toBe(true);
      });

      it(`social.${field}: accepts null`, () => {
        const result = ContactConfigSchema.safeParse({
          social: { [field]: null },
        });
        expect(result.success).toBe(true);
      });
    }
  });
});

describe('deriveThemeColors', () => {
  const coreColors: ThemeColors = {
    primary: 'oklch(0.47 0.13 195.71)',
    primaryForeground: 'oklch(0.985 0 0)',
    secondary: 'oklch(0.97 0.001 286.38)',
    secondaryForeground: 'oklch(0.21 0.006 285.88)',
    background: 'oklch(1 0 0)',
    foreground: 'oklch(0.145 0 0)',
  };

  it('should derive all 26 optional colors from 6 core', () => {
    const result = deriveThemeColors(coreColors);

    // 32 standard color keys + 11 surface keys (topBarBackground,
    // footerBackground, navBarBackground, siteBackground,
    // buttonBackground, buttonPurchaseBackground, topBarText,
    // footerText, navBarText, buttonText, buttonPurchaseText) that pass
    // through unchanged.
    const keys = Object.keys(result);
    expect(keys).toHaveLength(43);
    const surfaceKeys = new Set([
      'topBarBackground',
      'footerBackground',
      'navBarBackground',
      'siteBackground',
      'buttonBackground',
      'buttonPurchaseBackground',
      'topBarText',
      'footerText',
      'navBarText',
      'buttonText',
      'buttonPurchaseText',
    ]);
    for (const key of keys) {
      // Surface colors collapse to '' when the tenant did not set them.
      // The standard 32 must always resolve to a non-empty string.
      const value = result[key as keyof typeof result];
      expect(typeof value).toBe('string');
      if (!surfaceKeys.has(key)) {
        expect(value).toBeTruthy();
      }
    }
  });

  it('should preserve API-provided non-null values', () => {
    const withOverrides: ThemeColors = {
      ...coreColors,
      destructive: 'oklch(0.577 0.245 27.33)',
      card: 'oklch(0.99 0 0)',
    };
    const result = deriveThemeColors(withOverrides);
    expect(result.destructive).toBe('oklch(0.577 0.245 27.33)');
    expect(result.card).toBe('oklch(0.99 0 0)');
  });

  it('should derive card from background when null', () => {
    const result = deriveThemeColors(coreColors);
    expect(result.card).toBe(coreColors.background);
  });

  it('should derive cardForeground from foreground when null', () => {
    const result = deriveThemeColors(coreColors);
    expect(result.cardForeground).toBe(coreColors.foreground);
  });

  it('should derive popover from background when null', () => {
    const result = deriveThemeColors(coreColors);
    expect(result.popover).toBe(coreColors.background);
  });

  it('should derive accent from secondary when null', () => {
    const result = deriveThemeColors(coreColors);
    expect(result.accent).toBe(coreColors.secondary);
  });

  it('should derive accentForeground from secondaryForeground when null', () => {
    const result = deriveThemeColors(coreColors);
    expect(result.accentForeground).toBe(coreColors.secondaryForeground);
  });

  it('should derive destructive to standard red when null', () => {
    const result = deriveThemeColors(coreColors);
    expect(result.destructive).toBe('oklch(0.577 0.245 27.325)');
  });

  it('should derive destructiveForeground to white when null', () => {
    const result = deriveThemeColors(coreColors);
    expect(result.destructiveForeground).toBe('oklch(0.985 0 0)');
  });

  it('should derive sidebarPrimary from primary when null', () => {
    const result = deriveThemeColors(coreColors);
    expect(result.sidebarPrimary).toBe(coreColors.primary);
  });

  it('should derive sidebarPrimaryForeground from primaryForeground when null', () => {
    const result = deriveThemeColors(coreColors);
    expect(result.sidebarPrimaryForeground).toBe(coreColors.primaryForeground);
  });

  it('should generate valid OKLCH for derived muted/border/ring/chart colors', () => {
    const result = deriveThemeColors(coreColors);
    const oklchPattern = /^oklch\(\s*[\d.]+\s+[\d.]+\s+[\d.]+\s*\)$/;
    expect(result.muted).toMatch(oklchPattern);
    expect(result.mutedForeground).toMatch(oklchPattern);
    expect(result.border).toMatch(oklchPattern);
    expect(result.ring).toMatch(oklchPattern);
    expect(result.chart1).toMatch(oklchPattern);
    expect(result.chart5).toMatch(oklchPattern);
    expect(result.sidebar).toMatch(oklchPattern);
  });
});

describe('parseOklch / formatOklch', () => {
  it('should round-trip a valid OKLCH value', () => {
    const input = 'oklch(0.500 0.130 195.710)';
    const parsed = parseOklch(input);
    expect(parsed.l).toBeCloseTo(0.5);
    expect(parsed.c).toBeCloseTo(0.13);
    expect(parsed.h).toBeCloseTo(195.71);

    const formatted = formatOklch(parsed.l, parsed.c, parsed.h);
    expect(formatted).toBe('oklch(0.500 0.130 195.710)');
  });

  it('should clamp values', () => {
    const formatted = formatOklch(1.5, -0.1, 400);
    expect(formatted).toBe('oklch(1.000 0.000 40.000)');
  });

  it('should handle zero values', () => {
    const formatted = formatOklch(0, 0, 0);
    expect(formatted).toBe('oklch(0.000 0.000 0.000)');
  });
});

describe('readChannelSettings', () => {
  it('keeps the channel, locale and market fields under their API names', () => {
    const result = readChannelSettings({
      channelId: '2|se',
      channelName: 'monitor.store',
      defaultHostName: 'beta.sales-portal.geins.dev',
      hostNames: ['beta.sales-portal.geins.dev', 'beta.example'],
      defaultLocale: 'sv-SE',
      defaultMarket: 'se',
      locales: ['sv-SE'],
      markets: ['se'],
    });

    expect(result).toEqual({
      channelId: '2|se',
      defaultLocale: 'sv-SE',
      defaultMarket: 'se',
      locales: ['sv-SE'],
      markets: ['se'],
    });
  });

  it("keeps the channel's display name", () => {
    const result = readChannelSettings({
      channelId: '1|se',
      channelDisplayName: 'Acme Components',
      defaultLocale: 'sv-SE',
      defaultMarket: 'se',
    });

    expect(result.channelDisplayName).toBe('Acme Components');
  });

  it.each([undefined, null])(
    'should read locales/markets sent as %s as empty lists',
    (value) => {
      const result = readChannelSettings({
        channelId: '1|se',
        defaultLocale: 'sv-SE',
        defaultMarket: 'se',
        locales: value,
        markets: value,
      });

      expect(result.locales).toEqual([]);
      expect(result.markets).toEqual([]);
    },
  );
});

describe('ChannelSettingsSchema channelDisplayName', () => {
  const channel = {
    channelId: '1|se',
    defaultLocale: 'sv-SE',
    defaultMarket: 'se',
  };

  it('keeps a display name', () => {
    expect(
      ChannelSettingsSchema.parse({ ...channel, channelDisplayName: 'Acme' })
        .channelDisplayName,
    ).toBe('Acme');
  });

  it('is optional', () => {
    expect(ChannelSettingsSchema.parse(channel).channelDisplayName).toBe(
      undefined,
    );
  });

  // channelSettings is a fatal path: a value the schema refused would take
  // the whole storefront down instead of falling back to today's name.
  it.each([null, 42, {}])('reads %s as no display name', (value) => {
    const parsed = ChannelSettingsSchema.safeParse({
      ...channel,
      channelDisplayName: value,
    });

    expect(parsed.success).toBe(true);
    expect(parsed.data?.channelDisplayName).toBeUndefined();
  });
});

describe('ChannelSettingsSchema channelId', () => {
  const channel = {
    defaultLocale: 'sv-SE',
    defaultMarket: 'se',
  };

  it.each(['1|se', '|', '1|se|x'])('accepts %s', (channelId) => {
    expect(
      ChannelSettingsSchema.safeParse({ ...channel, channelId }).success,
    ).toBe(true);
  });

  it('reads absent locales and markets as empty lists', () => {
    const parsed = ChannelSettingsSchema.parse({
      ...channel,
      channelId: '1|se',
    });
    expect(parsed.locales).toEqual([]);
    expect(parsed.markets).toEqual([]);
  });

  // Today's channel without a tld did not resolve either: the split left no tld.
  it.each(['1', ''])('rejects %s, which has no tld', (channelId) => {
    expect(
      ChannelSettingsSchema.safeParse({ ...channel, channelId }).success,
    ).toBe(false);
  });
});

describe('generateFontCss', () => {
  it('should generate all three font vars for full typography', () => {
    const css = generateFontCss({
      fontFamily: 'DM Sans',
      headingFontFamily: 'Carter One',
      monoFontFamily: 'Fira Code',
    });
    expect(css).toContain("--font-family: 'DM Sans'");
    expect(css).toContain("--heading-font-family: 'Carter One'");
    expect(css).toContain("--mono-font-family: 'Fira Code'");
  });

  it('should fall back heading to fontFamily when headingFontFamily is null', () => {
    const css = generateFontCss({
      fontFamily: 'Inter',
      headingFontFamily: null,
      monoFontFamily: null,
    });
    expect(css).toContain("--font-family: 'Inter'");
    expect(css).toContain("--heading-font-family: 'Inter'");
    expect(css).not.toContain('--mono-font-family');
  });

  it('should return empty string for null typography', () => {
    expect(generateFontCss(null)).toBe('');
    expect(generateFontCss(undefined)).toBe('');
  });

  it('should include sans-serif fallback stack for body/heading fonts', () => {
    const css = generateFontCss({
      fontFamily: 'Roboto',
    });
    expect(css).toContain('ui-sans-serif, system-ui, sans-serif');
  });

  it('should include monospace fallback stack for mono font', () => {
    const css = generateFontCss({
      fontFamily: 'Inter',
      monoFontFamily: 'JetBrains Mono',
    });
    expect(css).toContain(
      "'JetBrains Mono', ui-monospace, 'SFMono-Regular', monospace",
    );
  });
});

describe('generateTenantCss with typography', () => {
  const minimalColors = deriveThemeColors({
    primary: 'oklch(0.5 0.1 200)',
    primaryForeground: 'oklch(0.9 0 0)',
    secondary: 'oklch(0.8 0 0)',
    secondaryForeground: 'oklch(0.2 0 0)',
    background: 'oklch(1 0 0)',
    foreground: 'oklch(0.1 0 0)',
  });

  it('should include font vars when typography is provided', () => {
    const css = generateTenantCss('test', minimalColors, '0.5rem', null, {
      fontFamily: 'DM Sans',
      headingFontFamily: 'Carter One',
    });
    expect(css).toContain("--font-family: 'DM Sans'");
    expect(css).toContain("--heading-font-family: 'Carter One'");
    expect(css).toContain("[data-theme='test']");
  });

  it('should not include font vars when typography is null', () => {
    const css = generateTenantCss('test', minimalColors, '0.5rem', null, null);
    expect(css).not.toContain('--font-family');
    expect(css).not.toContain('--heading-font-family');
  });
});

describe('buildGoogleFontsUrl', () => {
  it('should build URL with single font family', () => {
    const url = buildGoogleFontsUrl({ fontFamily: 'Inter' });
    expect(url).not.toBeNull();
    const parsed = new URL(url!);
    expect(parsed.origin).toBe('https://fonts.googleapis.com');
    expect(parsed.pathname).toBe('/css2');
    expect(parsed.searchParams.getAll('family')).toEqual([
      'Inter:wght@300;400;500;600;700',
    ]);
    expect(parsed.searchParams.get('display')).toBe('swap');
  });

  it('should build URL with multiple font families', () => {
    const url = buildGoogleFontsUrl({
      fontFamily: 'DM Sans',
      headingFontFamily: 'Carter One',
    });
    expect(url).not.toBeNull();
    const parsed = new URL(url!);
    const families = parsed.searchParams.getAll('family');
    expect(families).toContain('DM Sans:wght@300;400;500;600;700');
    expect(families).toContain('Carter One:wght@300;400;500;600;700');
    expect(parsed.searchParams.get('display')).toBe('swap');
  });

  it('should deduplicate when heading equals body font', () => {
    const url = buildGoogleFontsUrl({
      fontFamily: 'Inter',
      headingFontFamily: 'Inter',
    });
    // Should only have one "family=Inter" param
    const matches = url!.match(/family=Inter/g);
    expect(matches).toHaveLength(1);
  });

  it('should include mono font in URL', () => {
    const url = buildGoogleFontsUrl({
      fontFamily: 'Inter',
      monoFontFamily: 'Fira Code',
    });
    expect(url).not.toBeNull();
    const parsed = new URL(url!);
    const families = parsed.searchParams.getAll('family');
    expect(families).toContain('Fira Code:wght@300;400;500;600;700');
  });

  it('should return null for null/undefined typography', () => {
    expect(buildGoogleFontsUrl(null)).toBeNull();
    expect(buildGoogleFontsUrl(undefined)).toBeNull();
  });

  it('should encode spaces as + in font names', () => {
    const url = buildGoogleFontsUrl({ fontFamily: 'Playfair Display' });
    expect(url).toContain('family=Playfair+Display');
    expect(url).not.toContain('family=Playfair Display');
  });
});

// Helper to create minimal valid config for testing
describe('StoreSettingsSchema timezone', () => {
  it('accepts an IANA zone name', () => {
    const result = StoreSettingsSchema.safeParse(
      createMinimalConfig({ timezone: 'Europe/Stockholm' }),
    );

    expect(result.success).toBe(true);
    expect(result.success && result.data.timezone).toBe('Europe/Stockholm');
  });

  it('accepts UTC, which Intl.supportedValuesOf omits', () => {
    const result = StoreSettingsSchema.safeParse(
      createMinimalConfig({ timezone: 'UTC' }),
    );

    expect(result.success).toBe(true);
  });

  it.each(['+01:00', '-0500', '+00:00'])(
    'rejects the UTC offset %s, which cannot express DST',
    (offset) => {
      const result = StoreSettingsSchema.safeParse(
        createMinimalConfig({ timezone: offset }),
      );

      expect(result.success).toBe(false);
    },
  );

  it('rejects a zone name that does not exist', () => {
    const result = StoreSettingsSchema.safeParse(
      createMinimalConfig({ timezone: 'Europe/Atlantis' }),
    );

    expect(result.success).toBe(false);
  });

  it('leaves timezone undefined when absent, substituting no zone', () => {
    const result = StoreSettingsSchema.safeParse(createMinimalConfig());

    expect(result.success).toBe(true);
    expect(result.success && result.data.timezone).toBeUndefined();
  });
});

function createMinimalConfig(overrides: Record<string, unknown> = {}) {
  return {
    accountName: 'acct',
    hostname: 'test.example.com',
    apiKey: 'key',
    channelSettings: {
      channelId: '1|se',
      defaultLocale: 'sv-SE',
      defaultMarket: 'se',
      locales: ['sv-SE'],
      markets: ['se'],
    },
    mode: 'commerce',
    theme: {
      name: 'default',
      colors: {
        primary: 'oklch(0.5 0.1 200)',
        primaryForeground: 'oklch(0.9 0 0)',
        secondary: 'oklch(0.8 0 0)',
        secondaryForeground: 'oklch(0.2 0 0)',
        background: 'oklch(1 0 0)',
        foreground: 'oklch(0.1 0 0)',
      },
    },
    branding: { name: 'Test', watermark: 'full' },
    features: {},
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}
