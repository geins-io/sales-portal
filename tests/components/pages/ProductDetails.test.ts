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
  type MaybeRefOrGetter,
} from 'vue';
import { flushPromises } from '@vue/test-utils';
import { mountComponent, type MountOptionsFor } from '../../utils/component';
import ProductDetails from '../../../app/components/pages/ProductDetails.vue';
import ProductTopArea from '../../../app/components/product/ProductTopArea.vue';
import ProductAddToQuote from '../../../app/components/product/ProductAddToQuote.vue';
import type { DetailProduct } from '../../../shared/types/commerce';
import type { PublicTenantConfig } from '#shared/types/tenant-config';
import { mockIsCatalogMode } from '../../setup-components';
import { twoDimensionTree } from '../../fixtures/variant-trees';
import { useTenant } from '../../../app/composables/useTenant';

// The product arrives as a prop from the page — ProductDetails makes no
// request for it. Setup is still async (the related, sibling and CMS fetches
// run in it), so mount inside a Suspense boundary, full depth with the stubs
// below, and flush the microtask queue before asserting.
async function mountProductDetails(
  props: {
    product: DetailProduct;
    alias: string;
    signInToConfigure?: boolean;
    configurableInCatalogue?: boolean;
  },
  mountOptions: MountOptionsFor<Component> = {},
) {
  // The wrapper closes over `props` instead of redeclaring them through
  // `Object.keys`, so they are checked against ProductDetails's own props.
  const Wrapper = defineComponent({
    setup() {
      return () =>
        h(Suspense, null, {
          default: () => h(ProductDetails, props),
        });
    },
  });
  const wrapper = mountComponent(Wrapper, mountOptions);
  await flushPromises();
  return wrapper;
}

// useTenant mock is provided by setup-components.ts

// navigateTo is still asserted here: the variant selector navigates to the
// picked sibling's URL. The canonical 301 and the content-miss recovery moved
// to the page with the fetch, and so did their cases.
const { navigateToMock } = vi.hoisted(() => ({
  navigateToMock: vi.fn<typeof navigateTo>(() => Promise.resolve()),
}));

vi.stubGlobal('navigateTo', navigateToMock);

const mockCanAccess = vi.fn<(featureName: string) => boolean>(() => true);

vi.mock('../../../app/composables/useFeatureAccess', () => ({
  useFeatureAccess: () => ({
    canAccess: mockCanAccess,
    // The quote menu under the cart row asks this, from the same flags.
    canRequestQuotes: () =>
      mockCanAccess('quotes') && mockCanAccess('quoteRequests'),
  }),
}));

const { mockAddItem } = vi.hoisted(() => ({ mockAddItem: vi.fn() }));

vi.mock('~/stores/cart', () => ({
  useCartStore: () => ({
    addItem: mockAddItem,
    isLoading: false,
  }),
}));

const mockIsAuthenticated = ref(true);
const mockInCustomerSession = ref(false);
const mockIsFavorite = vi.fn(() => false);
const mockToggleFavorite = vi.fn();

const mockOpenSheet = vi.fn();

vi.mock('~/stores/auth', () => ({
  useAuthStore: () => ({
    get isAuthenticated() {
      return mockIsAuthenticated.value;
    },
    get inCustomerSession() {
      return mockInCustomerSession.value;
    },
    openSheet: mockOpenSheet,
  }),
}));

vi.mock('~/stores/favorites', () => ({
  useFavoritesStore: () => ({
    toggle: mockToggleFavorite,
    isFavorite: mockIsFavorite,
    items: [],
    count: 0,
    lists: [],
    favorites: null,
    productListIds: () => [],
    addItemToList: vi.fn(),
    removeItemFromList: vi.fn(),
    createList: vi.fn(),
  }),
}));

// The product is a prop now. What is left to control here are the fetches
// ProductDetails still owns: the sibling products, the CMS area, and the
// related row. Anything asking for a product by alias is a regression — the
// page owns that call — and the last case in this file watches for it.

// CMS areas keyed by the areaName the tenant config names for the PDP slot.
// The mock took no arguments and answered every URL with the product, so the
// CMS fetch got the product back and no area could ever render.
const mockCmsAreas = new Map<string, { containers: unknown[] }>();

type AreaQuery = { areaName?: string };

function resolveAreaQuery(
  options?: Record<string, unknown>,
): AreaQuery | undefined {
  const raw = options?.query;
  if (raw != null && typeof raw === 'object' && 'value' in raw) {
    return (raw as { value: AreaQuery }).value;
  }
  return raw as AreaQuery | undefined;
}

// Sibling-variant products, as /api/products/by-ids answers them. Without a
// branch of its own the mock returned the product for this URL too, so
// `products` was always undefined and the variant price map stayed empty.
const mockSiblingProducts = ref<{ products: unknown[] } | null>(null);

// The company's newest order holding this product, as
// /api/orders/products/by-id answers it.
const mockLatestOrder = ref<{
  order: { id: string; publicId: string | null; createdAt: string } | null;
} | null>(null);

const mockUseFetch = vi.fn(
  (urlOrFn?: unknown, options?: Record<string, unknown>) => {
    const url = typeof urlOrFn === 'function' ? urlOrFn() : urlOrFn;
    if (typeof url === 'string' && url.includes('/api/products/by-ids')) {
      return {
        data: mockSiblingProducts,
        error: ref(null),
        status: ref('success'),
        pending: ref(false),
        refresh: vi.fn(),
        execute: vi.fn(),
      };
    }
    if (
      typeof url === 'string' &&
      url.startsWith('/api/orders/products/by-id/')
    ) {
      return {
        data: mockLatestOrder,
        error: ref(null),
        status: ref('success'),
        pending: ref(false),
        refresh: vi.fn(),
        execute: vi.fn(),
      };
    }
    if (typeof url === 'string' && url.includes('/api/cms/area')) {
      const areaName = resolveAreaQuery(options)?.areaName;
      return {
        data: ref(
          areaName !== undefined ? (mockCmsAreas.get(areaName) ?? null) : null,
        ),
        error: ref(null),
        status: ref('success'),
        pending: ref(false),
        refresh: vi.fn(),
        execute: vi.fn(),
      };
    }
    return {
      data: ref(null),
      error: ref(null),
      status: ref('success'),
      pending: ref(false),
      refresh: vi.fn(),
      execute: vi.fn(),
    };
  },
);

vi.mock('#app/composables/fetch', () => ({
  useFetch: (...args: Parameters<typeof mockUseFetch>) => mockUseFetch(...args),
}));

vi.stubGlobal('useFetch', mockUseFetch);

// useLocaleAlternates auto-imports useRouter/useRoute from #app/composables/router
// (not the global stub) and registers an afterEach hook on the client; without an
// afterEach the composable throws and aborts the component setup. Override the
// module mock so the router carries afterEach and the route path is mutable per
// test (setRoutePath drives it below).
const { pdpRoute } = vi.hoisted(() => ({
  pdpRoute: {
    path: '/',
    params: {},
    query: {},
    hash: '',
    fullPath: '/',
    name: 'slug',
  },
}));
vi.mock('#app/composables/router', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    go: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    afterEach: vi.fn(),
  }),
  useRoute: () => pdpRoute,
  navigateTo: (...args: Parameters<typeof navigateToMock>) =>
    navigateToMock(...args),
}));

// useState (used by useLocaleAlternates) needs a live Nuxt instance the
// component tier does not provide; back it with a plain ref store.
const { stubUseState } = vi.hoisted(() => ({
  // A plain { value } box is enough; useLocaleAlternates only reads/writes
  // `.value`. Avoids needing Vue's ref inside the hoisted (pre-import) factory.
  stubUseState: (_key: string, init?: () => unknown) => ({
    value: typeof init === 'function' ? init() : undefined,
  }),
}));
vi.stubGlobal('useState', stubUseState);
vi.mock('#app/composables/state', () => ({ useState: stubUseState }));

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

// Mock SEO/head composables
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
vi.stubGlobal('useSeoMeta', vi.fn());
vi.stubGlobal('useSchemaOrg', vi.fn());
// One shared spy, as for breadcrumbs below, so the offers a page publishes can
// be read whichever resolution path the auto-import takes.
const { defineProductMock } = vi.hoisted(() => ({
  defineProductMock: vi.fn(
    (_input: MaybeRefOrGetter<{ offers?: unknown }>) => ({}),
  ),
}));
vi.stubGlobal('defineProduct', defineProductMock);
// One shared spy so a breadcrumb assertion reads the same call whichever
// resolution path the component takes for this auto-import.
const { defineBreadcrumbMock } = vi.hoisted(() => ({
  defineBreadcrumbMock: vi.fn(
    (
      _input: MaybeRefOrGetter<{
        itemListElement: Array<{ name: string; item?: string }>;
      }>,
    ) => ({}),
  ),
}));
vi.stubGlobal('defineBreadcrumb', defineBreadcrumbMock);

// Mock @unhead/schema-org/vue helpers (auto-imported by Nuxt)
vi.mock('@unhead/schema-org/vue', () => ({
  defineProduct: defineProductMock,
  defineBreadcrumb: defineBreadcrumbMock,
}));

// Mock nuxt-schema-org runtime composable (auto-imported by Nuxt unimport).
// Resolve the path dynamically so the mock isn't tied to a specific pnpm store hash.
const { schemaOrgComposablePath } = vi.hoisted(() => {
  const nodeModule = require.resolve('nuxt-schema-org/schema'); // exported subpath
  // Forward slashes: require.resolve answers with backslashes on Windows.
  const pkgRoot = nodeModule
    .replaceAll('\\', '/')
    .replace(/\/dist\/schema\..*$/, '');
  return {
    schemaOrgComposablePath: `${pkgRoot}/dist/runtime/app/composables/useSchemaOrg`,
  };
});
vi.mock(schemaOrgComposablePath, () => ({
  useSchemaOrg: vi.fn(),
}));

function makeProduct(overrides: Record<string, unknown> = {}): DetailProduct {
  return {
    productId: 1,
    name: 'Test Product',
    alias: 'test-product',
    articleNumber: 'ART-001',
    canonicalUrl: '/products/test-product',
    brand: { name: 'Test Brand' },
    unitPrice: {
      sellingPriceIncVat: 199,
      sellingPriceIncVatFormatted: '199,00 kr',
      isDiscounted: false,
    },
    totalStock: { inStock: 10, oversellable: 0, totalStock: 10, static: 0 },
    productImages: [{ fileName: 'product.jpg', isPrimary: true, url: '' }],
    skus: [{ skuId: 101, name: 'Default', stock: { totalStock: 10 } }],
    texts: { text1: 'Description', text2: 'Short description' },
    discountCampaigns: [],
    discountType: 'NONE',
    ...overrides,
  } as unknown as DetailProduct;
}

const defaultStubs = {
  Icon: {
    template: '<span class="icon" :data-name="name" />',
    props: ['name'],
  },
  NuxtIcon: {
    template: '<span class="icon" :data-name="name" />',
    props: ['name'],
  },
  ProductGallery: true,
  ProductDetailsSkeleton: {
    template: '<div data-testid="pdp-loading" />',
  },
  EmptyState: {
    template: '<div data-testid="pdp-error" />',
    props: ['icon', 'title', 'description', 'actionLabel', 'actionTo'],
  },
  AppBreadcrumbs: true,
  ErrorBoundary: {
    template: '<div><slot /></div>',
    props: ['section'],
  },
  SharedErrorBoundary: {
    template: '<div><slot /></div>',
    props: ['section'],
  },
  ProductTabs: true,
  ProductVariantSelector: true,
  ProductRelatedProducts: true,
  PriceDisplay: {
    template: '<span class="price-display" />',
    props: ['price', 'lowestPrice', 'discountType', 'campaignNames'],
  },
  SharedPriceDisplay: {
    template: '<span class="price-display" />',
    props: ['price', 'lowestPrice', 'discountType', 'campaignNames'],
  },
  StockIndicator: {
    template: '<span class="stock-indicator" />',
    props: ['stock'],
  },
  SharedStockIndicator: {
    template: '<span class="stock-indicator" />',
    props: ['stock'],
  },
  QuantityInput: {
    template: '<div class="quantity-input" />',
    props: ['modelValue', 'min', 'max'],
  },
  SharedQuantityInput: {
    template: '<div class="quantity-input" />',
    props: ['modelValue', 'min', 'max'],
  },
  GeinsImage: true,
  SharedGeinsImage: true,
};

describe('ProductDetails', () => {
  beforeEach(() => {
    mockCanAccess.mockReturnValue(true);
    mockUseFetch.mockClear();
    navigateToMock.mockClear();
    mockCmsAreas.clear();
    mockSiblingProducts.value = null;
    mockLatestOrder.value = null;
  });

  describe('the latest order row', () => {
    const urls = () =>
      mockUseFetch.mock.calls.map(([urlOrFn]) =>
        typeof urlOrFn === 'function' ? urlOrFn() : urlOrFn,
      );

    it("asks for the newest order by the product's id, not its alias", async () => {
      const product = makeProduct({ productId: 1031 });

      await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: defaultStubs } },
      );

      expect(urls()).toContain('/api/orders/products/by-id/1031');
      expect(urls().some((url) => String(url).includes('by-alias'))).toBe(
        false,
      );
    });

    it('shows the date and number, linking to the order', async () => {
      mockLatestOrder.value = {
        order: {
          id: '1421',
          publicId: 'pub-1421',
          createdAt: '2026-05-18T12:34:56Z',
        },
      };
      const product = makeProduct();

      const wrapper = await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: defaultStubs } },
      );

      const row = wrapper.find('[data-testid="pdp-latest-ordered"]');
      expect(row.text()).toContain('2026-05-18');
      expect(row.text()).toContain('(1421)');
      expect(row.attributes('href')).toBe('/se/sv/portal/orders/pub-1421');
    });

    it('links to the order list when the order has no public id', async () => {
      mockLatestOrder.value = {
        order: { id: '1421', publicId: null, createdAt: '2026-05-18' },
      };
      const product = makeProduct();

      const wrapper = await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: defaultStubs } },
      );

      expect(
        wrapper.find('[data-testid="pdp-latest-ordered"]').attributes('href'),
      ).toBe('/se/sv/portal/orders');
    });

    it('shows no row for a product the company never ordered', async () => {
      mockLatestOrder.value = { order: null };
      const product = makeProduct();

      const wrapper = await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: defaultStubs } },
      );

      expect(wrapper.find('[data-testid="pdp-latest-ordered"]').exists()).toBe(
        false,
      );
    });
  });

  /**
   * The PDP resolves `CMS_SLOTS.PRODUCT_DETAIL` against the tenant config and
   * fetches the area that slot names. The spec mounted the component but never
   * configured the key, so no area rendered either way.
   *
   * `useCmsSlot` stays unmocked and the fetch stub answers on the areaName the
   * config produced, so pointing the slot elsewhere turns the first case red.
   */
  describe('cms zone on the product detail page', () => {
    const PDP_AREA = 'PDP Extra';

    const cmsStubs = {
      ...defaultStubs,
      CmsWidgetArea: {
        template: '<div class="cms-area" />',
        props: ['containers'],
      },
    };

    const originalCms = useTenant().tenant.value?.cms;

    function configurePdpSlot(areaName: string) {
      const { tenant } = useTenant();
      const current = tenant.value;
      assert.isDefined(current);
      tenant.value = {
        ...current,
        cms: { slots: { product_detail: { family: 'Product', areaName } } },
      };
    }

    afterEach(() => {
      // The setup fixture is shared across this file, so put `cms` back rather
      // than leaving later tests to run on whatever the last case configured.
      const { tenant } = useTenant();
      const current = tenant.value;
      assert.isDefined(current);
      tenant.value = { ...current, cms: originalCms };
    });

    it('renders the pdp zone for the area product_detail names', async () => {
      const product = makeProduct();
      configurePdpSlot(PDP_AREA);
      mockCmsAreas.set(PDP_AREA, { containers: [{ id: 'pdp' }] });

      const wrapper = await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: cmsStubs } },
      );

      expect(wrapper.find('[data-testid="pdp-cms-area"]').exists()).toBe(true);
    });

    it('renders no pdp zone when product_detail names another area', async () => {
      const product = makeProduct();
      configurePdpSlot('Somewhere Else');
      mockCmsAreas.set(PDP_AREA, { containers: [{ id: 'pdp' }] });

      const wrapper = await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: cmsStubs } },
      );

      expect(wrapper.find('[data-testid="pdp-cms-area"]').exists()).toBe(false);
    });

    it('places the pdp zone outside the page column, reaching the screen edge', async () => {
      const product = makeProduct();
      configurePdpSlot(PDP_AREA);
      mockCmsAreas.set(PDP_AREA, { containers: [{ id: 'pdp' }] });

      const wrapper = await mountProductDetails(
        { product, alias: product.alias },
        {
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
        },
      );

      const zone = wrapper.find('[data-testid="pdp-cms-area"]');
      expect(zone.attributes('data-full-bleed')).toBe('true');
      expect(zone.element.closest('.content-column')).toBeNull();
      expect(wrapper.find('.content-column').exists()).toBe(true);
    });
  });

  describe('purchase actions per mode and access', () => {
    // canPurchase is `canAccess('orderPlacement') && !isCatalogMode`. Each half
    // is asserted alone, so neither can start carrying the other.
    afterEach(() => {
      mockIsCatalogMode.value = false;
    });

    it('renders the add-to-cart action in commerce mode with orderPlacement access', async () => {
      const product = makeProduct();

      const wrapper = await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: defaultStubs } },
      );

      expect(wrapper.find('[data-testid="pdp-actions"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="add-to-cart-button"]').exists()).toBe(
        true,
      );
    });

    it('hides the add-to-cart action when mode is catalog', async () => {
      mockIsCatalogMode.value = true;
      const product = makeProduct();

      const wrapper = await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: defaultStubs } },
      );

      expect(wrapper.find('[data-testid="pdp-actions"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="add-to-cart-button"]').exists()).toBe(
        false,
      );
    });

    it('hides the add-to-cart action when orderPlacement access is denied', async () => {
      mockCanAccess.mockImplementation(
        (name: string) => name !== 'orderPlacement',
      );
      const product = makeProduct();

      const wrapper = await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: defaultStubs } },
      );

      expect(wrapper.find('[data-testid="pdp-actions"]').exists()).toBe(false);
    });
  });

  describe('breadcrumbs', () => {
    const crumbs = async (overrides: Record<string, unknown>) => {
      const product = makeProduct(overrides);
      const wrapper = await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: defaultStubs } },
      );
      return wrapper
        .findComponent({ name: 'AppBreadcrumbs' })
        .props('items') as Array<{ label: string; href?: string }>;
    };

    it('renders the full trail: Home, ancestors, primary category, product', async () => {
      const items = await crumbs({
        name: 'Insexskruv',
        canonicalUrl: '/se/sv/p/fastelement/testkategori/insexskruv',
        ancestors: [
          { name: 'Fästelement', canonicalUrl: '/se/sv/c/fastelement' },
        ],
        primaryCategory: {
          name: 'Testkategori',
          alias: 'testkategori',
          canonicalUrl: '/se/sv/c/fastelement/testkategori',
        },
      });

      expect(items.map((i) => i.label)).toEqual([
        'common.home',
        'Fästelement',
        'Testkategori',
        'Insexskruv',
      ]);
    });

    it('links the category crumb to its canonical, not the 301-ing short alias', async () => {
      // `/se/sv/c/testkategori` — what categoryPath('/' + alias) produced —
      // answers 301 to the nested canonical on every nested category.
      const items = await crumbs({
        ancestors: [
          { name: 'Fästelement', canonicalUrl: '/se/sv/c/fastelement' },
        ],
        primaryCategory: {
          name: 'Testkategori',
          alias: 'testkategori',
          canonicalUrl: '/se/sv/c/fastelement/testkategori',
        },
      });

      expect(items.find((i) => i.label === 'Testkategori')?.href).toBe(
        '/se/sv/c/fastelement/testkategori',
      );
      expect(items.find((i) => i.label === 'Fästelement')?.href).toBe(
        '/se/sv/c/fastelement',
      );
    });

    it('normalizes the prefix-less canonical shape other tenants return', async () => {
      const items = await crumbs({
        ancestors: [
          {
            name: 'Säkerhet och övrigt',
            canonicalUrl: '/se/sv/sakerhet-och-ovrigt',
          },
        ],
        primaryCategory: {
          name: 'Skyddsutrustning',
          alias: 'skyddsutrustning',
          canonicalUrl: '/se/sv/sakerhet-och-ovrigt/skyddsutrustning',
        },
      });

      expect(items.map((i) => i.href)).toEqual([
        '/se/sv/',
        '/se/sv/c/sakerhet-och-ovrigt',
        '/se/sv/c/sakerhet-och-ovrigt/skyddsutrustning',
        undefined,
      ]);
    });

    it('falls back to the short trail when no ancestors were resolved', async () => {
      // An unresolvable chain arrives as [], never partially, so the page
      // renders what it can prove rather than a trail with a gap.
      const items = await crumbs({
        name: 'Insexskruv',
        ancestors: [],
        primaryCategory: {
          name: 'Testkategori',
          alias: 'testkategori',
          canonicalUrl: '/se/sv/c/fastelement/testkategori',
        },
      });

      expect(items.map((i) => i.label)).toEqual([
        'common.home',
        'Testkategori',
        'Insexskruv',
      ]);
    });

    it('feeds the same items to the JSON-LD BreadcrumbList', async () => {
      // The structured data maps over this array, so a truncated trail would
      // reach crawlers too. Asserting the items is asserting both.
      const items = await crumbs({
        name: 'Insexskruv',
        ancestors: [
          { name: 'Fästelement', canonicalUrl: '/se/sv/c/fastelement' },
        ],
        primaryCategory: {
          name: 'Testkategori',
          alias: 'testkategori',
          canonicalUrl: '/se/sv/c/fastelement/testkategori',
        },
      });

      const lastCall = defineBreadcrumbMock.mock.calls.at(-1);
      assert(lastCall, 'defineBreadcrumb was never called');
      const breadcrumbArg = toValue(lastCall[0]).itemListElement;

      expect(breadcrumbArg.map((e) => e.name)).toEqual([
        'common.home',
        'Fästelement',
        'Testkategori',
        'Insexskruv',
      ]);
      // ...and stays in step with what the page renders.
      expect(breadcrumbArg.map((e) => e.name)).toEqual(
        items.map((i) => i.label),
      );
      expect(breadcrumbArg.map((e) => e.item)).toEqual(
        items.map((i) => i.href),
      );
    });
  });

  describe('migrated entity-URL hrefs', () => {
    it('builds the breadcrumb category href via categoryPath', async () => {
      const product = makeProduct({
        canonicalUrl: '/se/sv/test-product',
        primaryCategory: { name: 'Material', alias: 'material' },
      });

      const wrapper = await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: defaultStubs } },
      );

      const breadcrumbs = wrapper.findComponent({ name: 'AppBreadcrumbs' });
      const items = breadcrumbs.props('items') as Array<{
        label: string;
        href?: string;
      }>;
      // categoryPath('/material') -> '/c/material', localePath -> '/se/sv/c/material'
      // Find the specific category breadcrumb by its label so a wrong href on an
      // unrelated item cannot make the assertion pass.
      const categoryItem = items.find((i) => i.label === 'Material');
      expect(categoryItem).toBeDefined();
      expect(categoryItem?.href).toBe('/se/sv/c/material');
    });

    it('navigates to the productPath-built variant URL on variant change', async () => {
      const product = makeProduct({
        alias: 'grenror-150-150-88',
        canonicalUrl: '/se/sv/p/grenror-150-150-88',
        variantDimensions: [{ dimension: 'Variant', value: '88' }],
        variantGroup: {
          variants: [
            { alias: 'grenror-150-150-88', dimension: 'Variant', value: '88' },
            { alias: 'grenror-150-150-90', dimension: 'Variant', value: '90' },
          ],
        },
      });
      // Route params drive the variant nav path segments.
      pdpRoute.params = {
        alias: ['material', 'grenror', 'grenror-150-150-88'],
      };

      const Selector = defineComponent({
        props: ['modelValue', 'variantDimensions', 'variants'],
        emits: ['update:modelValue'],
        setup(_p, { emit }) {
          // Simulate the user picking the 90 variant after mount.
          return () =>
            h('button', {
              'data-testid': 'pick-variant',
              onClick: () => emit('update:modelValue', { Variant: '90' }),
            });
        },
      });

      const wrapper = await mountProductDetails(
        { product, alias: product.alias },
        {
          global: { stubs: { ...defaultStubs, VariantSelector: Selector } },
        },
      );

      navigateToMock.mockClear();
      await wrapper.find('[data-testid="pick-variant"]').trigger('click');
      await flushPromises();

      // productPath('/material/grenror/grenror-150-150-90') ->
      // '/p/material/grenror/grenror-150-150-90', localePath -> '/se/sv/p/...'
      expect(navigateToMock).toHaveBeenCalledWith(
        '/se/sv/p/material/grenror/grenror-150-150-90',
      );
      pdpRoute.params = {};
    });
  });

  // The new URL commits before the picked variant's page has its data, and the
  // old page stays mounted until then with the pick already in its selector.
  describe('add to cart while a variant switch is loading', () => {
    const product = makeProduct({
      alias: 'grenror-150-150-88',
      canonicalUrl: '/se/sv/p/grenror-150-150-88',
      variantDimensions: [{ dimension: 'Variant', value: '88' }],
      variantGroup: {
        variants: [
          { alias: 'grenror-150-150-88', dimension: 'Variant', value: '88' },
          { alias: 'grenror-150-150-90', dimension: 'Variant', value: '90' },
          { alias: 'grenror-150-150-92', dimension: 'Variant', value: '92' },
        ],
      },
    });

    const Selector = defineComponent({
      props: ['modelValue', 'variantDimensions', 'variants'],
      emits: ['update:modelValue'],
      setup(p, { emit }) {
        return () =>
          h('div', { 'data-testid': 'selection' }, [
            JSON.stringify(p.modelValue),
            ...['90', '92'].map((value) =>
              h('button', {
                'data-testid': `pick-${value}`,
                onClick: () => emit('update:modelValue', { Variant: value }),
              }),
            ),
          ]);
      },
    });

    async function mountAndPick(value: string) {
      const wrapper = await mountProductDetails(
        { product, alias: product.alias },
        {
          global: {
            stubs: { ...defaultStubs, VariantSelector: Selector },
            config: { errorHandler },
          },
        },
      );
      await wrapper.find(`[data-testid="pick-${value}"]`).trigger('click');
      await flushPromises();
      return wrapper;
    }

    const errorHandler = vi.fn();

    const addButton = (wrapper: Awaited<ReturnType<typeof mountAndPick>>) =>
      wrapper.find('[data-testid="add-to-cart-button"]');

    beforeEach(() => {
      mockAddItem.mockClear();
      errorHandler.mockClear();
      pdpRoute.params = { alias: ['grenror-150-150-88'] };
    });

    afterEach(() => {
      navigateToMock.mockImplementation(() => Promise.resolve());
      pdpRoute.params = {};
    });

    it('disables the add-to-cart button until the picked variant replaces this page', async () => {
      navigateToMock.mockImplementation(() => new Promise(() => {}));

      const wrapper = await mountAndPick('90');

      expect(addButton(wrapper).attributes('disabled')).toBeDefined();
    });

    const thrown = new Error('navigation threw');

    it.each([
      [
        'answers with a navigation failure',
        () => Promise.resolve({ type: 4 }),
        [],
      ],
      ['throws', () => Promise.reject(thrown), [thrown]],
    ])(
      're-enables add-to-cart and restores the selection when the switch %s',
      async (_, outcome, reported) => {
        navigateToMock.mockImplementation(outcome as never);

        const wrapper = await mountAndPick('90');

        expect(addButton(wrapper).attributes('disabled')).toBeUndefined();
        expect(wrapper.find('[data-testid="selection"]').text()).toBe(
          JSON.stringify({ Variant: '88' }),
        );
        await addButton(wrapper).trigger('click');
        expect(mockAddItem).toHaveBeenCalledWith(101, 1);
        // A thrown navigation still reaches the app's error handler.
        expect(errorHandler.mock.calls.map(([error]) => error)).toEqual(
          reported,
        );
      },
    );

    it('keeps add-to-cart disabled when an earlier switch fails under a newer one', async () => {
      let failFirst!: () => void;
      navigateToMock
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              failFirst = () => resolve({ type: 8 } as never);
            }),
        )
        .mockImplementationOnce(() => new Promise(() => {}));

      const wrapper = await mountAndPick('90');
      await wrapper.find('[data-testid="pick-92"]').trigger('click');
      await flushPromises();
      failFirst();
      await flushPromises();

      expect(addButton(wrapper).attributes('disabled')).toBeDefined();
    });
  });

  describe('campaign badges', () => {
    it('shows campaign badges when product has visible campaigns', async () => {
      const product = makeProduct({
        discountCampaigns: [{ name: 'Spring Sale', hideTitle: false }],
      });

      const wrapper = await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: defaultStubs } },
      );

      const badges = wrapper.find('[data-testid="pdp-campaign-badges"]');
      expect(badges.exists()).toBe(true);
      expect(badges.text()).toContain('Spring Sale');
    });

    it('hides campaign badges when all campaigns have hideTitle true', async () => {
      const product = makeProduct({
        discountCampaigns: [{ name: 'Hidden', hideTitle: true }],
      });

      const wrapper = await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: defaultStubs } },
      );

      expect(wrapper.find('[data-testid="pdp-campaign-badges"]').exists()).toBe(
        false,
      );
    });

    it('shows no badges when discountCampaigns is empty', async () => {
      const product = makeProduct({ discountCampaigns: [] });

      const wrapper = await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: defaultStubs } },
      );

      expect(wrapper.find('[data-testid="pdp-campaign-badges"]').exists()).toBe(
        false,
      );
    });
  });

  // An EXTERNAL price has no flow in the portal, so it gets no look of its own.
  it('shows no negotiated-price notice for an EXTERNAL price', async () => {
    const product = makeProduct({
      discountType: 'EXTERNAL',
      unitPrice: {
        sellingPriceIncVat: 150,
        sellingPriceIncVatFormatted: '150,00 kr',
        isDiscounted: true,
      },
    });

    const wrapper = await mountProductDetails(
      { product, alias: product.alias },
      { global: { stubs: defaultStubs } },
    );

    expect(
      wrapper.find('[data-testid="negotiated-price-banner"]').exists(),
    ).toBe(false);
    expect(wrapper.text()).not.toContain('discount.negotiated_price_info');
  });

  // The middle column reads: brand row (with stock at its end), name, article
  // number, text 3, the price group, the variant selector.
  describe('the middle column layout', () => {
    const everything = (overrides: Record<string, unknown> = {}) =>
      makeProduct({
        discountCampaigns: [{ name: 'Spring Sale', hideTitle: false }],
        discountType: 'PRICE_CAMPAIGN',
        texts: { text1: 'Description', text2: 'Short', text3: 'Extra copy' },
        variantDimensions: [{ dimension: 'Variant', value: '88' }],
        skus: [
          { skuId: 101, name: '88', stock: { totalStock: 10 } },
          { skuId: 102, name: '90', stock: { totalStock: 10 } },
        ],
        ...overrides,
      });

    const priceStub = {
      template: '<span class="price-display" :data-variant="variant" />',
      props: [
        'price',
        'lowestPrice',
        'discountType',
        'campaignNames',
        'variant',
      ],
    };
    const stubs = {
      ...defaultStubs,
      PriceDisplay: priceStub,
      SharedPriceDisplay: priceStub,
      VariantSelector: { template: '<div data-testid="variant-selector" />' },
    };

    async function mount(product = everything(), signInToConfigure = false) {
      return mountProductDetails(
        { product, alias: product.alias, signInToConfigure },
        { global: { stubs } },
      );
    }

    function follows(first: Element, second: Element): boolean {
      return Boolean(
        first.compareDocumentPosition(second) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    }

    beforeEach(() => {
      mockIsAuthenticated.value = true;
    });

    it('puts the stock status at the end of the brand row', async () => {
      const wrapper = await mount();

      const row = wrapper.get('[data-testid="product-brand"]').element
        .parentElement;
      assert.isNotNull(row);
      const stock = row.querySelector('[data-testid="stock-indicator"]');
      assert.isNotNull(stock);
      expect(row.lastElementChild?.contains(stock)).toBe(true);
      expect(wrapper.findAll('[data-testid="stock-indicator"]')).toHaveLength(
        1,
      );
    });

    it('lays the stock status out as a box, so the row centres it on the brand', async () => {
      const wrapper = await mount();

      expect(
        wrapper.get('[data-testid="stock-indicator"]').classes(),
      ).toContain('flex');
    });

    it('keeps the stock status at the end of the row without a brand', async () => {
      const wrapper = await mount(everything({ brand: null }));

      expect(wrapper.find('[data-testid="product-brand"]').exists()).toBe(
        false,
      );
      const stock = wrapper.get('[data-testid="stock-indicator"]').element;
      const name = wrapper.get('[data-testid="product-name"]').element;
      expect(follows(stock, name)).toBe(true);
    });

    it('orders brand, name, article number, text 3, price, variant selector', async () => {
      const wrapper = await mount();

      const order = [
        'product-brand',
        'product-name',
        'product-article-number',
        'product-text3',
        'pdp-price-group',
        'variant-selector',
      ].map((id) => wrapper.get(`[data-testid="${id}"]`).element);
      for (let i = 1; i < order.length; i++) {
        expect(follows(order[i - 1]!, order[i]!)).toBe(true);
      }
    });

    it('groups the price and the campaign badges', async () => {
      const wrapper = await mount();

      const group = wrapper.get('[data-testid="pdp-price-group"]').element;
      const ids = Array.from(group.children).map((child) =>
        child.classList.contains('price-display')
          ? 'price'
          : child.getAttribute('data-testid'),
      );
      expect(ids).toEqual(['price', 'pdp-campaign-badges']);
    });

    it("renders the price as the product page's own, the detail variant", async () => {
      const wrapper = await mount();

      expect(wrapper.get('.price-display').attributes('data-variant')).toBe(
        'detail',
      );
    });

    it('shows the brand but no stock, price or variants to a guest asked to sign in', async () => {
      mockIsAuthenticated.value = false;
      const wrapper = await mount(everything({ configurable: true }), true);

      expect(wrapper.find('[data-testid="product-brand"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="stock-indicator"]').exists()).toBe(
        false,
      );
      expect(wrapper.find('[data-testid="pdp-price-group"]').exists()).toBe(
        false,
      );
      expect(wrapper.find('[data-testid="variant-selector"]').exists()).toBe(
        false,
      );
      expect(
        wrapper.find('[data-testid="pdp-sign-in-to-configure-box"]').exists(),
      ).toBe(true);
    });

    it('makes the buy buttons 44 px high, the quote button 8 px further down', async () => {
      const wrapper = await mount();

      expect(wrapper.get('.quantity-input').classes()).toContain('h-11');
      expect(
        wrapper.get('[data-testid="add-to-cart-button"]').classes(),
      ).toContain('h-11');
      const quote = wrapper.findComponent(ProductAddToQuote);
      expect(quote.props('size')).toBe('lg');
      expect(quote.classes()).toContain('mt-2');
    });
  });

  // The variant sheet renders one price per row, and the row must answer to the
  // inc/ex VAT switcher. The parent owns half of that: it resolves each sibling
  // product and hands the row its price. Passing a single pre-picked string here
  // makes the preference unreachable inside the selector, whatever the selector
  // does with it.
  describe('variant price data handed to the selector', () => {
    function captureProps(sink: { value: Record<string, unknown> }) {
      return defineComponent({
        props: [
          'modelValue',
          'variantDimensions',
          'variants',
          'variantProducts',
          'priceIncVatFormatted',
          'priceExVatFormatted',
        ],
        setup(p) {
          return () => {
            sink.value = { ...p };
            return h('div', { 'data-testid': 'variant-selector-stub' });
          };
        },
      });
    }

    it('passes both VAT variants of each sibling price, not one pre-picked string', async () => {
      const sink = { value: {} as Record<string, unknown> };
      const product = makeProduct({
        alias: 'grenror-150-150-88',
        variantDimensions: [{ dimension: 'Variant', value: '88' }],
        variantGroup: {
          variants: [
            { alias: 'grenror-150-150-88', dimension: 'Variant', value: '88' },
            { alias: 'grenror-150-150-90', dimension: 'Variant', value: '90' },
          ],
        },
      });
      mockSiblingProducts.value = {
        products: [
          {
            productId: 2,
            alias: 'grenror-150-150-90',
            name: 'Grenrör 150/150-90',
            articleNumber: 'S1-233-090',
            unitPrice: {
              sellingPriceIncVatFormatted: '950 kr',
              sellingPriceExVatFormatted: '760 kr',
            },
          },
        ],
      };

      await mountProductDetails(
        { product, alias: product.alias },
        {
          global: {
            stubs: { ...defaultStubs, VariantSelector: captureProps(sink) },
          },
        },
      );

      expect(sink.value.variantProducts).toMatchObject({
        'grenror-150-150-90': {
          priceIncVatFormatted: '950 kr',
          priceExVatFormatted: '760 kr',
        },
      });
    });

    it('passes both VAT variants of the parent fallback price', async () => {
      const sink = { value: {} as Record<string, unknown> };
      const product = makeProduct({
        alias: 'grenror-150-150-88',
        variantDimensions: [{ dimension: 'Variant', value: '88' }],
        variantGroup: {
          variants: [
            { alias: 'grenror-150-150-88', dimension: 'Variant', value: '88' },
            { alias: 'grenror-150-150-90', dimension: 'Variant', value: '90' },
          ],
        },
        unitPrice: {
          sellingPriceIncVat: 1200,
          sellingPriceIncVatFormatted: '1 200 kr',
          sellingPriceExVatFormatted: '960 kr',
          isDiscounted: false,
        },
      });

      await mountProductDetails(
        { product, alias: product.alias },
        {
          global: {
            stubs: { ...defaultStubs, VariantSelector: captureProps(sink) },
          },
        },
      );

      expect(sink.value.priceIncVatFormatted).toBe('1 200 kr');
      expect(sink.value.priceExVatFormatted).toBe('960 kr');
    });
  });

  // Each sheet row shows its own variant's image. by-ids leaves the current
  // product out, so the parent hands the selector that one from the product.
  describe('variant images handed to the selector', () => {
    const variantProducts = { value: {} as unknown };
    const Selector = defineComponent({
      props: ['modelValue', 'variantDimensions', 'variants', 'variantProducts'],
      setup(p) {
        return () => {
          variantProducts.value = p.variantProducts;
          return h('div', { 'data-testid': 'variant-selector-stub' });
        };
      },
    });

    const product = makeProduct({
      alias: 'skyddshjalm-gul',
      productImages: [
        { fileName: 'gul.png', url: 'https://cdn.example.test/gul.png' },
        { fileName: 'gul-2.png', url: 'https://cdn.example.test/gul-2.png' },
      ],
      variantDimensions: [{ dimension: 'Färg', value: 'gul' }],
      variantGroup: {
        variants: [
          { alias: 'skyddshjalm-gul', dimension: 'Färg', value: 'gul' },
          { alias: 'skyddshjalm-vit', dimension: 'Färg', value: 'vit' },
          { alias: 'skyddshjalm-bla', dimension: 'Färg', value: 'blå' },
        ],
      },
    });

    async function mountWithSiblings(products: unknown[] | null) {
      mockSiblingProducts.value = products ? { products } : null;
      await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: { ...defaultStubs, VariantSelector: Selector } } },
      );
      return variantProducts.value;
    }

    it("passes each sibling's first image as the file name and url pair, and null for a sibling without one", async () => {
      const map = await mountWithSiblings([
        {
          productId: 2,
          alias: 'skyddshjalm-vit',
          productImages: [
            { fileName: 'vit.png', url: 'https://cdn.example.test/vit.png' },
            {
              fileName: 'vit-2.png',
              url: 'https://cdn.example.test/vit-2.png',
            },
          ],
        },
        { productId: 3, alias: 'skyddshjalm-bla', productImages: [] },
      ]);

      expect(map).toMatchObject({
        'skyddshjalm-vit': {
          image: {
            fileName: 'vit.png',
            url: 'https://cdn.example.test/vit.png',
          },
        },
        'skyddshjalm-bla': { image: null },
      });
    });

    it('keeps a legacy image without a url as its file name', async () => {
      const map = await mountWithSiblings([
        {
          productId: 2,
          alias: 'skyddshjalm-vit',
          productImages: [{ fileName: 'vit.png', url: null }],
        },
      ]);

      expect(map).toMatchObject({
        'skyddshjalm-vit': { image: { fileName: 'vit.png', url: null } },
      });
    });

    it("passes the current product's own image under its alias", async () => {
      const map = await mountWithSiblings([]);

      expect(map).toEqual({
        'skyddshjalm-gul': {
          image: {
            fileName: 'gul.png',
            url: 'https://cdn.example.test/gul.png',
          },
        },
      });
    });

    it('passes no sibling entry while the siblings are loading', async () => {
      const map = await mountWithSiblings(null);

      expect(Object.keys(map as object)).toEqual(['skyddshjalm-gul']);
    });
  });

  describe('current variant seeding', () => {
    // Capture the modelValue the variant selector receives. Reads it in the
    // render fn so the latest value (after the immediate seed watch) wins.
    // The template tag is <VariantSelector>, so that is the stub key.
    function captureSelector(sink: { value: Record<string, string> }) {
      return defineComponent({
        props: ['modelValue', 'variantDimensions', 'variants'],
        setup(p) {
          return () => {
            sink.value = {
              ...((p.modelValue as Record<string, string>) ?? {}),
            };
            return h('div', { 'data-testid': 'variant-selector-stub' });
          };
        },
      });
    }

    function stubsWith(sink: { value: Record<string, string> }) {
      return { ...defaultStubs, VariantSelector: captureSelector(sink) };
    }

    it('seeds the selector with the active sibling variant', async () => {
      const sink = { value: {} as Record<string, string> };
      const product = makeProduct({
        alias: 'grenror-150-150-88',
        variantDimensions: [{ dimension: 'Variant', value: '88' }],
        variantGroup: {
          variants: [
            { alias: 'grenror-150-150-88', dimension: 'Variant', value: '88' },
            { alias: 'grenror-150-150-90', dimension: 'Variant', value: '90' },
          ],
        },
      });

      await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: stubsWith(sink) } },
      );

      expect(sink.value).toEqual({ Variant: '88' });
    });

    it('falls back to the variant label when value is absent', async () => {
      const sink = { value: {} as Record<string, string> };
      const product = makeProduct({
        alias: 'grenror-150-150-88',
        variantDimensions: [{ dimension: 'Variant', value: '88' }],
        variantGroup: {
          variants: [
            { alias: 'grenror-150-150-88', dimension: 'Variant', label: '88' },
            { alias: 'grenror-150-150-90', dimension: 'Variant', label: '90' },
          ],
        },
      });

      await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: stubsWith(sink) } },
      );

      expect(sink.value).toEqual({ Variant: '88' });
    });

    it('leaves the selection empty when no variant alias matches the product', async () => {
      const sink = { value: { seeded: 'no' } as Record<string, string> };
      const product = makeProduct({
        alias: 'parent-product',
        variantDimensions: [{ dimension: 'Variant', value: 'A' }],
        variantGroup: {
          variants: [
            { alias: 'child-a', dimension: 'Variant', value: 'A' },
            { alias: 'child-b', dimension: 'Variant', value: 'B' },
          ],
        },
      });

      await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: stubsWith(sink) } },
      );

      expect(sink.value).toEqual({});
    });
  });

  // Two variant dimensions arrive as a tree: the alias sits under an
  // alias-less node, so nothing on the top level can be navigated to.
  describe('two-dimension variant tree', () => {
    const m12 = () =>
      makeProduct({
        productId: 1008,
        alias: 'sexkantskruv-m12x60-din-933-rostfri-a2',
        variantDimensions: [
          { dimension: 'Längd', value: '60 mm' },
          { dimension: 'Gänga', value: 'm12' },
        ],
        variantGroup: { variants: twoDimensionTree },
      });

    function pickingSelector(
      sink: { value: Record<string, unknown> },
      pick: Record<string, string>,
    ) {
      return defineComponent({
        props: ['modelValue', 'variantDimensions', 'variants', 'combinations'],
        emits: ['update:modelValue'],
        setup(p, { emit }) {
          return () => {
            sink.value = { ...p };
            return h('button', {
              'data-testid': 'pick-variant',
              onClick: () =>
                emit('update:modelValue', {
                  ...(p.modelValue as Record<string, string>),
                  ...pick,
                }),
            });
          };
        },
      });
    }

    async function mountPicking(pick: Record<string, string>) {
      const sink = { value: {} as Record<string, unknown> };
      const product = m12();
      pdpRoute.params = {
        alias: [
          'testkategori-l3',
          'testkategori-l6',
          'sexkantskruv-m12x60-din-933-rostfri-a2',
        ],
      };
      const wrapper = await mountProductDetails(
        { product, alias: product.alias },
        {
          global: {
            stubs: {
              ...defaultStubs,
              VariantSelector: pickingSelector(sink, pick),
            },
          },
        },
      );
      navigateToMock.mockClear();
      return { wrapper, sink };
    }

    afterEach(() => {
      pdpRoute.params = {};
    });

    it('seeds both dimensions from the current product', async () => {
      const { sink } = await mountPicking({});

      expect(sink.value.modelValue).toEqual({ Gänga: 'm12', Längd: '60 mm' });
    });

    it("navigates to the picked sibling's own canonical", async () => {
      mockSiblingProducts.value = {
        products: [
          {
            productId: 1007,
            alias: 'sexkantskruv-m10x50-din-933-rostfri-a2',
            canonicalUrl:
              '/se/sv/fastelement/sexkantskruv-m10x50-din-933-rostfri-a2',
          },
        ],
      };
      const { wrapper } = await mountPicking({ Gänga: 'm10' });

      await wrapper.find('[data-testid="pick-variant"]').trigger('click');
      await flushPromises();

      expect(navigateToMock).toHaveBeenCalledWith(
        '/se/sv/p/fastelement/sexkantskruv-m10x50-din-933-rostfri-a2',
      );
    });

    it('swaps the last segment while the sibling data has not landed', async () => {
      const { wrapper } = await mountPicking({ Längd: '40 mm' });

      await wrapper.find('[data-testid="pick-variant"]').trigger('click');
      await flushPromises();

      expect(navigateToMock).toHaveBeenCalledWith(
        '/se/sv/p/testkategori-l3/testkategori-l6/sexkantskruv-m8x40-din-933-rostfri-a2',
      );
    });

    it('navigates to exactly the variant when two choices change at once', async () => {
      const { wrapper } = await mountPicking({ Gänga: 'm8', Längd: '40 mm' });

      await wrapper.find('[data-testid="pick-variant"]').trigger('click');
      await flushPromises();

      expect(navigateToMock).toHaveBeenCalledWith(
        '/se/sv/p/testkategori-l3/testkategori-l6/sexkantskruv-m8x40-din-933-rostfri-a2',
      );
    });

    it('asks for every sibling below the top level, not the top nodes', async () => {
      await mountPicking({});

      const byIds = mockUseFetch.mock.calls.find(
        ([url]) => url === '/api/products/by-ids',
      );
      const query = (byIds?.[1] as { query: { value: { ids: string } } }).query
        .value;
      expect(query.ids).toBe('1007,1006');
    });
  });

  // The page loads the product and hands it down. If this component ever asks
  // for one again, every PDP pays for two requests — so the mock is watched for
  // a product-by-alias url rather than trusted not to see one.
  // A product sold in several SKUs of its own, as the API sends it: one
  // `DefaultProduct` dimension row and node, the choice only in `skus`.
  describe('a product sold in several SKUs', () => {
    const stock = (totalStock: number) => ({
      inStock: totalStock,
      oversellable: 0,
      totalStock,
      static: 0,
    });
    const product = makeProduct({
      productId: 1099,
      alias: 'skyddsglasogon-klar-en-166',
      name: 'Skyddsglasögon klar EN 166',
      articleNumber: 'SKY-GLAS-KLAR',
      totalStock: stock(289),
      skus: [
        {
          skuId: 1099,
          name: 'Skyddsglasögon klar',
          articleNumber: 'SKY-GLAS-KLAR',
          stock: stock(284),
        },
        {
          skuId: 1113,
          name: 'S',
          articleNumber: 'SKY-GLAS-KLAR-S',
          stock: stock(5),
        },
        {
          skuId: 1114,
          name: 'M',
          articleNumber: 'SKY-GLAS-KLAR-M',
          stock: stock(0),
        },
      ],
      variantDimensions: [
        {
          dimension: 'DefaultProduct',
          value: 'skyddsglasögon klar en 166',
          label: 'Skyddsglasögon klar EN 166',
        },
      ],
      variantGroup: {
        variants: [
          {
            alias: 'skyddsglasogon-klar-en-166',
            dimension: 'DefaultProduct',
            value: 'skyddsglasögon klar en 166',
            skuId: 0,
          },
        ],
      },
    });

    const openSkuSheet = vi.fn();
    const received = { skuOptions: [] as { skuId: number }[] };

    const Selector = defineComponent({
      props: ['modelValue', 'skuOptions', 'skuId'],
      emits: ['update:modelValue', 'update:skuId'],
      setup(p, { emit, expose }) {
        expose({ openSkuSheet });
        return () => {
          received.skuOptions = (p.skuOptions as { skuId: number }[]) ?? [];
          return h(
            'div',
            { 'data-testid': 'sku-selector-stub' },
            [1113, 1114].map((skuId) =>
              h('button', {
                'data-testid': `pick-${skuId}`,
                onClick: () => emit('update:skuId', skuId),
              }),
            ),
          );
        };
      },
    });

    const stubs = {
      ...defaultStubs,
      VariantSelector: Selector,
      StockIndicator: {
        template:
          '<span class="stock-indicator" :data-total="stock?.totalStock" />',
        props: ['stock'],
      },
      QuantityInput: {
        template:
          '<div class="quantity-input" :data-max="max"><button data-testid="set-quantity-20" @click="$emit(\'update:modelValue\', 20)" /></div>',
        props: ['modelValue', 'min', 'max'],
        emits: ['update:modelValue'],
      },
    };

    async function mountSkuProduct(p: DetailProduct = product) {
      return mountProductDetails(
        { product: p, alias: p.alias },
        { global: { stubs } },
      );
    }

    async function pick(
      wrapper: Awaited<ReturnType<typeof mountSkuProduct>>,
      skuId: number,
    ) {
      await wrapper.find(`[data-testid="pick-${skuId}"]`).trigger('click');
      await flushPromises();
    }

    const addButton = (wrapper: Awaited<ReturnType<typeof mountSkuProduct>>) =>
      wrapper.find('[data-testid="add-to-cart-button"]');

    beforeEach(() => {
      mockAddItem.mockClear();
      openSkuSheet.mockClear();
      received.skuOptions = [];
    });

    it('hands every SKU to the selector', async () => {
      await mountSkuProduct();

      expect(received.skuOptions.map((s) => s.skuId)).toEqual([
        1099, 1113, 1114,
      ]);
    });

    it('asks for a pick instead of adding before one is made', async () => {
      const wrapper = await mountSkuProduct();

      expect(addButton(wrapper).text()).toBe('product.choose_variant');
      await addButton(wrapper).trigger('click');

      expect(openSkuSheet).toHaveBeenCalledOnce();
      expect(mockAddItem).not.toHaveBeenCalled();
    });

    it('adds the picked SKU, not the first one', async () => {
      const wrapper = await mountSkuProduct();
      await pick(wrapper, 1113);

      expect(addButton(wrapper).text()).toBe('product.add_to_cart');
      await addButton(wrapper).trigger('click');

      expect(mockAddItem).toHaveBeenCalledWith(1113, 1);
      expect(openSkuSheet).not.toHaveBeenCalled();
    });

    it('shows the product stock before a pick and the picked SKU stock after', async () => {
      const wrapper = await mountSkuProduct();
      const indicator = () =>
        wrapper.find('.stock-indicator').attributes('data-total');

      expect(indicator()).toBe('289');
      await pick(wrapper, 1113);
      expect(indicator()).toBe('5');
    });

    it('caps the quantity at the picked SKU stock', async () => {
      const wrapper = await mountSkuProduct();
      await pick(wrapper, 1113);

      expect(wrapper.find('.quantity-input').attributes('data-max')).toBe('5');
    });

    it('lowers a quantity set before the pick to the picked SKU stock', async () => {
      const wrapper = await mountSkuProduct();
      await wrapper.find('[data-testid="set-quantity-20"]').trigger('click');
      await pick(wrapper, 1113);

      await addButton(wrapper).trigger('click');

      expect(mockAddItem).toHaveBeenCalledWith(1113, 5);
    });

    it('shows the out-of-stock block for a picked SKU without stock', async () => {
      const wrapper = await mountSkuProduct();
      await pick(wrapper, 1114);

      expect(wrapper.find('[data-testid="oos-block"]').exists()).toBe(true);
      expect(addButton(wrapper).exists()).toBe(false);
      // The picker stays, so another SKU can still be chosen.
      expect(wrapper.find('[data-testid="sku-selector-stub"]').exists()).toBe(
        true,
      );
    });

    it('hands the picked SKU article number to the top area', async () => {
      const wrapper = await mountSkuProduct();
      const artNr = () =>
        wrapper.findComponent(ProductTopArea).props('articleNumber');

      expect(artNr()).toBeUndefined();
      await pick(wrapper, 1113);
      expect(artNr()).toBe('SKY-GLAS-KLAR-S');
    });

    it('leaves a single-SKU product on its own article number', async () => {
      const wrapper = await mountSkuProduct(
        makeProduct({
          skus: [{ skuId: 101, articleNumber: 'SKU-OWN', stock: stock(10) }],
        }),
      );

      expect(
        wrapper.findComponent(ProductTopArea).props('articleNumber'),
      ).toBeUndefined();
    });

    it('renders no selector for a single-SKU product with only its own DefaultProduct row', async () => {
      const wrapper = await mountSkuProduct(
        makeProduct({
          variantDimensions: product.variantDimensions,
          variantGroup: product.variantGroup,
        }),
      );

      expect(wrapper.find('[data-testid="sku-selector-stub"]').exists()).toBe(
        false,
      );
      expect(addButton(wrapper).text()).toBe('product.add_to_cart');
      await addButton(wrapper).trigger('click');
      expect(mockAddItem).toHaveBeenCalledWith(101, 1);
    });
  });

  describe('the product it is given', () => {
    it('makes no request for the product', async () => {
      const product = makeProduct();

      await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: defaultStubs } },
      );

      // The by-ids and related endpoints live under the same prefix, so the
      // check is for this product's own url, not for the prefix.
      const urls = mockUseFetch.mock.calls.map(([urlOrFn]) =>
        typeof urlOrFn === 'function' ? urlOrFn() : urlOrFn,
      );
      expect(urls).not.toContain(`/api/products/${product.alias}`);
    });

    it("builds its own requests from the URL alias, not the product's", async () => {
      // A locale fallback answers the requested address with the
      // default-language product, whose own alias is a different one. Asking
      // under the product's alias would quietly move every follow-up request
      // to the other locale's product.
      const product = makeProduct({ alias: 'wood-screw-sv' });

      await mountProductDetails(
        { product, alias: 'wood-screw-se' },
        { global: { stubs: defaultStubs } },
      );

      const urls = mockUseFetch.mock.calls.map(([urlOrFn]) =>
        typeof urlOrFn === 'function' ? urlOrFn() : urlOrFn,
      );
      expect(urls).toContain('/api/products/wood-screw-se/related');
      expect(urls).not.toContain('/api/products/wood-screw-sv/related');
    });
  });

  // The star is the only thing on this row with an on/off state, and its fill
  // is what carries it. ProductCard asserts the same pair on its own button.
  describe('the favourite star', () => {
    let originalFeatures: PublicTenantConfig['features'];

    beforeEach(() => {
      const { tenant } = useTenant();
      assert.isDefined(tenant.value);
      originalFeatures = tenant.value.features;
      tenant.value.features = {
        ...originalFeatures,
        wishlist: { enabled: true },
      };
      mockIsAuthenticated.value = true;
      mockIsFavorite.mockReturnValue(false);
    });

    afterEach(() => {
      const { tenant } = useTenant();
      assert.isDefined(tenant.value);
      tenant.value.features = originalFeatures;
    });

    // The star reaches the DOM through lucide's inner `Icon`, which
    // defaultStubs replaces. `fill` is not one of the stub's props, so it
    // lands as an attribute and the binding under test stays assertable.
    async function mountFavouriteButton() {
      const product = makeProduct();
      const wrapper = await mountProductDetails(
        { product, alias: product.alias },
        { global: { stubs: defaultStubs } },
      );
      return wrapper.get('[data-testid="pdp-save-favourite"]');
    }

    it('fills the star when the product is a favourite', async () => {
      mockIsFavorite.mockReturnValue(true);

      const button = await mountFavouriteButton();

      expect(button.attributes('data-favorited')).toBe('true');
      expect(button.get('[data-name="star"]').attributes('fill')).toBe(
        'currentColor',
      );
    });

    it('leaves the star outlined when the product is not a favourite', async () => {
      const button = await mountFavouriteButton();

      expect(button.attributes('data-favorited')).toBe('false');
      expect(button.get('[data-name="star"]').attributes('fill')).toBe('none');
    });
  });

  // A rep working for a customer keeps no lists or favourites, so the page
  // offers nowhere to save to. A rep at its own company is a buyer there.
  describe('favourite and list controls per reader', () => {
    let originalFeatures: PublicTenantConfig['features'];

    beforeEach(() => {
      const { tenant } = useTenant();
      assert.isDefined(tenant.value);
      originalFeatures = tenant.value.features;
      tenant.value.features = {
        ...originalFeatures,
        wishlist: { enabled: true },
      };
      mockIsAuthenticated.value = true;
    });

    afterEach(() => {
      const { tenant } = useTenant();
      assert.isDefined(tenant.value);
      tenant.value.features = originalFeatures;
      mockInCustomerSession.value = false;
    });

    async function mountForReader() {
      const product = makeProduct();
      return mountProductDetails({ product, alias: product.alias });
    }

    it('offers a buyer the favourite, the lists and their dialog', async () => {
      const wrapper = await mountForReader();

      expect(wrapper.find('[data-testid="pdp-save-favourite"]').exists()).toBe(
        true,
      );
      expect(wrapper.find('[data-testid="pdp-add-to-lists"]').exists()).toBe(
        true,
      );
      expect(wrapper.findComponent({ name: 'AddToListDialog' }).exists()).toBe(
        true,
      );
    });

    it('offers a rep in a customer session neither, and no dialog', async () => {
      mockInCustomerSession.value = true;

      const wrapper = await mountForReader();

      expect(wrapper.find('[data-testid="pdp-save-favourite"]').exists()).toBe(
        false,
      );
      expect(wrapper.find('[data-testid="pdp-add-to-lists"]').exists()).toBe(
        false,
      );
      expect(wrapper.findComponent({ name: 'AddToListDialog' }).exists()).toBe(
        false,
      );
      expect(wrapper.find('[data-testid="pdp-print"]').exists()).toBe(true);
    });
  });

  // A guest on a configurable product: configuring needs sign-in, so the page
  // offers no price and no plain add, and its top area has the configurator
  // page's shape.
  describe('asking a guest to sign in to configure', () => {
    const everything = () =>
      makeProduct({
        configurable: true,
        discountCampaigns: [{ name: 'Spring Sale', hideTitle: false }],
        discountType: 'PRICE_CAMPAIGN',
        texts: { text1: 'Description', text2: 'Short', text3: 'Extra copy' },
        variantDimensions: [{ dimension: 'Variant', value: '88' }],
        skus: [
          { skuId: 101, name: '88', stock: { totalStock: 10 } },
          { skuId: 102, name: '90', stock: { totalStock: 10 } },
        ],
      });

    const stubs = {
      ...defaultStubs,
      VariantSelector: { template: '<div data-testid="variant-selector" />' },
    };

    async function mountGuest(signInToConfigure: boolean) {
      const product = everything();
      return mountProductDetails(
        { product, alias: product.alias, signInToConfigure },
        { global: { stubs } },
      );
    }

    beforeEach(() => {
      mockIsAuthenticated.value = false;
      mockOpenSheet.mockClear();
      defineProductMock.mockClear();
    });

    function publishedOffers(): unknown {
      const input = defineProductMock.mock.lastCall?.[0];
      assert.isDefined(input);
      return toValue(input).offers;
    }

    afterEach(() => {
      mockIsAuthenticated.value = true;
    });

    it('shows no price, add, stock, campaigns or variant selector', async () => {
      const wrapper = await mountGuest(true);

      expect(wrapper.find('[data-testid="pdp-price"]').exists()).toBe(false);
      expect(wrapper.find('.price-display').exists()).toBe(false);
      expect(wrapper.find('[data-testid="add-to-cart-button"]').exists()).toBe(
        false,
      );
      expect(wrapper.find('.quantity-input').exists()).toBe(false);
      expect(wrapper.find('[data-testid="stock-indicator"]').exists()).toBe(
        false,
      );
      expect(wrapper.find('[data-testid="pdp-campaign-badges"]').exists()).toBe(
        false,
      );
      expect(wrapper.find('[data-testid="variant-selector"]').exists()).toBe(
        false,
      );
    });

    it('publishes no Schema.org offer, as the configurator page does not', async () => {
      await mountGuest(true);

      expect(publishedOffers()).toBeUndefined();
    });

    it('keeps the name, the extra copy, the print row and the tabs', async () => {
      const wrapper = await mountGuest(true);

      expect(wrapper.find('[data-testid="product-name"]').text()).toBe(
        'Test Product',
      );
      expect(wrapper.find('[data-testid="product-text3"]').text()).toBe(
        'Extra copy',
      );
      expect(wrapper.find('[data-testid="pdp-print"]').exists()).toBe(true);
      expect(wrapper.findComponent({ name: 'ProductTabs' }).exists()).toBe(
        true,
      );
    });

    it('says why in a box whose own "Logga in" link opens the sign-in sheet', async () => {
      const wrapper = await mountGuest(true);

      const box = wrapper.get('[data-testid="pdp-sign-in-to-configure-box"]');
      expect(box.attributes('role')).toBe('note');
      expect(box.text()).toContain('configurator.configurable_product');
      expect(box.text()).toContain('configurator.sign_in_as_business_customer');
      const link = box.get('[data-testid="pdp-sign-in-to-configure"]');
      expect(link.element.tagName).toBe('BUTTON');
      expect(link.attributes('type')).toBe('button');
      expect(link.text()).toBe('auth.sign_in');

      await link.trigger('click');
      expect(mockOpenSheet).toHaveBeenCalledTimes(1);
    });

    it('puts the box last in the middle column, below the extra copy', async () => {
      const wrapper = await mountGuest(true);

      const info = wrapper.get('[data-testid="product-name"]').element
        .parentElement?.parentElement;
      assert.isDefined(info);
      const children = Array.from(info?.children ?? []);
      expect(children.at(-1)?.getAttribute('data-testid')).toBe(
        'pdp-sign-in-to-configure-box',
      );
      expect(children.at(-2)?.getAttribute('data-testid')).toBe(
        'product-text3',
      );
      expect(
        wrapper.findAll('[data-testid="pdp-sign-in-to-configure-box"]'),
      ).toHaveLength(1);
    });

    it('holds only the info card in the aside, with no buy button above it', async () => {
      const wrapper = await mountGuest(true);

      const children = Array.from(wrapper.get('aside').element.children);
      expect(children).toHaveLength(1);
      expect(children[0]?.getAttribute('data-testid')).toBe('pdp-info-card');
    });

    it('is the ordinary page without the flag', async () => {
      const wrapper = await mountGuest(false);

      expect(publishedOffers()).toMatchObject({ '@type': 'Offer' });
      expect(wrapper.find('.price-display').exists()).toBe(true);
      expect(wrapper.find('[data-testid="stock-indicator"]').exists()).toBe(
        true,
      );
      expect(wrapper.find('[data-testid="pdp-campaign-badges"]').exists()).toBe(
        true,
      );
      expect(wrapper.find('[data-testid="add-to-cart-button"]').exists()).toBe(
        true,
      );
      expect(wrapper.find('[data-testid="variant-selector"]').exists()).toBe(
        true,
      );
      expect(
        wrapper.find('[data-testid="pdp-sign-in-to-configure"]').exists(),
      ).toBe(false);
      expect(
        wrapper.find('[data-testid="pdp-sign-in-to-configure-box"]').exists(),
      ).toBe(false);
    });
  });

  // A configurable product on a tenant in catalogue mode: nothing can be
  // configured, so the page is the ordinary one without what belongs to the
  // catalogue SKU. Its price is not what a configuration costs.
  describe('a configurable product in catalogue mode', () => {
    const everything = () =>
      makeProduct({
        configurable: true,
        discountCampaigns: [{ name: 'Spring Sale', hideTitle: false }],
        discountType: 'PRICE_CAMPAIGN',
        texts: { text1: 'Description', text2: 'Short', text3: 'Extra copy' },
        variantDimensions: [{ dimension: 'Variant', value: '88' }],
        skus: [
          { skuId: 101, name: '88', stock: { totalStock: 10 } },
          { skuId: 102, name: '90', stock: { totalStock: 10 } },
        ],
      });

    const stubs = {
      ...defaultStubs,
      VariantSelector: { template: '<div data-testid="variant-selector" />' },
    };

    async function mountInCatalogue(configurableInCatalogue: boolean) {
      const product = everything();
      return mountProductDetails(
        { product, alias: product.alias, configurableInCatalogue },
        { global: { stubs } },
      );
    }

    beforeEach(() => {
      mockIsCatalogMode.value = true;
      defineProductMock.mockClear();
    });

    afterEach(() => {
      mockIsCatalogMode.value = false;
      mockIsAuthenticated.value = true;
    });

    function publishedOffers(): unknown {
      const input = defineProductMock.mock.lastCall?.[0];
      assert.isDefined(input);
      return toValue(input).offers;
    }

    it('shows no price, stock, campaigns or variant selector', async () => {
      const wrapper = await mountInCatalogue(true);

      expect(wrapper.find('[data-testid="pdp-price"]').exists()).toBe(false);
      expect(wrapper.find('.price-display').exists()).toBe(false);
      expect(wrapper.find('[data-testid="stock-indicator"]').exists()).toBe(
        false,
      );
      expect(wrapper.find('[data-testid="pdp-campaign-badges"]').exists()).toBe(
        false,
      );
      expect(wrapper.find('[data-testid="variant-selector"]').exists()).toBe(
        false,
      );
    });

    it('publishes no Schema.org offer', async () => {
      await mountInCatalogue(true);

      expect(publishedOffers()).toBeUndefined();
    });

    it('says nothing about signing in or configuring', async () => {
      const wrapper = await mountInCatalogue(true);

      expect(
        wrapper.find('[data-testid="pdp-sign-in-to-configure-box"]').exists(),
      ).toBe(false);
      expect(wrapper.text()).not.toContain('configurator.');
    });

    it('says nothing about signing in or configuring to a guest either', async () => {
      mockIsAuthenticated.value = false;

      const wrapper = await mountInCatalogue(true);

      expect(
        wrapper.find('[data-testid="pdp-sign-in-to-configure-box"]').exists(),
      ).toBe(false);
      expect(wrapper.text()).not.toContain('configurator.');
    });

    it('offers no add, even where the tenant would allow one', async () => {
      // The flag shuts the purchase block by itself, not only through the
      // tenant's mode.
      mockIsCatalogMode.value = false;

      const wrapper = await mountInCatalogue(true);

      expect(wrapper.find('[data-testid="pdp-actions"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="add-to-cart-button"]').exists()).toBe(
        false,
      );
      expect(wrapper.find('.quantity-input').exists()).toBe(false);
    });

    it('keeps the name, the extra copy, the info card and the tabs', async () => {
      const wrapper = await mountInCatalogue(true);

      expect(wrapper.find('[data-testid="product-name"]').text()).toBe(
        'Test Product',
      );
      expect(wrapper.find('[data-testid="product-text3"]').text()).toBe(
        'Extra copy',
      );
      expect(wrapper.find('[data-testid="pdp-print"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="pdp-add-to-lists"]').exists()).toBe(
        true,
      );
      expect(wrapper.findComponent({ name: 'ProductTabs' }).exists()).toBe(
        true,
      );
    });

    it('is the ordinary catalogue-mode page without the flag', async () => {
      const wrapper = await mountInCatalogue(false);

      expect(publishedOffers()).toMatchObject({ '@type': 'Offer' });
      expect(wrapper.find('.price-display').exists()).toBe(true);
      expect(wrapper.find('[data-testid="stock-indicator"]').exists()).toBe(
        true,
      );
      expect(wrapper.find('[data-testid="variant-selector"]').exists()).toBe(
        true,
      );
      expect(wrapper.find('[data-testid="add-to-cart-button"]').exists()).toBe(
        false,
      );
    });
  });
});

describe('ProductDetails print-only extra images', () => {
  it('loads them with the page, so the data sheet prints them', async () => {
    const product = makeProduct({
      productImages: [
        { fileName: 'product.jpg', isPrimary: true, url: '' },
        { fileName: 'product-side.jpg', url: '' },
        { fileName: 'product-back.jpg', url: '' },
      ],
    });
    const wrapper = await mountProductDetails(
      { product, alias: product.alias ?? '' },
      { global: { stubs: defaultStubs } },
    );

    const tiles = wrapper.findAll(
      '[data-testid="pdp-print-extra-images"] geins-image-stub',
    );
    expect(tiles).toHaveLength(2);
    expect(tiles.map((tile) => tile.attributes('loading'))).toEqual([
      'eager',
      'eager',
    ]);
  });
});
