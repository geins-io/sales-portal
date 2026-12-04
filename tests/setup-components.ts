/**
 * Component Test Setup (jsdom environment)
 *
 * Extends base setup with useTenant mock for component tests.
 * Much faster than full Nuxt environment — no registerEndpoint needed.
 */

import './setup';
import { vi, beforeEach, afterEach } from 'vitest';
import { enableAutoUnmount } from '@vue/test-utils';
import { ref, computed, type Ref } from 'vue';
import type { PublicTenantConfig } from '#shared/types/tenant-config';
import { createPinia, setActivePinia } from 'pinia';

// Exported ref so individual component tests can toggle catalog mode
// without duplicating the full useTenant mock.
export const mockIsCatalogMode = ref(false);

// Exported ref so component tests can drive the tenant's operating timezone.
// Undefined is the real default — a tenant that has not set one gets no
// `timeZone` Intl option at all, so dates render in the runtime's own zone.
export const mockTenantTimezone = ref<string | undefined>(undefined);

// Exported ref so component tests can give the tenant an asset library base.
// Empty is the real default until the channel carries the CDN host.
export const mockAssetBaseUrl = ref('');

// Exported ref so component tests can drive the VAT-display preference.
// PriceDisplay (and every component that renders it) calls useVatDisplay,
// so it must be mocked at the setup tier. Defaults to incl-VAT.
// Backed on globalThis: the setup file can be evaluated as both a setupFile
// and an imported module (two instances). Anchoring the ref
// on globalThis guarantees the vi.mock factory and the test import share ONE ref.
const vatGlobal = globalThis as unknown as { __mockShowIncVat?: Ref<boolean> };
export const mockShowIncVat: Ref<boolean> = (vatGlobal.__mockShowIncVat ??=
  ref(true));

// Every mounted component is unmounted after its test. One left mounted keeps
// rendering on the shared mocks the later tests in the file change.
enableAutoUnmount(afterEach);

// One Pinia instance, so stores work without Nuxt. This runs when the setup
// file is evaluated, NOT before each test — the comment here used to say
// otherwise — so every test in a file shares whatever a store holds. A spec
// that writes store state (the auth user, say) has to reset it in beforeEach;
// without that, a test passes or fails on whichever test ran before it, and
// inserting a test in the middle changes the result of one it never touched.
setActivePinia(createPinia());

// Mock Nuxt head composables — they require a Nuxt instance that the
// component tier doesn't have. Auto-imports resolve to the #app/composables/head
// module, so mock both the module and the globals.
vi.mock('#app/composables/head', () => ({
  useHead: vi.fn(),
  useHeadSafe: vi.fn(),
  useServerHead: vi.fn(),
  useServerHeadSafe: vi.fn(),
  useSeoMeta: vi.fn(),
  useServerSeoMeta: vi.fn(),
  injectHead: vi.fn(),
}));
vi.stubGlobal('useHead', vi.fn());
vi.stubGlobal('useHeadSafe', vi.fn());
vi.stubGlobal('useSeoMeta', vi.fn());

// Site config holds the tenant site URL the SEO links are absolute on; it
// needs a Nuxt instance too.
vi.mock('#site-config/app', () => ({
  useSiteConfig: () => ({ url: 'https://test.example' }),
}));

// Mock vue-i18n — useI18n requires app.use(createI18n()) which isn't available
// in the component tier. Return a passthrough `t` function.
vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) => {
      if (params) {
        let result = key;
        for (const [k, v] of Object.entries(params)) {
          result = result.replace(`{${k}}`, String(v));
        }
        return result;
      }
      return key;
    },
    locale: ref('en'),
  }),
}));

// Mock useRouter / useRoute — Nuxt composables need useNuxtApp() which is unavailable
// in the component tier. Provide a lightweight mock instead.
const mockRouter = {
  push: vi.fn(() => Promise.resolve()),
  replace: vi.fn(() => Promise.resolve()),
  go: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
  // Returns an unregister fn, matching vue-router's afterEach signature.
  afterEach: vi.fn(() => () => {}),
  currentRoute: ref({
    path: '/',
    params: {},
    query: {},
    hash: '',
    fullPath: '/',
    name: 'index',
    matched: [],
    redirectedFrom: undefined,
    meta: {},
  }),
};

vi.stubGlobal('useRouter', () => mockRouter);
vi.stubGlobal('useRoute', () => mockRouter.currentRoute.value);
// navigateTo is a Nuxt global that runs during component setup when a canonical
// correction or entity recovery fires. Stub it as a no-op so component tests
// that do not exercise navigation behavior do not crash. Tests that assert
// specific navigateTo calls override this with their own vi.stubGlobal/vi.mock
// before mounting (per-test stubs always win over setup-level stubs).
vi.stubGlobal(
  'navigateTo',
  vi.fn(() => Promise.resolve()),
);
vi.stubGlobal(
  '$fetch',
  vi.fn(() => Promise.resolve(null)),
);

// Mock Nuxt's router composables (auto-imports resolve to #app/composables/router).
// navigateTo is included so component setup-level calls (canonical correction,
// entity recovery) do not hit the real Nuxt implementation, which requires a live
// Nuxt instance. Individual test files that assert specific navigateTo calls
// override this via their own vi.mock before mounting.
vi.mock('#app/composables/router', () => ({
  useRouter: () => mockRouter,
  useRoute: () => mockRouter.currentRoute.value,
  navigateTo: vi.fn(() => Promise.resolve()),
  abortNavigation: vi.fn(),
  addRouteMiddleware: vi.fn(),
  defineNuxtRouteMiddleware: (fn: unknown) => fn,
  onBeforeRouteLeave: vi.fn(),
  onBeforeRouteUpdate: vi.fn(),
  setPageLayout: vi.fn(),
}));

// Mock useState — Nuxt's SSR-friendly shared state needs a Nuxt instance the
// component tier lacks. Return a STABLE ref per key (Map-backed) so repeated
// useState(key) calls in one test share one ref, mirroring real Nuxt. State is
// cleared between tests to avoid cross-test leakage. Auto-imports resolve to
// #app/composables/state plus the global, so stub both.
const stateStore = new Map<string, Ref<unknown>>();
function mockUseState<T>(key?: string, init?: () => T): Ref<T> {
  const k = key ?? '$default';
  if (!stateStore.has(k)) {
    stateStore.set(k, ref(init ? init() : undefined));
  }
  return stateStore.get(k) as Ref<T>;
}
vi.stubGlobal('useState', mockUseState);
vi.mock('#app/composables/state', () => ({ useState: mockUseState }));
beforeEach(() => stateStore.clear());

// Mock useLocaleMarket — URL-based locale/market routing composable
vi.mock('../app/composables/useLocaleMarket', () => ({
  useLocaleMarket: () => ({
    currentMarket: computed(() => 'se'),
    currentLocale: computed(() => 'en'),
    // External URLs pass through, as in localePath in app/composables/useLocaleMarket.ts.
    localePath: (path: string) =>
      /^(https?:)?\/\//.test(path)
        ? path
        : `/se/en${path.startsWith('/') ? path : '/' + path}`,
    localeQuery: computed(() => ({ locale: 'en', market: 'se' })),
    validMarkets: computed(() => new Set(['se'])),
    getCleanPath: () => '/',
    switchLocale: vi.fn(),
    switchMarket: vi.fn(),
  }),
}));

// Mock useTenant with the same data as setup-nuxt.ts registerEndpoint
vi.mock('../app/composables/useTenant', () => {
  const tenant: Ref<PublicTenantConfig> = ref({
    tenantId: 'test-tenant',
    hostname: 'test.example.com',
    css: '',
    mode: 'commerce',
    checkoutMode: 'custom',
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
    cms: {
      slots: {
        portal_hero: {
          family: 'Portal (Customer logged in)',
          areaName: 'Above Content',
        },
        frontpage_content: {
          family: 'Frontpage',
          areaName: 'Content',
        },
      },
    },
    locale: 'sv-SE',
    availableLocales: ['sv-SE'],
    availableMarkets: [],
    imageBaseUrl: 'https://monitor.commerce.services',
  });

  return {
    useTenant: () => ({
      tenant,
      tenantId: computed(() => tenant.value?.tenantId ?? ''),
      hostname: computed(() => tenant.value?.hostname ?? ''),
      isLoading: ref(false),
      error: ref(null),
      refresh: vi.fn(),
      theme: computed(() => tenant.value?.theme),
      branding: computed(() => tenant.value?.branding),
      logoUrl: computed(() => tenant.value?.branding?.logoUrl ?? '/logo.svg'),
      rawLogoUrl: computed(() => tenant.value?.branding?.logoUrl ?? null),
      logoDarkUrl: computed(() => tenant.value?.branding?.logoDarkUrl ?? null),
      logoSymbolUrl: computed(
        () => tenant.value?.branding?.logoSymbolUrl ?? null,
      ),
      faviconUrl: computed(
        () => tenant.value?.branding?.faviconUrl ?? '/favicon.ico',
      ),
      ogImageUrl: computed(() => tenant.value?.branding?.ogImageUrl ?? null),
      brandName: computed(
        () => tenant.value?.branding?.name ?? tenant.value?.tenantId ?? 'Store',
      ),
      mode: computed(() => tenant.value?.mode ?? 'commerce'),
      timezone: computed(() => mockTenantTimezone.value),
      isCatalogMode: computed(() => mockIsCatalogMode.value),
      watermark: computed(() => tenant.value?.branding?.watermark ?? 'full'),
      availableLocales: computed(() => ['sv']),
      availableMarkets: computed(() => []),
      market: computed(() => ''),
      imageBaseUrl: computed(() => 'https://monitor.commerce.services'),
      assetBaseUrl: computed(() => mockAssetBaseUrl.value),
      features: computed(() => tenant.value?.features),
      contact: computed(() => null),
      hasFeature: (name: string) => {
        const f = tenant.value?.features?.[name];
        return f ? f.enabled : false;
      },
      isFeatureConfigured: (name: string) => {
        return name in (tenant.value?.features ?? {});
      },
      suspense: () => Promise.resolve(),
    }),
    useTenantTheme: () => ({
      colors: computed(() => tenant.value?.theme?.colors),
      typography: computed(() => undefined),
      radius: computed(() => tenant.value?.theme?.radius),
      getColor: () => '',
      primaryColor: computed(() => 'oklch(0.205 0 0)'),
      secondaryColor: computed(() => 'oklch(0.97 0 0)'),
      backgroundColor: computed(() => 'oklch(1 0 0)'),
      foregroundColor: computed(() => 'oklch(0.145 0 0)'),
    }),
  };
});

// Component tests default to permissive access: this answers true for every
// feature key, so a spec that only needs a component to render does not have
// to configure `features` at all.
//
// A spec that asserts what a feature value does must escape it, and the escape
// is `vi.unmock('…/app/composables/useFeatureAccess')` at the top of that file
// — which is file-scoped, so it changes nothing for anyone else. Replacing it
// with another file-level vi.mock does not count: a blanket answer swapped for
// a blanket answer binds no key and the fixture drives nothing. Un-mocked, a
// `features` fixture reaches the component through the real useFeatureAccess
// and canAccessFeature, which is what lets the coverage map hang
// `drives: 'field'` on the test.
// The configurator answers as for a signed-in buyer.
vi.mock('../app/composables/useFeatureAccess', async () => {
  const { resolveProductPageType } =
    await import('../app/utils/product-page-type');
  return {
    useFeatureAccess: () => ({
      canAccess: (_featureName: string) => true,
      canConfigure: () => true,
      canRequestQuotes: () => true,
      canWriteInQuoteConversation: () => true,
      pageTypeOf: (product: { configurable?: boolean } | null | undefined) =>
        resolveProductPageType(product, { authenticated: true }),
    }),
  };
});

// VAT-display preference. Defaults to incl-VAT; tests drive it via the
// exported mockShowIncVat ref above.
vi.mock('../app/composables/useVatDisplay', () => ({
  useVatDisplay: () => ({
    showIncVat: computed(() => mockShowIncVat.value),
    setShowIncVat: vi.fn(),
    toggle: vi.fn(),
  }),
}));
