import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  ref,
  computed,
  defineComponent,
  h,
  Suspense,
  type Component,
} from 'vue';
import { flushPromises } from '@vue/test-utils';
import { mountComponent, type MountOptionsFor } from '../../utils/component';
import ProductDetails from '../../../app/components/pages/ProductDetails.vue';
import type { DetailProduct } from '../../../shared/types/commerce';

async function mountProductDetails(
  props: { product: DetailProduct; alias: string },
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

const mockCanAccess = vi.fn<(featureName: string) => boolean>(() => true);
vi.mock('../../../app/composables/useFeatureAccess', () => ({
  useFeatureAccess: () => ({
    canAccess: mockCanAccess,
    // The quote menu under the cart row asks this, from the same flags.
    canRequestQuotes: () =>
      mockCanAccess('quotes') && mockCanAccess('quoteRequests'),
  }),
}));

let mockCartValue: { items: { skuId: number; quantity: number }[] } = {
  items: [],
};
vi.mock('~/stores/cart', () => ({
  useCartStore: () => ({
    addItem: vi.fn(),
    isLoading: false,
    get cart() {
      return mockCartValue;
    },
  }),
}));

const showStockRef = ref(true);
vi.mock('../../../app/composables/useStockVisibility', () => ({
  useStockVisibility: () => ({ showStock: computed(() => showStockRef.value) }),
}));

// The product is a prop now; what is left for this mock are the fetches the
// component still owns (related, siblings, CMS), none of which this file reads.
const mockUseFetch = vi.fn(() => ({
  data: ref(null),
  error: ref(null),
  status: ref('success'),
  pending: ref(false),
  refresh: vi.fn(),
  execute: vi.fn(),
}));

vi.mock('#app/composables/fetch', () => ({
  useFetch: (...args: Parameters<typeof mockUseFetch>) => mockUseFetch(...args),
}));
vi.stubGlobal('useFetch', mockUseFetch);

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
vi.stubGlobal(
  'defineProduct',
  vi.fn(() => ({})),
);
vi.stubGlobal(
  'defineBreadcrumb',
  vi.fn(() => ({})),
);

vi.mock('@unhead/schema-org/vue', () => ({
  defineProduct: vi.fn(() => ({})),
  defineBreadcrumb: vi.fn(() => ({})),
}));

const { schemaOrgComposablePath } = vi.hoisted(() => {
  const nodeModule = require.resolve('nuxt-schema-org/schema');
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
  Icon: { template: '<span />', props: ['name'] },
  NuxtIcon: { template: '<span />', props: ['name'] },
  ProductGallery: true,
  ProductDetailsSkeleton: { template: '<div data-testid="pdp-loading" />' },
  EmptyState: {
    template: '<div data-testid="pdp-error" />',
    props: ['icon', 'title', 'description', 'actionLabel', 'actionTo'],
  },
  AppBreadcrumbs: true,
  ErrorBoundary: { template: '<div><slot /></div>', props: ['section'] },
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

describe('ProductDetails out-of-stock', () => {
  beforeEach(() => {
    mockCanAccess.mockReturnValue(true);
    showStockRef.value = true;
  });

  it('OOS PDP hides qty + add-to-cart and shows OOS block', async () => {
    const product = makeProduct({
      totalStock: { inStock: 0, oversellable: 0, totalStock: 0, static: 0 },
    });

    const wrapper = await mountProductDetails(
      { product, alias: product.alias },
      { global: { stubs: defaultStubs } },
    );

    expect(wrapper.find('[data-testid="pdp-actions"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="oos-block"]').exists()).toBe(true);
    // OOS already shows its own block; the max-quantity notice must not
    // double up underneath it (cartIsFull is also true when stock is 0).
    expect(wrapper.find('[data-testid="pdp-max-quantity-info"]').exists()).toBe(
      false,
    );
  });

  it('in-stock PDP shows qty + add-to-cart and hides OOS block', async () => {
    const product = makeProduct({
      totalStock: { inStock: 5, oversellable: 0, totalStock: 5, static: 0 },
    });

    const wrapper = await mountProductDetails(
      { product, alias: product.alias },
      { global: { stubs: defaultStubs } },
    );

    expect(wrapper.find('[data-testid="pdp-actions"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="oos-block"]').exists()).toBe(false);
  });

  it('stock visibility off: OOS PDP still swaps to the OOS block', async () => {
    // showStock controls the in-stock badge, not purchase gating. OOS UI
    // must always fire when the product is truly unavailable.
    showStockRef.value = false;
    const product = makeProduct({
      totalStock: { inStock: 0, oversellable: 0, totalStock: 0, static: 0 },
    });

    const wrapper = await mountProductDetails(
      { product, alias: product.alias },
      { global: { stubs: defaultStubs } },
    );

    expect(wrapper.find('[data-testid="pdp-actions"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="oos-block"]').exists()).toBe(true);
  });

  it('on-demand product (static stock > 0) renders normal actions', async () => {
    const product = makeProduct({
      totalStock: { inStock: 0, oversellable: 0, totalStock: 0, static: 1 },
    });

    const wrapper = await mountProductDetails(
      { product, alias: product.alias },
      { global: { stubs: defaultStubs } },
    );

    expect(wrapper.find('[data-testid="pdp-actions"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="oos-block"]').exists()).toBe(false);
  });

  it('cart already holds all available stock: disables add-to-cart but keeps actions visible', async () => {
    // Stock=1 and the user already has the selected SKU in cart with qty=1,
    // so effective remaining is 0. Per Ralph's pattern, the product is not
    // out-of-stock — it has 1 unit, just not for this user right now. Keep
    // the action row visible, disable both stepper + button.
    const product = makeProduct({
      totalStock: { inStock: 1, oversellable: 0, totalStock: 1, static: 0 },
    });
    mockCartValue = { items: [{ skuId: 101, quantity: 1 }] };

    const wrapper = await mountProductDetails(
      { product, alias: product.alias },
      { global: { stubs: defaultStubs } },
    );

    expect(wrapper.find('[data-testid="pdp-actions"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="oos-block"]').exists()).toBe(false);
    const btn = wrapper.find('[data-testid="add-to-cart-button"]');
    expect(btn.exists()).toBe(true);
    expect(btn.attributes('disabled')).toBeDefined();
    // Max-stock notice shows when the button is disabled by a full cart.
    expect(wrapper.find('[data-testid="pdp-max-quantity-info"]').exists()).toBe(
      true,
    );

    // Cleanup for the next test
    mockCartValue = { items: [] };
  });
});
