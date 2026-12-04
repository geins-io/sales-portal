/**
 * Nuxt-specific Test Setup
 *
 * Extends base setup with mock endpoint registration.
 * Only loaded by the nuxt project in vitest.config.ts.
 */

import './setup';
import { vi } from 'vitest';
import { computed } from 'vue';
import { registerEndpoint } from '@nuxt/test-utils/runtime';
import type { PublicTenantConfig } from '#shared/types/tenant-config';

// Mock useLocaleMarket for all nuxt tier tests — the composable calls
// useI18n() which needs the i18n plugin installed via app.use(createI18n()).
vi.mock('../app/composables/useLocaleMarket', () => ({
  useLocaleMarket: () => ({
    currentMarket: computed(() => 'se'),
    currentLocale: computed(() => 'en'),
    localePath: (path: string) =>
      `/se/en${path.startsWith('/') ? path : '/' + path}`,
    validMarkets: computed(() => new Set(['se'])),
    getCleanPath: () => '/',
    switchLocale: vi.fn(),
    switchMarket: vi.fn(),
  }),
}));

const mockTenantConfig: PublicTenantConfig = {
  tenantId: 'test-tenant',
  hostname: 'test.example.com',
  css: '',
  mode: 'commerce',
  branding: {
    name: 'Test Store',
    watermark: 'full',
    logoUrl: '/logo.svg',
    faviconUrl: '/favicon.ico',
  },
  theme: {
    name: 'default',
    displayName: 'Default Theme',
    colors: {
      primary: 'oklch(0.205 0 0)',
      secondary: 'oklch(0.97 0 0)',
      background: 'oklch(1 0 0)',
      foreground: 'oklch(0.145 0 0)',
      primaryForeground: 'oklch(0.985 0 0)',
      secondaryForeground: 'oklch(0.205 0 0)',
    },
    radius: '0.625rem',
  },
  features: {
    search: { enabled: true },
    authentication: { enabled: true },
    cart: { enabled: true },
  },
  checkoutMode: 'custom',
  locale: 'sv-SE',
  availableLocales: ['sv-SE'],
  availableMarkets: ['se'],
  imageBaseUrl: 'https://monitor.commerce.services',
};

registerEndpoint('/api/config', () => mockTenantConfig);

// The auth-init plugin fetches the session without awaiting it. Unanswered,
// that fetch fails later and its warning lands in whichever test is running.
registerEndpoint('/api/auth/me', () => ({ user: null }));
