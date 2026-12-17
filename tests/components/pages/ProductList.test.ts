import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  assert,
} from 'vitest';
import {
  ref,
  defineComponent,
  h,
  Suspense,
  toValue,
  type PropType,
  type Component,
  type MaybeRefOrGetter,
} from 'vue';
import { flushPromises } from '@vue/test-utils';
import { mountComponent, type MountOptionsFor } from '../../utils/component';
import ProductList from '../../../app/components/pages/ProductList.vue';
import { useTenant } from '../../../app/composables/useTenant';
import type { ListSort } from '../../../shared/utils/filters';
import type { PrimaryRead } from '../../../app/composables/useEntityUrlRecovery';

// ProductList uses `await useFetch(...)` so its setup is async. The top-level
// await makes the component require a Suspense parent to render. Wrap it
// here and flush promises so tests can observe the resolved state.
async function mountProductList(
  props: { type: 'category' | 'brand'; alias: string },
  mountOptions: MountOptionsFor<Component> = {},
) {
  // The wrapper closes over `props` instead of redeclaring them through
  // `Object.keys`, so they are checked against ProductList's own props.
  const Wrapper = defineComponent({
    setup() {
      return () =>
        h(Suspense, null, {
          default: () => h(ProductList, props),
        });
    },
  });
  const wrapper = mountComponent(Wrapper, mountOptions);
  mountedWrappers.push(wrapper);
  await flushPromises();
  return wrapper;
}

/**
 * Every wrapper this file mounts, so the afterEach below can take them down.
 *
 * A test that writes to the shared tenant ref (the CMS cases at the bottom do)
 * makes every wrapper still mounted from an earlier test re-render, and a
 * Suspense wrapper whose subtree has already been torn down throws
 * `Cannot read properties of null (reading 'subTree')` when it does. Vitest
 * reports those as unhandled errors, not failures: the run said `22 passed`
 * and `42 errors`, and exited 1. Unmounting after each test is what keeps the
 * exit code honest.
 */
const mountedWrappers: Array<{ unmount: () => void }> = [];

// --- Mocks ---

// navigateTo + settle are the redirect/recovery boundaries. The PLP issues a
// real 301 (navigateTo) for a same-prefix differing canonical SERVER SIDE ONLY,
// and hands its primary read to settle on both server and client. Both are
// mocked as spies and asserted against; assertions watch the spies, never real
// navigation. What settle decides is covered in
// tests/composables/useEntityUrlRecovery.test.ts.
const { navigateToMock, settleMock, replaceMock } = vi.hoisted(() => ({
  navigateToMock: vi.fn(() => Promise.resolve()),
  settleMock: vi.fn<
    (read: PrimaryRead, isMissing: () => boolean, path: string) => Promise<void>
  >(() => Promise.resolve()),
  // Shared router.replace spy so URL-sync assertions can read the query the
  // PLP writes. The component auto-imports useRouter from
  // #app/composables/router; both that module mock and the global stub below
  // hand back this same spy so the assertion sees the real call.
  replaceMock: vi.fn(),
}));

vi.stubGlobal('navigateTo', navigateToMock);
vi.mock('../../../app/composables/useEntityUrlRecovery', () => ({
  useEntityUrlRecovery: () => ({
    settle: (...args: Parameters<typeof settleMock>) => settleMock(...args),
  }),
}));

const mockProductsData = ref<Record<string, unknown> | null>(null);
const mockFiltersData = ref<Record<string, unknown> | null>(null);
const mockPageInfo = ref<Record<string, unknown> | null>(null);
const mockPageInfoError = ref(null);
const mockPageInfoStatus = ref('idle');
const mockProductsStatus = ref('idle');

// CMS areas keyed by the areaName the tenant config names for the slot. The
// component builds that name from `tenant.cms.slots`, so answering on it is
// what binds these assertions to the config rather than to a handed-over area.
const mockCmsAreas = new Map<string, { containers: unknown[] }>();

type AreaQuery = {
  areaName?: string;
  categoryIds?: string;
  brandAlias?: string;
};

function resolveAreaQuery(
  options?: Record<string, unknown>,
): AreaQuery | undefined {
  const raw = options?.query;
  if (raw != null && typeof raw === 'object' && 'value' in raw) {
    return (raw as { value: AreaQuery }).value;
  }
  return raw as AreaQuery | undefined;
}

const mockUseFetch = vi.fn(
  (urlOrFn: unknown, _options?: Record<string, unknown>) => {
    const url = typeof urlOrFn === 'function' ? urlOrFn() : urlOrFn;
    if (typeof url === 'string' && url.includes('/api/cms/area')) {
      const areaName = resolveAreaQuery(_options)?.areaName;
      return {
        data: ref(
          areaName !== undefined ? (mockCmsAreas.get(areaName) ?? null) : null,
        ),
        status: ref('success'),
        error: ref(null),
        pending: ref(false),
        refresh: vi.fn(),
        execute: vi.fn(),
      };
    }
    if (typeof url === 'string' && url.includes('/products')) {
      return {
        data: mockProductsData,
        status: mockProductsStatus,
        error: ref(null),
        pending: ref(false),
        refresh: vi.fn(),
        execute: vi.fn(),
      };
    }
    if (typeof url === 'string' && url.includes('/filters')) {
      return {
        data: mockFiltersData,
        status: ref('idle'),
        error: ref(null),
        pending: ref(false),
        refresh: vi.fn(),
        execute: vi.fn(),
      };
    }
    // pageInfo fetch
    return {
      data: mockPageInfo,
      status: mockPageInfoStatus,
      error: mockPageInfoError,
      pending: ref(false),
      refresh: vi.fn(),
      execute: vi.fn(),
    };
  },
);

vi.mock('#app/composables/fetch', () => ({
  useFetch: (...args: Parameters<typeof mockUseFetch>) => mockUseFetch(...args),
}));

// Override the global useLocaleMarket mock so localePath prepends the
// /se/sv prefix used by the live-verified canonical fixtures below. The
// real localePath re-adds the current /{market}/{locale}/ prefix to the
// locale-free path returned by the route helpers.
vi.mock('../../../app/composables/useLocaleMarket', () => ({
  useLocaleMarket: () => ({
    currentMarket: { value: 'se' },
    currentLocale: { value: 'sv' },
    localePath: (path: string) =>
      `/se/sv${path.startsWith('/') ? path : '/' + path}`,
    localeQuery: { value: {} },
    getCleanPath: () => '/',
    switchLocale: vi.fn(),
    switchMarket: vi.fn(),
  }),
}));

vi.mock('#app/composables/head', () => ({
  useHead: vi.fn(),
  useHeadSafe: vi.fn(),
  useServerHead: vi.fn(),
  useServerHeadSafe: vi.fn(),
  useSeoMeta: vi.fn(),
  useServerSeoMeta: vi.fn(),
  injectHead: vi.fn(),
}));

vi.stubGlobal('useFetch', mockUseFetch);
// useState (used by useLocaleAlternates) needs a live Nuxt instance that the
// component tier does not provide. Stub it with a plain ref-backed store so
// the setup runs to completion and the canonical replaceState block executes.
const { stubUseState } = vi.hoisted(() => ({
  // A plain { value } box is enough; useLocaleAlternates only reads/writes
  // `.value`. Avoids needing Vue's ref inside the hoisted (pre-import) factory.
  stubUseState: (_key: string, init?: () => unknown) => ({
    value: typeof init === 'function' ? init() : undefined,
  }),
}));
vi.stubGlobal('useState', stubUseState);
vi.mock('#app/composables/state', () => ({ useState: stubUseState }));
vi.stubGlobal('useHead', vi.fn());
vi.stubGlobal('useSeoMeta', vi.fn());
vi.stubGlobal('useSchemaOrg', vi.fn());
// Shared defineItemList spy so the JSON-LD migration test can read the exact
// ItemList args the component built (the SFC auto-imports defineItemList from
// @unhead/schema-org/vue, so the module mock and the global stub must share one
// spy instance).
const { defineItemListMock } = vi.hoisted(() => ({
  defineItemListMock: vi.fn(
    (
      _input: MaybeRefOrGetter<{
        itemListElement: Array<{ url?: string | undefined }>;
      }>,
    ) => ({}),
  ),
}));
vi.stubGlobal(
  'defineBreadcrumb',
  vi.fn(() => ({})),
);
vi.stubGlobal('defineItemList', defineItemListMock);

// Mock @unhead/schema-org/vue helpers (auto-imported by Nuxt)
vi.mock('@unhead/schema-org/vue', () => ({
  defineBreadcrumb: vi.fn(() => ({})),
  defineItemList: (...args: Parameters<typeof defineItemListMock>) =>
    defineItemListMock(...args),
}));

// Mock nuxt-schema-org runtime composable (auto-imported by Nuxt unimport).
const { schemaOrgComposablePath: plpSchemaOrgPath } = vi.hoisted(() => {
  const nodeModule = require.resolve('nuxt-schema-org/schema'); // exported subpath
  // Forward slashes: require.resolve answers with backslashes on Windows.
  const pkgRoot = nodeModule
    .replaceAll('\\', '/')
    .replace(/\/dist\/schema\..*$/, '');
  return {
    schemaOrgComposablePath: `${pkgRoot}/dist/runtime/app/composables/useSchemaOrg`,
  };
});
vi.mock(plpSchemaOrgPath, () => ({
  useSchemaOrg: vi.fn(),
}));
vi.stubGlobal(
  'useSeoLinks',
  vi.fn(() => ({ seoLinks: ref([]) })),
);
vi.stubGlobal(
  'useCookie',
  vi.fn(() => ref('grid')),
);
vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }));

const mockRouter = {
  push: vi.fn(),
  replace: replaceMock,
  go: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
  // useLocaleAlternates registers a router.afterEach hook on the client;
  // without this the composable throws before the canonical rewrite runs.
  afterEach: vi.fn(),
};
vi.stubGlobal('useRouter', () => mockRouter);
// useLocaleAlternates auto-imports useRouter/useRoute from #app/composables/router
// (not the global stub) and registers an afterEach hook; override the module mock
// so that router carries afterEach and the canonical rewrite block is reached. The
// route object is shared/mutable so setRoutePath() below can drive the component's
// current path per test.
const { plpRoute } = vi.hoisted(() => ({
  plpRoute: {
    path: '/foder',
    params: { slug: ['foder'] },
    query: {},
    hash: '',
    fullPath: '/foder',
    name: 'slug',
  },
}));
vi.mock('#app/composables/router', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: replaceMock,
    go: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    afterEach: vi.fn(),
  }),
  useRoute: () => plpRoute,
  navigateTo: (...args: Parameters<typeof navigateToMock>) =>
    navigateToMock(...args),
}));
vi.stubGlobal('useRoute', () => ({
  path: '/foder',
  params: { slug: ['foder'] },
  query: {},
  hash: '',
  fullPath: '/foder',
  name: 'slug',
}));

// Stub useDebounceFn from VueUse
vi.mock('@vueuse/core', () => ({
  useDebounceFn: (fn: (...args: unknown[]) => void) => fn,
}));

// Module-level refs so existing tests keep true defaults and the visibility
// describe block can flip them without affecting other describes.
// Mirrors the pattern in VatDisplaySwitcher.test.ts: declare refs at module
// scope, reference them inside vi.mock factory closures (factories run at
// runtime, not at hoist time, so ref() is available).
const mockShowPrice = ref(true);
const mockShowStock = ref(true);

vi.mock('../../../app/composables/usePriceVisibility', () => ({
  usePriceVisibility: () => ({ showPrice: mockShowPrice }),
}));

vi.mock('../../../app/composables/useStockVisibility', () => ({
  useStockVisibility: () => ({ showStock: mockShowStock }),
}));

const stubs = {
  ProductListHeader: {
    template: '<div data-testid="plp-header" />',
    props: ['pageInfo', 'breadcrumbs'],
  },
  ProductActiveFilters: {
    template: '<div data-testid="plp-active-filters" />',
    props: ['filters', 'facets'],
  },
  ProductListToolbar: {
    template: '<div data-testid="plp-toolbar"><slot name="filters" /></div>',
    props: [
      'resultCount',
      'sortValue',
      'sortOptions',
      'viewMode',
      'filterText',
      'hasActiveFilters',
    ],
  },
  ProductFilters: {
    template: '<div data-testid="plp-filters" />',
    props: ['facets', 'modelValue'],
  },
  ProductListSkeleton: {
    template: '<div data-testid="plp-loading" />',
    props: ['viewMode'],
  },
  PagesProductListSkeleton: {
    template: '<div data-testid="plp-loading" />',
    props: ['viewMode'],
  },
  ProductCard: {
    template: '<div data-testid="product-card" />',
    props: ['product', 'variant'],
  },
  SharedProductCard: {
    template: '<div data-testid="product-card" />',
    props: ['product', 'variant'],
  },
  EmptyState: {
    template: "<div :data-testid=\"$attrs['data-testid'] || 'empty-state'\" />",
    props: ['icon', 'title', 'description'],
  },
  SharedEmptyState: {
    template: "<div :data-testid=\"$attrs['data-testid'] || 'empty-state'\" />",
    props: ['icon', 'title', 'description'],
  },
  NumberedPagination: {
    template: '<div data-testid="pagination" />',
    props: ['currentPage', 'totalPages'],
  },
  SharedNumberedPagination: {
    template: '<div data-testid="pagination" />',
    props: ['currentPage', 'totalPages'],
  },
};

const categoryProps = {
  type: 'category' as const,
  alias: 'foder',
};

// Default pageInfo — a valid resolved category/brand. Tests that want to
// assert 404 behavior override this with null/invalid shapes.
const VALID_PAGE_INFO = {
  id: 1,
  name: 'Test Category',
  alias: 'foder',
  canonicalUrl: '/se/sv/foder',
};

describe('ProductList.vue', () => {
  beforeEach(() => {
    mockProductsData.value = null;
    mockFiltersData.value = null;
    mockPageInfo.value = { ...VALID_PAGE_INFO };
    mockProductsStatus.value = 'idle';
    mockUseFetch.mockClear();
    navigateToMock.mockClear();
    settleMock.mockClear();
    replaceMock.mockClear();
    mockCmsAreas.clear();
  });

  afterEach(() => {
    while (mountedWrappers.length > 0) mountedWrappers.pop()?.unmount();
  });

  /**
   * The two CMS zones resolve `CMS_SLOTS.PRODUCT_LIST_TOP` / `_BOTTOM` against
   * the tenant config and fetch whatever area those slots name. The spec
   * mounted the component but never touched that path: the keys were never
   * configured and no area ever rendered, so the "no zone" case was green for
   * the wrong reason.
   *
   * `useCmsSlot` is left unmocked here and the fetch stub answers on the
   * areaName the config produced, so pointing a slot elsewhere turns the
   * matching case red. That is what makes these assertions about the config.
   */
  describe('cms zones above and below the grid', () => {
    const TOP_AREA = 'PLP Top';
    const BOTTOM_AREA = 'PLP Bottom';

    const cmsStubs = {
      ...stubs,
      CmsWidgetArea: {
        template: '<div class="cms-area" />',
        props: ['containers'],
      },
    };

    function configureSlots(slots: Record<string, unknown>) {
      const { tenant } = useTenant();
      const current = tenant.value;
      assert.isDefined(current);
      tenant.value = { ...current, cms: { slots } };
    }

    function configureBothZones() {
      configureSlots({
        product_list_top: { family: 'Category', areaName: TOP_AREA },
        product_list_bottom: { family: 'Category', areaName: BOTTOM_AREA },
      });
    }

    it('renders the top zone for the area product_list_top names', async () => {
      configureBothZones();
      mockCmsAreas.set(TOP_AREA, { containers: [{ id: 'top' }] });

      const wrapper = await mountProductList(categoryProps, {
        global: { stubs: cmsStubs },
      });

      expect(wrapper.find('[data-testid="plp-cms-top"]').exists()).toBe(true);
      // The bottom slot is configured too, and its area has no content — so
      // this also says the two zones are resolved separately.
      expect(wrapper.find('[data-testid="plp-cms-bottom"]').exists()).toBe(
        false,
      );
    });

    it('renders no top zone when product_list_top names another area', async () => {
      configureSlots({
        product_list_top: { family: 'Category', areaName: 'Somewhere Else' },
      });
      mockCmsAreas.set(TOP_AREA, { containers: [{ id: 'top' }] });

      const wrapper = await mountProductList(categoryProps, {
        global: { stubs: cmsStubs },
      });

      expect(wrapper.find('[data-testid="plp-cms-top"]').exists()).toBe(false);
    });

    it('renders the bottom zone for the area product_list_bottom names', async () => {
      configureBothZones();
      mockCmsAreas.set(BOTTOM_AREA, { containers: [{ id: 'bottom' }] });

      const wrapper = await mountProductList(categoryProps, {
        global: { stubs: cmsStubs },
      });

      expect(wrapper.find('[data-testid="plp-cms-bottom"]').exists()).toBe(
        true,
      );
      expect(wrapper.find('[data-testid="plp-cms-top"]').exists()).toBe(false);
    });

    it('places both zones outside the page column, reaching the screen edge', async () => {
      configureBothZones();
      mockCmsAreas.set(TOP_AREA, { containers: [{ id: 'top' }] });
      mockCmsAreas.set(BOTTOM_AREA, { containers: [{ id: 'bottom' }] });

      const wrapper = await mountProductList(categoryProps, {
        global: {
          stubs: {
            ...cmsStubs,
            CmsWidgetArea: {
              template:
                '<div class="cms-area" :data-full-bleed="String(fullBleed)" />',
              props: { containers: Array, fullBleed: Boolean },
            },
          },
        },
      });

      for (const id of ['plp-cms-top', 'plp-cms-bottom']) {
        const zone = wrapper.find(`[data-testid="${id}"]`);
        expect(zone.attributes('data-full-bleed')).toBe('true');
        expect(zone.element.closest('.content-column')).toBeNull();
      }
      const header = wrapper.find('[data-testid="plp-header"]');
      expect(header.element.closest('.content-column')).not.toBeNull();
    });

    /** The CMS query has to carry the page, or a filtered collection never
     *  resolves. Only this page's own category goes out: Geins returns one
     *  collection and the lowest id wins, so sending an ancestor lets a parent's
     *  collection shadow the one filtered to this category. */
    it('sends its own category id, never its ancestors', async () => {
      configureBothZones();
      mockPageInfo.value = {
        ...VALID_PAGE_INFO,
        id: 12,
        ancestors: [
          { name: 'A', canonicalUrl: '/se/sv/c/a' },
          { name: 'B', canonicalUrl: '/se/sv/c/a/b' },
        ],
      };

      await mountProductList(categoryProps, { global: { stubs: cmsStubs } });

      const areaCalls = mockUseFetch.mock.calls.filter(
        ([url]) => typeof url === 'string' && url.includes('/api/cms/area'),
      );
      expect(areaCalls.length).toBeGreaterThan(0);
      for (const [, options] of areaCalls) {
        const query = resolveAreaQuery(options);
        expect(query?.categoryIds).toBe('12');
        expect(query?.brandAlias).toBeUndefined();
      }
    });

    it('sends the brand alias as page context on a brand list', async () => {
      configureBothZones();

      await mountProductList(
        { type: 'brand' as const, alias: 'kraftbo' },
        { global: { stubs: cmsStubs } },
      );

      const areaCalls = mockUseFetch.mock.calls.filter(
        ([url]) => typeof url === 'string' && url.includes('/api/cms/area'),
      );
      expect(areaCalls.length).toBeGreaterThan(0);
      for (const [, options] of areaCalls) {
        const query = resolveAreaQuery(options);
        expect(query?.brandAlias).toBe('kraftbo');
        expect(query?.categoryIds).toBeUndefined();
      }
    });

    it('renders no bottom zone when product_list_bottom names another area', async () => {
      configureSlots({
        product_list_bottom: { family: 'Category', areaName: 'Somewhere Else' },
      });
      mockCmsAreas.set(BOTTOM_AREA, { containers: [{ id: 'bottom' }] });

      const wrapper = await mountProductList(categoryProps, {
        global: { stubs: cmsStubs },
      });

      expect(wrapper.find('[data-testid="plp-cms-bottom"]').exists()).toBe(
        false,
      );
    });
  });

  describe('content-miss recovery (Problem B)', () => {
    async function setRoutePath(path: string): Promise<{
      restore: () => void;
    }> {
      const router = (
        (await import('#app/composables/router')) as unknown as {
          useRoute: () => { path: string };
        }
      ).useRoute() as { path: string };
      const originalPath = router.path;
      router.path = path;
      return { restore: () => (router.path = originalPath) };
    }

    it('hands settle its listing read and the route path', async () => {
      const { restore } = await setRoutePath('/se/sv/c/old-category');

      try {
        await mountProductList(categoryProps, { global: { stubs } });
        expect(settleMock).toHaveBeenCalledTimes(1);
        const [read, , path] = settleMock.mock.calls[0]!;
        expect(read.error).toBe(mockPageInfoError);
        expect(read.status).toBe(mockPageInfoStatus);
        expect(path).toBe('/se/sv/c/old-category');
      } finally {
        restore();
      }
    });

    it('counts a read without a listing id as missing', async () => {
      await mountProductList(categoryProps, { global: { stubs } });
      const isMissing = settleMock.mock.calls[0]![1];

      expect(isMissing()).toBe(false);
      mockPageInfo.value = { ...VALID_PAGE_INFO, id: undefined };
      expect(isMissing()).toBe(true);
      mockPageInfo.value = null;
      expect(isMissing()).toBe(true);
    });

    it('does not navigate when the listing loads on its canonical', async () => {
      // Route path must equal the normalized canonical so the canonical-correction
      // block is a genuine no-op (routable === path). Without this, samePrefix
      // returns true (bSeg.length < 2 for '/foder') and the correction fires
      // navigateTo as a side effect, meaning the test does not verify "normal
      // load = zero navigation".
      //
      // localePath(categoryPath('/se/sv/foder'))
      //   -> localePath('/c/foder')  -> '/se/sv/c/foder'
      const router = (
        (await import('#app/composables/router')) as unknown as {
          useRoute: () => { path: string };
        }
      ).useRoute() as { path: string };
      const originalPath = router.path;
      router.path = '/se/sv/c/foder';

      mockPageInfo.value = { ...VALID_PAGE_INFO };

      try {
        await mountProductList(categoryProps, { global: { stubs } });

        expect(navigateToMock).not.toHaveBeenCalled();
      } finally {
        router.path = originalPath;
      }
    });
  });

  // The canonical 301 is SERVER-SIDE ONLY. A client-side
  // navigateTo({ replace: true }) re-ran the non-awaited product/filter fetches
  // mid-navigation; under that burst the Geins-backed list endpoints
  // intermittently 503'd and the errored response blanked the grid until a
  // manual reload. In the unit env import.meta.server is false (client), so the
  // redirect must NOT fire and the products must still render. The
  // redirect-TARGET logic (prefix-less -> /c/|/b/, loop guard, cross-locale
  // guard) is unit tested against canonicalListRedirectTarget in
  // tests/unit/route-helpers.test.ts.
  describe('canonical URL self-correction (server-side only)', () => {
    async function setRoutePath(path: string): Promise<{
      restore: () => void;
    }> {
      const router = (
        (await import('#app/composables/router')) as unknown as {
          useRoute: () => { path: string };
        }
      ).useRoute() as { path: string };
      const originalPath = router.path;
      router.path = path;
      return { restore: () => (router.path = originalPath) };
    }

    it('does not issue a client-side redirect when the canonical differs, and still renders products', async () => {
      const { restore } = await setRoutePath('/se/sv/c/grenror');
      mockPageInfo.value = {
        ...VALID_PAGE_INFO,
        canonicalUrl: '/se/sv/material/grenror',
      };
      mockProductsData.value = {
        products: [{ productId: '1', name: 'Product 1', alias: 'product-1' }],
        count: 1,
      };

      try {
        const wrapper = await mountProductList(categoryProps, {
          global: { stubs },
        });
        expect(navigateToMock).not.toHaveBeenCalled();
        expect(wrapper.findAll('[data-testid="product-card"]').length).toBe(1);
      } finally {
        restore();
      }
    });

    it('does not issue a client-side redirect for a differing brand canonical', async () => {
      const { restore } = await setRoutePath('/se/sv/b/acme');
      mockPageInfo.value = {
        ...VALID_PAGE_INFO,
        canonicalUrl: '/se/sv/varumarke/acme',
      };

      try {
        await mountProductList(
          { type: 'brand' as const, alias: 'acme' },
          { global: { stubs } },
        );
        expect(navigateToMock).not.toHaveBeenCalled();
      } finally {
        restore();
      }
    });
  });

  describe('JSON-LD ItemList url migration', () => {
    it('builds the ItemList product url via productPath (prefix-correct)', async () => {
      mockProductsData.value = {
        products: [{ productId: '1', name: 'Product 1', alias: 'product-1' }],
        count: 1,
      };
      mockProductsStatus.value = 'success';

      defineItemListMock.mockClear();

      await mountProductList(categoryProps, { global: { stubs } });

      const arg = defineItemListMock.mock.calls[0]?.[0];
      assert.isDefined(arg);
      const elements = toValue(arg).itemListElement;
      // productPath('/product-1') -> '/p/product-1', localePath -> '/se/sv/p/product-1'
      expect(elements[0]?.url).toBe('/se/sv/p/product-1');
    });
  });

  describe('rendering states', () => {
    it('renders loading skeleton while products are pending', async () => {
      mockProductsData.value = null;
      mockFiltersData.value = null;
      mockProductsStatus.value = 'pending';

      const wrapper = await mountProductList(categoryProps, {
        global: { stubs },
      });

      expect(wrapper.exists()).toBe(true);
      expect(wrapper.find('[data-testid="plp-loading"]').exists()).toBe(true);
    });

    it('renders empty state when fetch completes with empty products', async () => {
      mockProductsData.value = { products: [], count: 0 };
      mockFiltersData.value = { filters: { facets: [] } };
      mockProductsStatus.value = 'success';

      const wrapper = await mountProductList(categoryProps, {
        global: { stubs },
      });

      expect(wrapper.exists()).toBe(true);
      expect(wrapper.find('[data-testid="plp-empty"]').exists()).toBe(true);
    });

    it('renders product cards when fetch returns products', async () => {
      mockProductsData.value = {
        products: [
          { productId: '1', name: 'Product 1' },
          { productId: '2', name: 'Product 2' },
        ],
        count: 2,
      };
      mockFiltersData.value = { filters: { facets: [] } };
      mockProductsStatus.value = 'success';

      const wrapper = await mountProductList(categoryProps, {
        global: { stubs },
      });

      expect(wrapper.exists()).toBe(true);
      expect(wrapper.findAll('[data-testid="product-card"]').length).toBe(2);
    });

    it('handles brand resolution type correctly', async () => {
      mockProductsData.value = { products: [], count: 0 };
      mockProductsStatus.value = 'success';

      const brandProps = {
        type: 'brand' as const,
        alias: 'atlas-copco',
      };

      const wrapper = await mountProductList(brandProps, {
        global: { stubs },
      });

      expect(wrapper.exists()).toBe(true);
    });
  });

  describe('pagination', () => {
    it('shows pagination when totalCount > 0', async () => {
      mockProductsData.value = {
        products: [{ productId: '1', name: 'Product 1' }],
        count: 25,
      };
      mockProductsStatus.value = 'success';

      const wrapper = await mountProductList(categoryProps, {
        global: { stubs },
      });

      expect(wrapper.find('[data-testid="pagination"]').exists()).toBe(true);
    });

    it('hides pagination when totalCount is 0', async () => {
      mockProductsData.value = { products: [], count: 0 };
      mockProductsStatus.value = 'success';

      const wrapper = await mountProductList(categoryProps, {
        global: { stubs },
      });

      expect(wrapper.find('[data-testid="pagination"]').exists()).toBe(false);
    });
  });

  describe('filter visibility: price and stock facet exclusion', () => {
    // Three-facet fixture: Price, StockStatus, and a plain Brand facet.
    const facetsWithPriceAndStock = {
      filters: {
        facets: [
          {
            filterId: 'Price',
            type: 'Price',
            label: 'Price',
            group: 'Price',
            values: [
              {
                _id: 'price_100',
                count: 10,
                facetId: 'Price',
                parentId: null,
                label: 'Under 100',
                order: 0,
                hidden: false,
              },
            ],
          },
          {
            filterId: 'StockStatus',
            type: 'StockStatus',
            label: 'Stock status',
            group: 'StockStatus',
            values: [
              {
                _id: 'in_stock',
                count: 5,
                facetId: 'StockStatus',
                parentId: null,
                label: 'In stock',
                order: 0,
                hidden: false,
              },
            ],
          },
          {
            filterId: 'Brand',
            type: 'Brand',
            label: 'Brand',
            group: 'Brand',
            values: [
              {
                _id: 'brand_acme',
                count: 3,
                facetId: 'Brand',
                parentId: null,
                label: 'Acme',
                order: 0,
                hidden: false,
              },
            ],
          },
        ],
      },
    };

    beforeEach(() => {
      mockShowPrice.value = false;
      mockShowStock.value = false;
      mockFiltersData.value = facetsWithPriceAndStock;
      mockProductsData.value = { products: [], count: 0 };
      mockProductsStatus.value = 'success';
    });

    afterEach(() => {
      mockShowPrice.value = true;
      mockShowStock.value = true;
    });

    it('(a) excludes Price and StockStatus facets from ProductFilters when both are hidden', async () => {
      const capturedProps: Array<{ facets: Array<{ filterId: string }> }> = [];
      const capturingStubs = {
        ...stubs,
        ProductFilters: defineComponent({
          template: '<div data-testid="plp-filters" />',
          props: {
            facets: {
              type: Array as PropType<Array<{ filterId: string }>>,
              default: () => [],
            },
            modelValue: { type: Object, default: undefined },
          },
          setup(props) {
            capturedProps.push({ facets: props.facets });
            return {};
          },
        }),
      };

      await mountProductList(categoryProps, {
        global: { stubs: capturingStubs },
      });

      // At least one render captured facets
      expect(capturedProps.length).toBeGreaterThan(0);
      const lastCapture = capturedProps[capturedProps.length - 1];
      assert.isDefined(lastCapture);
      const facetIds = lastCapture.facets.map((f) => f.filterId);

      expect(facetIds).not.toContain('Price');
      expect(facetIds).not.toContain('StockStatus');
      expect(facetIds).toContain('Brand');
    });

    it('(b) strips Price and StockStatus keys from filterState when URL query contains them', async () => {
      // plpRoute is the shared mutable object returned by the module-mocked
      // useRoute(). Mutating its query here seeds the URL state that
      // restoreFiltersFromQuery() reads at component setup time.
      const savedQuery = plpRoute.query;
      plpRoute.query = {
        Price: 'price_100',
        StockStatus: 'in_stock',
        Brand: 'brand_acme',
      } as Record<string, string>;

      try {
        const capturedFilters: Array<{
          filters: Record<string, string[]>;
        }> = [];
        const capturingStubs = {
          ...stubs,
          ProductActiveFilters: defineComponent({
            template: '<div data-testid="plp-active-filters" />',
            props: {
              filters: {
                type: Object as PropType<Record<string, string[]>>,
                default: () => ({}),
              },
              facets: { type: Array, default: () => [] },
            },
            setup(props) {
              capturedFilters.push({ filters: props.filters });
              return {};
            },
          }),
        };

        await mountProductList(categoryProps, {
          global: { stubs: capturingStubs },
        });

        // stripHiddenFacetKeys runs at setup; Price and StockStatus must be gone
        if (capturedFilters.length > 0) {
          const lastEntry = capturedFilters[capturedFilters.length - 1];
          assert.isDefined(lastEntry);
          const lastFilters = lastEntry.filters;
          expect(Object.keys(lastFilters)).not.toContain('Price');
          expect(Object.keys(lastFilters)).not.toContain('StockStatus');
        }
      } finally {
        plpRoute.query = savedQuery;
      }
    });

    it('positive control: all three facets present when showPrice and showStock are true', async () => {
      mockShowPrice.value = true;
      mockShowStock.value = true;

      const capturedProps: Array<{ facets: Array<{ filterId: string }> }> = [];
      const capturingStubs = {
        ...stubs,
        ProductFilters: defineComponent({
          template: '<div data-testid="plp-filters" />',
          props: {
            facets: {
              type: Array as PropType<Array<{ filterId: string }>>,
              default: () => [],
            },
            modelValue: { type: Object, default: undefined },
          },
          setup(props) {
            capturedProps.push({ facets: props.facets });
            return {};
          },
        }),
      };

      await mountProductList(categoryProps, {
        global: { stubs: capturingStubs },
      });

      expect(capturedProps.length).toBeGreaterThan(0);
      const lastCapture = capturedProps[capturedProps.length - 1];
      assert.isDefined(lastCapture);
      const facetIds = lastCapture.facets.map((f) => f.filterId);

      expect(facetIds).toContain('Price');
      expect(facetIds).toContain('StockStatus');
      expect(facetIds).toContain('Brand');
    });

    function captureSortOptions() {
      const captured: Array<Array<{ value: string }>> = [];
      const capturingStubs = {
        ...stubs,
        ProductListToolbar: defineComponent({
          template:
            '<div data-testid="plp-toolbar"><slot name="filters" /></div>',
          props: {
            resultCount: { type: Number, default: 0 },
            sortValue: { type: String, default: '' },
            sortOptions: {
              type: Array as PropType<Array<{ value: string }>>,
              default: () => [],
            },
            viewMode: { type: String, default: 'grid' },
            filterText: { type: String, default: '' },
            hasActiveFilters: { type: Boolean, default: false },
          },
          setup(props) {
            captured.push(props.sortOptions);
            return {};
          },
        }),
      };
      return { captured, capturingStubs };
    }

    it('offers price sort options when showPrice is true', async () => {
      mockShowPrice.value = true;
      const { captured, capturingStubs } = captureSortOptions();

      await mountProductList(categoryProps, {
        global: { stubs: capturingStubs },
      });

      const values = captured[captured.length - 1]!.map((o) => o.value);
      expect(values).toEqual([
        'name-asc',
        'name-desc',
        'newest',
        'price-asc',
        'price-desc',
      ]);
    });

    it('hides price sort options when showPrice is false', async () => {
      mockShowPrice.value = false;
      const { captured, capturingStubs } = captureSortOptions();

      await mountProductList(categoryProps, {
        global: { stubs: capturingStubs },
      });

      const values = captured[captured.length - 1]!.map((o) => o.value);
      expect(values).toEqual(['name-asc', 'name-desc', 'newest']);

      mockShowPrice.value = true;
    });
  });

  describe('default sort and URL sync', () => {
    // Capture the sortValue prop the toolbar receives so the initial default
    // can be asserted without reaching into setup internals.
    function withSortValueCapture() {
      const captured: string[] = [];
      const capturingStubs = {
        ...stubs,
        ProductListToolbar: defineComponent({
          name: 'ProductListToolbar',
          template:
            '<div data-testid="plp-toolbar"><slot name="filters" /></div>',
          props: {
            resultCount: { type: Number, default: 0 },
            sortValue: { type: String, default: '' },
            sortOptions: {
              type: Array as PropType<Array<{ value: string }>>,
              default: () => [],
            },
            viewMode: { type: String, default: 'grid' },
            filterText: { type: String, default: '' },
            hasActiveFilters: { type: Boolean, default: false },
          },
          emits: ['update:sortValue', 'update:viewMode'],
          setup(props) {
            captured.push(props.sortValue);
            return {};
          },
        }),
      };
      return { captured, capturingStubs };
    }

    const namedToolbarStubs = {
      ...stubs,
      ProductListToolbar: {
        name: 'ProductListToolbar',
        template:
          '<div data-testid="plp-toolbar"><slot name="filters" /></div>',
        props: [
          'resultCount',
          'sortValue',
          'sortOptions',
          'viewMode',
          'filterText',
          'hasActiveFilters',
        ],
        emits: ['update:sortValue', 'update:viewMode'],
      },
    };

    function lastReplacedQuery(): Record<string, string> | undefined {
      const calls = replaceMock.mock.calls;
      const arg = calls[calls.length - 1]?.[0] as
        { query?: Record<string, string> } | undefined;
      return arg?.query;
    }

    it('initialises a category list to the A-Ö default', async () => {
      const { captured, capturingStubs } = withSortValueCapture();
      await mountProductList(categoryProps, {
        global: { stubs: capturingStubs },
      });
      expect(captured[captured.length - 1]).toBe('name-asc');
    });

    it('initialises a brand list to the A-Ö default', async () => {
      const { captured, capturingStubs } = withSortValueCapture();
      await mountProductList(
        { type: 'brand' as const, alias: 'acme' },
        { global: { stubs: capturingStubs } },
      );
      expect(captured[captured.length - 1]).toBe('name-asc');
    });

    it('omits ?sort= from the URL while sortBy is the A-Ö default', async () => {
      const wrapper = await mountProductList(categoryProps, {
        global: { stubs: namedToolbarStubs },
      });
      const toolbar = wrapper.findComponent({ name: 'ProductListToolbar' });

      // Move off the default, then back to it. Returning to 'name-asc' must write
      // a query with no `sort` key so the default never appears in the URL.
      toolbar.vm.$emit('update:sortValue', 'price-asc');
      await flushPromises();
      toolbar.vm.$emit('update:sortValue', 'name-asc');
      await flushPromises();

      const query = lastReplacedQuery();
      expect(query).toBeDefined();
      expect(query).not.toHaveProperty('sort');
    });

    it('writes ?sort= to the URL for a non-default sort', async () => {
      const wrapper = await mountProductList(categoryProps, {
        global: { stubs: namedToolbarStubs },
      });
      const toolbar = wrapper.findComponent({ name: 'ProductListToolbar' });

      toolbar.vm.$emit('update:sortValue', 'price-asc');
      await flushPromises();

      expect(lastReplacedQuery()?.sort).toBe('price-asc');
    });

    it('writes ?sort=newest to the URL when newest is picked', async () => {
      const wrapper = await mountProductList(categoryProps, {
        global: { stubs: namedToolbarStubs },
      });
      const toolbar = wrapper.findComponent({ name: 'ProductListToolbar' });

      toolbar.vm.$emit('update:sortValue', 'newest');
      await flushPromises();

      expect(lastReplacedQuery()?.sort).toBe('newest');
    });

    describe('with a default sort set in the store settings', () => {
      function setDefaultSort(defaultSort: ListSort | undefined) {
        const { tenant } = useTenant();
        const current = tenant.value;
        assert.isDefined(current);
        tenant.value = {
          ...current,
          productList: defaultSort === undefined ? undefined : { defaultSort },
        };
      }

      afterEach(() => {
        setDefaultSort(undefined);
        mockShowPrice.value = true;
      });

      async function opensOn(defaultSort: ListSort) {
        setDefaultSort(defaultSort);
        const { captured, capturingStubs } = withSortValueCapture();
        await mountProductList(categoryProps, {
          global: { stubs: capturingStubs },
        });
        return captured[captured.length - 1];
      }

      it('opens on name-asc when the store setting is name-asc', async () => {
        expect(await opensOn('name-asc')).toBe('name-asc');
      });

      it('opens on name-desc when the store setting is name-desc', async () => {
        expect(await opensOn('name-desc')).toBe('name-desc');
      });

      it('opens on newest when the store setting is newest', async () => {
        expect(await opensOn('newest')).toBe('newest');
      });

      it('opens on price-asc when the store setting is price-asc', async () => {
        expect(await opensOn('price-asc')).toBe('price-asc');
      });

      it('opens on price-desc when the store setting is price-desc', async () => {
        expect(await opensOn('price-desc')).toBe('price-desc');
      });

      it('omits ?sort= while sortBy is the configured default', async () => {
        setDefaultSort('newest');
        const wrapper = await mountProductList(categoryProps, {
          global: { stubs: namedToolbarStubs },
        });
        const toolbar = wrapper.findComponent({ name: 'ProductListToolbar' });

        toolbar.vm.$emit('update:sortValue', 'name-asc');
        await flushPromises();
        expect(lastReplacedQuery()?.sort).toBe('name-asc');

        toolbar.vm.$emit('update:sortValue', 'newest');
        await flushPromises();
        expect(lastReplacedQuery()).not.toHaveProperty('sort');
      });

      it('opens on A-Ö for a price default while prices are hidden', async () => {
        mockShowPrice.value = false;
        expect(await opensOn('price-asc')).toBe('name-asc');
      });

      it('follows the price default once prices show, if nothing was picked', async () => {
        setDefaultSort('price-asc');
        mockShowPrice.value = false;
        const wrapper = await mountProductList(categoryProps, {
          global: { stubs: namedToolbarStubs },
        });
        const toolbar = wrapper.findComponent({ name: 'ProductListToolbar' });
        expect(toolbar.props('sortValue')).toBe('name-asc');

        mockShowPrice.value = true;
        await flushPromises();

        expect(toolbar.props('sortValue')).toBe('price-asc');
      });

      it('keeps a picked A-Ö when prices start to show', async () => {
        setDefaultSort('price-asc');
        mockShowPrice.value = false;
        const wrapper = await mountProductList(categoryProps, {
          global: { stubs: namedToolbarStubs },
        });
        const toolbar = wrapper.findComponent({ name: 'ProductListToolbar' });
        toolbar.vm.$emit('update:sortValue', 'newest');
        await flushPromises();
        toolbar.vm.$emit('update:sortValue', 'name-asc');
        await flushPromises();

        mockShowPrice.value = true;
        await flushPromises();

        expect(toolbar.props('sortValue')).toBe('name-asc');
        expect(lastReplacedQuery()?.sort).toBe('name-asc');
      });

      it('keeps a picked sort when prices start to show', async () => {
        setDefaultSort('price-asc');
        mockShowPrice.value = false;
        const wrapper = await mountProductList(categoryProps, {
          global: { stubs: namedToolbarStubs },
        });
        const toolbar = wrapper.findComponent({ name: 'ProductListToolbar' });
        toolbar.vm.$emit('update:sortValue', 'newest');
        await flushPromises();

        mockShowPrice.value = true;
        await flushPromises();

        expect(toolbar.props('sortValue')).toBe('newest');
        expect(lastReplacedQuery()?.sort).toBe('newest');
      });
    });
  });
  describe('breadcrumbs', () => {
    // The shared stub is anonymous, so give the header a name here to find it.
    const namedHeaderStubs = {
      ...stubs,
      ProductListHeader: {
        name: 'ProductListHeader',
        template: '<div data-testid="plp-header" />',
        props: ['pageInfo', 'breadcrumbs'],
      },
    };

    const headerBreadcrumbs = (wrapper: {
      findComponent: (q: { name: string }) => {
        props: (k: string) => unknown;
      };
    }) =>
      wrapper
        .findComponent({ name: 'ProductListHeader' })
        .props('breadcrumbs') as Array<{
        label: string;
        href?: string;
        current?: boolean;
      }>;

    it('renders the ancestor chain between Home and the current category', async () => {
      mockPageInfo.value = {
        ...VALID_PAGE_INFO,
        name: 'Testkategori',
        ancestors: [
          { name: 'Fästelement', canonicalUrl: '/se/sv/c/fastelement' },
        ],
      };

      const wrapper = await mountProductList(categoryProps, {
        global: { stubs: namedHeaderStubs },
      });

      const items = headerBreadcrumbs(wrapper);
      expect(items.map((i) => i.label)).toEqual([
        'common.home',
        'Fästelement',
        'Testkategori',
      ]);
      // The canonical path, not the /c/<alias> short form that answers 301.
      expect(items[1]?.href).toBe('/se/sv/c/fastelement');
      expect(items.at(-1)?.current).toBe(true);
    });

    it('normalizes the prefix-less canonical shape other tenants return', async () => {
      mockPageInfo.value = {
        ...VALID_PAGE_INFO,
        name: 'Skyddsutrustning',
        ancestors: [
          {
            name: 'Säkerhet och övrigt',
            canonicalUrl: '/se/sv/sakerhet-och-ovrigt',
          },
        ],
      };

      const wrapper = await mountProductList(categoryProps, {
        global: { stubs: namedHeaderStubs },
      });

      expect(headerBreadcrumbs(wrapper)[1]?.href).toBe(
        '/se/sv/c/sakerhet-och-ovrigt',
      );
    });

    it('falls back to the short trail when no ancestors were resolved', async () => {
      // An unresolvable chain arrives as [] rather than a partial list, so the
      // page renders what it can prove instead of a trail with a gap.
      mockPageInfo.value = { ...VALID_PAGE_INFO, ancestors: [] };

      const wrapper = await mountProductList(categoryProps, {
        global: { stubs: namedHeaderStubs },
      });

      expect(headerBreadcrumbs(wrapper).map((i) => i.label)).toEqual([
        'common.home',
        'Test Category',
      ]);
    });

    it('renders no ancestors on a brand page', async () => {
      // Brands have no hierarchy; the brand endpoint never sends ancestors.
      mockPageInfo.value = {
        ...VALID_PAGE_INFO,
        name: 'Worksafe',
        ancestors: [
          { name: 'Fästelement', canonicalUrl: '/se/sv/c/fastelement' },
        ],
      };

      const wrapper = await mountProductList(
        { type: 'brand', alias: 'worksafe' },
        { global: { stubs: namedHeaderStubs } },
      );

      expect(headerBreadcrumbs(wrapper).map((i) => i.label)).toEqual([
        'common.home',
        'Worksafe',
      ]);
    });
  });
});
