// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { ref, computed, onMounted, defineComponent, h, Suspense } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { useAuthStore } from '../../../app/stores/auth';

// ---------------------------------------------------------------------------
// Mock Nuxt auto-imports
// ---------------------------------------------------------------------------
vi.stubGlobal('definePageMeta', vi.fn());
vi.stubGlobal('useHead', vi.fn());

vi.mock('#app/composables/head', () => ({
  useHead: vi.fn(),
  useHeadSafe: vi.fn(),
  useServerHead: vi.fn(),
  useServerHeadSafe: vi.fn(),
  useSeoMeta: vi.fn(),
  useServerSeoMeta: vi.fn(),
  injectHead: vi.fn(),
}));

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    // A name shows as `key:name`, so a test can see which name a text got.
    t: (key: string, params?: { name?: string }) =>
      params?.name ? `${key}:${params.name}` : key,
    locale: ref('en'),
  }),
}));

vi.stubGlobal('computed', computed);
vi.stubGlobal('onMounted', onMounted);

// Mock useLocaleMarket — URL-based locale/market routing composable
vi.stubGlobal('useLocaleMarket', () => ({
  currentMarket: computed(() => 'se'),
  currentLocale: computed(() => 'en'),
  localePath: (path: string) =>
    `/se/en${path.startsWith('/') ? path : '/' + path}`,
  getCleanPath: () => '/',
  switchLocale: vi.fn(),
  switchMarket: vi.fn(),
}));

vi.mock('../../../app/composables/useLocaleMarket', () => ({
  useLocaleMarket: () => ({
    currentMarket: computed(() => 'se'),
    currentLocale: computed(() => 'en'),
    localePath: (path: string) =>
      `/se/en${path.startsWith('/') ? path : '/' + path}`,
    getCleanPath: () => '/',
    switchLocale: vi.fn(),
    switchMarket: vi.fn(),
  }),
}));

// Mock useFormatLocale — the BCP-47 tag dates and amounts are formatted with
vi.stubGlobal('useFormatLocale', () => ({
  formatLocale: computed(() => 'en-GB'),
}));

vi.mock('../../../app/composables/useFormatLocale', () => ({
  useFormatLocale: () => ({
    formatLocale: computed(() => 'en-GB'),
  }),
}));

// The page reads the tenant timezone, and the real useFeatureAccess reads the
// features, so a test writes the configured value itself. Unmocked, the real
// composable fetches /api/config through the routed useFetch stub below, which
// expects a plain URL string and throws on the key this composable passes.
const ALL_ON = () => ({
  quotes: { enabled: true },
  orderHistory: { enabled: true },
  lists: { enabled: true },
});
const mockFeatures = ref<Record<string, { enabled: boolean }>>(ALL_ON());
vi.mock('../../../app/composables/useTenant', () => ({
  useTenant: () => ({
    timezone: computed(() => undefined),
    features: computed(() => mockFeatures.value),
  }),
}));

const mockShowIncVat = ref(true);
vi.mock('../../../app/composables/useVatDisplay', () => ({
  useVatDisplay: () => ({ showIncVat: computed(() => mockShowIncVat.value) }),
}));

// Like Nuxt's callOnce on a first call: resolves once the factory's promise has.
async function callOnceStub(_key: string, fn: () => unknown) {
  await fn();
}
vi.stubGlobal('callOnce', vi.fn(callOnceStub));

vi.mock('#app/composables/once', () => ({ callOnce: callOnceStub }));

// ---------------------------------------------------------------------------
// Mock useFetch — URL-aware so each endpoint can be controlled independently
// ---------------------------------------------------------------------------
let mockOrdersData: { orders: unknown[]; total: number } | null = {
  orders: [],
  total: 0,
};
let mockOrdersPending = false;
let mockOrdersError: Error | null = null;
const mockOrdersRefresh = vi.fn();
let mockProductsData: {
  products: unknown[];
  total?: number;
  mostPurchasedName?: string | null;
} | null = {
  products: [],
};
let mockProductsPending = false;
let mockProductsError: Error | null = null;
const mockProductsRefresh = vi.fn();
let mockListsData: { lists: unknown[]; total?: number } | null = { lists: [] };
let mockListsPending = false;

let mockCompanyData: { company: { buyers: unknown[] | null } } | null = null;
let mockCompanyPending = false;
let mockCompanyError: Error | null = null;

type FetchOptions = { immediate?: boolean; key?: string };
const fetchCalls: Array<{ url: string; opts?: FetchOptions }> = [];
// The requests the page lets run: `immediate: false` sends none.
const requested = (url: string) =>
  fetchCalls.filter(
    (call) => call.url === url && call.opts?.immediate !== false,
  );

function routedUseFetch(url: string, opts?: FetchOptions) {
  fetchCalls.push({ url, opts });
  if (url.includes('/api/portal/company')) {
    return {
      data: ref(mockCompanyData),
      pending: ref(mockCompanyPending),
      error: ref(mockCompanyError),
    };
  }
  if (url.includes('/orders/products')) {
    return {
      data: ref(mockProductsData),
      pending: ref(mockProductsPending),
      error: ref(mockProductsError),
      refresh: mockProductsRefresh,
    };
  }
  if (url.includes('/api/lists')) {
    return { data: ref(mockListsData), pending: ref(mockListsPending) };
  }
  return {
    data: ref(mockOrdersData),
    pending: ref(mockOrdersPending),
    error: ref(mockOrdersError),
    refresh: mockOrdersRefresh,
  };
}

vi.mock('#app/composables/fetch', () => ({
  useFetch: vi.fn((url: string, opts?: FetchOptions) =>
    routedUseFetch(url, opts),
  ),
  $fetch: vi.fn(),
}));

vi.stubGlobal('useFetch', (url: string, opts?: FetchOptions) =>
  routedUseFetch(url, opts),
);

// ---------------------------------------------------------------------------
// Mock quotes store
// ---------------------------------------------------------------------------
let mockPendingQuotes: Array<{
  id: string;
  quoteNumber: string;
  customerName: string;
  status: string;
  totalFormatted: string;
  totalExVatFormatted?: string;
  createdAt: string;
}> = [];
let mockPendingCount = 0;
let mockNearestExpiry: string | undefined;
let mockLoadPending = vi.fn();

// The store returns computed arrays/numbers as plain values (not refs).
// We use a mutable object so tests can update it between runs.
const mockQuotesStoreInstance = {
  get pendingQuotes() {
    return mockPendingQuotes;
  },
  get pendingCount() {
    return mockPendingCount;
  },
  get nearestPendingExpiry() {
    return mockNearestExpiry;
  },
  loadPending: (...args: unknown[]) => mockLoadPending(...args),
};

vi.mock('../../../app/stores/quotes', () => ({
  useQuotesStore: () => mockQuotesStoreInstance,
}));

vi.stubGlobal('useQuotesStore', () => mockQuotesStoreInstance);

// ---------------------------------------------------------------------------
// Stubs
// ---------------------------------------------------------------------------
const stubs = {
  NuxtLink: {
    template: '<a :href="to" v-bind="$attrs"><slot /></a>',
    props: ['to'],
  },
  PortalShell: {
    template: '<div data-testid="portal-shell"><slot /></div>',
  },
  PortalPendingApprovalBanner: {
    template: '<div data-testid="portal-pending-approval-banner-stub"></div>',
  },
  PortalStatCard: {
    template:
      '<div data-testid="portal-stat-card" :data-count="count" :data-label="label" :data-subtitle="subtitle" :data-to="to" :data-show-dot="showDot"><slot /></div>',
    props: ['icon', 'count', 'label', 'subtitle', 'showDot', 'to'],
  },
  PortalOrdersTable: {
    template: '<div data-testid="portal-orders-table"></div>',
    props: ['orders', 'limit'],
  },
  SalesRepPortalOverview: {
    template: '<div data-testid="sales-rep-portal-overview"></div>',
  },
  ProductCard: {
    name: 'ProductCard',
    template:
      '<div data-testid="product-card" :data-name="product.name" :data-price="product.price"></div>',
    props: ['product', 'variant'],
  },
  Icon: {
    template: '<span></span>',
    props: ['name'],
  },
  Button: {
    template: '<button v-bind="$attrs"><slot /></button>',
    props: ['size', 'variant'],
  },
};

// ---------------------------------------------------------------------------
// Import page after stubs are set
// ---------------------------------------------------------------------------
const PortalOverviewPage = await import('../../../app/pages/portal/index.vue');

// The page awaits its quotes load in setup, so it only renders inside Suspense.
async function mountPage() {
  const wrapper = mount(
    defineComponent({
      setup: () => () =>
        h(Suspense, null, { default: () => h(PortalOverviewPage.default) }),
    }),
    { global: { stubs } },
  );
  await flushPromises();
  return wrapper;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('Portal Overview page', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mockPendingQuotes = [];
    mockPendingCount = 0;
    mockLoadPending = vi.fn().mockResolvedValue(undefined);
    mockNearestExpiry = undefined;
    mockOrdersData = { orders: [], total: 0 };
    mockOrdersPending = false;
    mockOrdersError = null;
    mockOrdersRefresh.mockReset();
    mockProductsData = { products: [] };
    mockProductsPending = false;
    mockProductsError = null;
    mockProductsRefresh.mockReset();
    mockListsData = { lists: [] };
    mockListsPending = false;
    mockShowIncVat.value = true;
    mockFeatures.value = ALL_ON();
    fetchCalls.length = 0;
    mockCompanyData = null;
    mockCompanyPending = false;
    mockCompanyError = null;
  });

  // -------------------------------------------------------------------------
  // Stat card — pending count
  // -------------------------------------------------------------------------
  it('shows 0 in stat card when no pending quotes', async () => {
    mockPendingCount = 0;
    const wrapper = await mountPage();

    const cards = wrapper.findAll('[data-testid="portal-stat-card"]');
    const quotationCard = cards[0];
    expect(quotationCard?.attributes('data-count')).toBe('0');
  });

  it('shows real pending count in stat card', async () => {
    mockPendingCount = 3;
    const wrapper = await mountPage();

    const cards = wrapper.findAll('[data-testid="portal-stat-card"]');
    const quotationCard = cards[0];
    expect(quotationCard?.attributes('data-count')).toBe('3');
  });

  // -------------------------------------------------------------------------
  // Stat card — dot indicator
  // -------------------------------------------------------------------------
  it('hides dot when no pending quotes', async () => {
    mockPendingCount = 0;
    const wrapper = await mountPage();

    const cards = wrapper.findAll('[data-testid="portal-stat-card"]');
    const quotationCard = cards[0];
    expect(quotationCard?.attributes('data-show-dot')).toBe('false');
  });

  it('shows dot when there are pending quotes', async () => {
    mockPendingCount = 2;
    const wrapper = await mountPage();

    const cards = wrapper.findAll('[data-testid="portal-stat-card"]');
    const quotationCard = cards[0];
    expect(quotationCard?.attributes('data-show-dot')).toBe('true');
  });

  // -------------------------------------------------------------------------
  // Pending quotations section — empty state
  // -------------------------------------------------------------------------
  it('shows empty state when no pending quotes', async () => {
    mockPendingQuotes = [];
    const wrapper = await mountPage();

    const emptyState = wrapper.find('[data-testid="pending-quotations-empty"]');
    expect(emptyState.exists()).toBe(true);
  });

  it('hides empty state when pending quotes exist', async () => {
    mockPendingQuotes = [
      {
        id: 'q1',
        quoteNumber: 'Q-1001',
        customerName: 'Jane Doe',
        status: 'pending',
        totalFormatted: '$500.00',
        createdAt: '2026-03-01T00:00:00Z',
      },
    ];
    mockPendingCount = 1;
    const wrapper = await mountPage();

    const emptyState = wrapper.find('[data-testid="pending-quotations-empty"]');
    expect(emptyState.exists()).toBe(false);
  });

  // -------------------------------------------------------------------------
  // Pending quotations section — quote list
  // -------------------------------------------------------------------------
  it('renders pending quote rows', async () => {
    mockPendingQuotes = [
      {
        id: 'q1',
        quoteNumber: 'Q-1001',
        customerName: 'Jane Doe',
        status: 'pending',
        totalFormatted: '$500.00',
        createdAt: '2026-03-01T00:00:00Z',
      },
      {
        id: 'q2',
        quoteNumber: 'Q-1002',
        customerName: 'John Smith',
        status: 'pending',
        totalFormatted: '$200.00',
        createdAt: '2026-03-02T00:00:00Z',
      },
    ];
    mockPendingCount = 2;

    const wrapper = await mountPage();

    const rows = wrapper
      .find('table')
      .findAll('[data-testid="quote-summary-row"]');
    expect(rows).toHaveLength(2);
  });

  it('shows quote number, status, and total in each row', async () => {
    mockPendingQuotes = [
      {
        id: 'q1',
        quoteNumber: 'Q-1001',
        customerName: 'Jane Doe',
        status: 'pending',
        totalFormatted: '$500.00',
        createdAt: '2026-03-01T00:00:00Z',
      },
    ];
    mockPendingCount = 1;

    const wrapper = await mountPage();

    const row = wrapper.find('table').find('[data-testid="quote-summary-row"]');
    expect(row.text()).toContain('Q-1001');
    expect(row.text()).toContain('$500.00');
    expect(row.text()).toContain('portal.quotations.status_pending');
  });

  it('shows a dash for a quote without a number', async () => {
    mockPendingQuotes = [
      {
        id: 'q1',
        quoteNumber: '',
        customerName: 'Jane Doe',
        status: 'pending',
        totalFormatted: '$500.00',
        createdAt: '2026-03-01T00:00:00Z',
      },
    ];
    mockPendingCount = 1;

    const wrapper = await mountPage();

    // The phone list and the desktop table each carry the row.
    const rows = wrapper.findAll('[data-testid="quote-summary-row"]');
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.text()).toContain('—');
  });

  // -------------------------------------------------------------------------
  // The pending quotations are read on mount
  // -------------------------------------------------------------------------
  it('renders only after the quotes load has finished', async () => {
    let finishLoad!: () => void;
    mockLoadPending = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishLoad = () => {
            mockPendingQuotes = [
              {
                id: 'q1',
                quoteNumber: 'Q-1001',
                customerName: 'Jane Doe',
                status: 'pending',
                totalFormatted: 'SEK 1,000',
                createdAt: '2026-01-15T10:00:00Z',
              },
            ];
            mockPendingCount = 1;
            resolve();
          };
        }),
    );

    const wrapper = await mountPage();
    expect(wrapper.find('[data-testid="portal-shell"]').exists()).toBe(false);

    finishLoad();
    await flushPromises();
    expect(
      wrapper.find('[data-testid="pending-quotations-empty"]').exists(),
    ).toBe(false);
    expect(
      wrapper.find('table').findAll('[data-testid="quote-summary-row"]'),
    ).toHaveLength(1);
    expect(
      wrapper
        .findAll('[data-testid="portal-stat-card"]')[0]
        ?.attributes('data-count'),
    ).toBe('1');
  });

  it('reads the pending quotations on mount', async () => {
    await mountPage();

    expect(mockLoadPending).toHaveBeenCalledTimes(1);
  });

  it('says when the nearest pending quotation closes', async () => {
    mockPendingCount = 2;
    mockNearestExpiry = '2026-04-01T10:00:00Z';

    const wrapper = await mountPage();

    const card = wrapper.findAll('[data-testid="portal-stat-card"]')[0];
    expect(card?.attributes('data-subtitle')).toContain(
      'portal.overview.stat.closes_expiration_date',
    );
  });

  it('says nothing about closing when no pending quotation has an end date', async () => {
    mockPendingCount = 2;

    const wrapper = await mountPage();

    const card = wrapper.findAll('[data-testid="portal-stat-card"]')[0];
    expect(card?.attributes('data-subtitle')).toBeUndefined();
  });

  // -------------------------------------------------------------------------
  // Purchased products section — Figma-aligned ProductCard usage
  // -------------------------------------------------------------------------
  it('renders purchased products as ProductCard components', async () => {
    mockProductsData = {
      products: [
        {
          name: 'Hammer',
          articleNumber: 'ART-001',
          priceExVat: 49.95,
          priceExVatFormatted: 'SEK 49.95',
          totalQuantity: 2,
          latestOrderDate: '2026-03-01T00:00:00Z',
          latestOrderId: 'o1',
          latestOrderPublicId: 'pub-o1',
          latestBuyerName: 'Jane',
        },
      ],
      total: 1,
    };

    const wrapper = await mountPage();

    const cards = wrapper.findAll('[data-testid="purchased-product-card"]');
    expect(cards).toHaveLength(1);
    // Verify each card uses the shared ProductCard component (stub)
    expect(cards[0]?.find('[data-testid="product-card"]').exists()).toBe(true);
  });

  it('passes mapped PurchasedProduct data to ProductCard', async () => {
    mockShowIncVat.value = false;
    mockProductsData = {
      products: [
        {
          name: 'Hammer',
          articleNumber: 'ART-001',
          priceExVat: 49.95,
          priceExVatFormatted: 'SEK 49.95',
          totalQuantity: 1,
          latestOrderDate: '2026-03-01T00:00:00Z',
          latestOrderId: 'o1',
          latestOrderPublicId: 'pub-o1',
          latestBuyerName: 'Jane',
        },
      ],
    };
    const wrapper = await mountPage();
    const card = wrapper.find('[data-testid="product-card"]');
    expect(card.attributes('data-name')).toBe('Hammer');
    expect(card.attributes('data-price')).toBe('SEK 49.95');
  });

  it("passes a purchased product's configurable flag to ProductCard", async () => {
    mockProductsData = {
      products: [
        {
          name: 'Arbetsbord',
          articleNumber: 'KONF-1001',
          alias: 'arbetsbord-pro',
          priceExVat: 3200,
          totalQuantity: 1,
          latestOrderDate: '2026-03-01T00:00:00Z',
          latestOrderId: 'o1',
          latestOrderPublicId: 'pub-o1',
          latestBuyerName: 'Jane',
          configurable: true,
        },
      ],
    };
    const wrapper = await mountPage();
    const card = wrapper.findComponent({ name: 'ProductCard' });
    expect(card.props('product')).toMatchObject({ configurable: true });
  });

  it("passes a purchased product's SKU count to ProductCard", async () => {
    mockProductsData = {
      products: [
        {
          name: 'Skyddsglasögon',
          articleNumber: 'SKY-GLAS-KLAR',
          alias: 'skyddsglasogon',
          priceExVat: 90,
          totalQuantity: 2,
          latestOrderDate: '2026-03-01T00:00:00Z',
          latestOrderId: 'o1',
          latestOrderPublicId: 'pub-o1',
          latestBuyerName: 'Jane',
          skuId: 1099,
          skuCount: 4,
        },
      ],
    };
    const wrapper = await mountPage();
    const card = wrapper.findComponent({ name: 'ProductCard' });
    expect(card.props('product')).toMatchObject({ skuId: 1099, skuCount: 4 });
  });

  it('shows purchased products loading state', async () => {
    mockProductsPending = true;
    const wrapper = await mountPage();
    // Loading state appears as plain "common.loading" text in the products section
    expect(
      wrapper.find('[data-testid="purchased-products-grid"]').exists(),
    ).toBe(false);
    expect(
      wrapper.find('[data-testid="purchased-products-empty"]').exists(),
    ).toBe(false);
  });

  it('renders purchased products empty state by default', async () => {
    const wrapper = await mountPage();
    const empty = wrapper.find('[data-testid="purchased-products-empty"]');
    expect(empty.exists()).toBe(true);
  });

  describe('purchased products read', () => {
    function productsStatCount(wrapper: ReturnType<typeof mount>) {
      return wrapper
        .findAll('[data-testid="portal-stat-card"]')[2]
        ?.attributes('data-count');
    }

    it('shows the error and retry, not the empty state, when the read fails', async () => {
      mockProductsData = null;
      mockProductsError = new Error('502');
      const wrapper = await mountPage();
      expect(
        wrapper.find('[data-testid="purchased-products-error"]').text(),
      ).toContain('portal.purchased_products.error_loading');
      expect(
        wrapper.find('[data-testid="purchased-products-retry"]').exists(),
      ).toBe(true);
      expect(
        wrapper.find('[data-testid="purchased-products-empty"]').exists(),
      ).toBe(false);
      expect(
        wrapper.find('[data-testid="purchased-products-grid"]').exists(),
      ).toBe(false);
    });

    it('leaves the stat card without a number when the read fails', async () => {
      mockProductsData = null;
      mockProductsError = new Error('502');
      const wrapper = await mountPage();
      expect(productsStatCount(wrapper)).toBeUndefined();
    });

    it('shows the error over products kept from an earlier read', async () => {
      mockProductsData = {
        products: [{ name: 'Widget', articleNumber: 'W-1' }],
        total: 1,
      };
      mockProductsError = new Error('502');
      const wrapper = await mountPage();
      expect(
        wrapper.find('[data-testid="purchased-products-error"]').exists(),
      ).toBe(true);
      expect(
        wrapper.find('[data-testid="purchased-products-grid"]').exists(),
      ).toBe(false);
      expect(productsStatCount(wrapper)).toBeUndefined();
    });

    it('refetches the purchased products on retry', async () => {
      mockProductsData = null;
      mockProductsError = new Error('502');
      const wrapper = await mountPage();
      await wrapper
        .find('[data-testid="purchased-products-retry"]')
        .trigger('click');
      expect(mockProductsRefresh).toHaveBeenCalledTimes(1);
      expect(mockOrdersRefresh).not.toHaveBeenCalled();
    });

    it('shows the empty state and a 0 for an empty answer', async () => {
      mockProductsData = { products: [], total: 0 };
      const wrapper = await mountPage();
      expect(
        wrapper.find('[data-testid="purchased-products-empty"]').exists(),
      ).toBe(true);
      expect(
        wrapper.find('[data-testid="purchased-products-error"]').exists(),
      ).toBe(false);
      expect(productsStatCount(wrapper)).toBe('0');
    });

    it('reads the overview route, not the whole purchased-products list', async () => {
      await mountPage();
      expect(requested('/api/orders/products/overview')).toHaveLength(1);
      expect(requested('/api/orders/products')).toHaveLength(0);
    });

    it('names the most-bought product the route answers under the count', async () => {
      mockProductsData = {
        products: [{ name: 'Widget', articleNumber: 'W-1' }],
        total: 3,
        mostPurchasedName: 'Hammer',
      };
      const wrapper = await mountPage();
      expect(
        wrapper
          .findAll('[data-testid="portal-stat-card"]')[2]
          ?.attributes('data-subtitle'),
      ).toBe('portal.overview.stat.most_purchased_item:Hammer');
    });

    it('names no product when the route answers none', async () => {
      mockProductsData = { products: [], total: 0, mostPurchasedName: null };
      const wrapper = await mountPage();
      expect(
        wrapper
          .findAll('[data-testid="portal-stat-card"]')[2]
          ?.attributes('data-subtitle'),
      ).toBeUndefined();
    });

    it('shows the grid and the total for a filled answer', async () => {
      mockProductsData = {
        products: [{ name: 'Widget', articleNumber: 'W-1' }],
        total: 47,
      };
      const wrapper = await mountPage();
      expect(
        wrapper.find('[data-testid="purchased-products-grid"]').exists(),
      ).toBe(true);
      expect(
        wrapper.find('[data-testid="purchased-products-error"]').exists(),
      ).toBe(false);
      expect(productsStatCount(wrapper)).toBe('47');
    });
  });

  describe('orders read', () => {
    function ordersStatCount(wrapper: ReturnType<typeof mount>) {
      return wrapper
        .findAll('[data-testid="portal-stat-card"]')[1]
        ?.attributes('data-count');
    }

    it('shows the error and retry, not the orders table, when the read fails', async () => {
      mockOrdersData = null;
      mockOrdersError = new Error('502');
      const wrapper = await mountPage();
      expect(
        wrapper.find('[data-testid="latest-orders-error"]').text(),
      ).toContain('portal.orders.error_loading');
      expect(wrapper.find('[data-testid="latest-orders-retry"]').exists()).toBe(
        true,
      );
      expect(wrapper.find('[data-testid="portal-orders-table"]').exists()).toBe(
        false,
      );
    });

    it('leaves the stat card without a number when the read fails', async () => {
      mockOrdersData = null;
      mockOrdersError = new Error('502');
      const wrapper = await mountPage();
      expect(ordersStatCount(wrapper)).toBeUndefined();
    });

    it('refetches the orders on retry', async () => {
      mockOrdersData = null;
      mockOrdersError = new Error('502');
      const wrapper = await mountPage();
      await wrapper
        .find('[data-testid="latest-orders-retry"]')
        .trigger('click');
      expect(mockOrdersRefresh).toHaveBeenCalledTimes(1);
      expect(mockProductsRefresh).not.toHaveBeenCalled();
    });

    it('shows the orders table and a 0 for an empty answer', async () => {
      const wrapper = await mountPage();
      expect(wrapper.find('[data-testid="portal-orders-table"]').exists()).toBe(
        true,
      );
      expect(wrapper.find('[data-testid="latest-orders-error"]').exists()).toBe(
        false,
      );
      expect(ordersStatCount(wrapper)).toBe('0');
    });

    it('counts every order of the company, not the five rows the card shows', async () => {
      mockOrdersData = {
        orders: [
          { id: 2, createdAt: '2026-01-02' },
          { id: 1, createdAt: '2026-01-01' },
        ],
        total: 103,
      };
      const wrapper = await mountPage();
      expect(ordersStatCount(wrapper)).toBe('103');
    });

    it('reads the overview, never the whole order list', async () => {
      await mountPage();
      expect(requested('/api/orders/overview')).toHaveLength(1);
      expect(requested('/api/orders')).toHaveLength(0);
    });
  });

  it('passes the purchased product’s sku to ProductCard, which adds it', async () => {
    mockProductsData = {
      products: [
        {
          name: 'Hammer',
          articleNumber: 'ART-001',
          skuId: 301,
          totalQuantity: 1,
          latestOrderDate: '2026-03-01T00:00:00Z',
          latestOrderId: 'o1',
          latestOrderPublicId: 'pub-o1',
          latestBuyerName: 'Jane',
        },
      ],
    };
    const wrapper = await mountPage();
    const card = wrapper.findComponent({ name: 'ProductCard' });
    expect(card.props('product')).toMatchObject({ skuId: 301 });
    expect(card.attributes()).not.toHaveProperty('onAddToCart');
  });

  describe('prices follow the VAT choice', () => {
    async function withQuoteAndProduct() {
      mockPendingQuotes = [
        {
          id: 'q1',
          quoteNumber: 'Q-1001',
          customerName: 'Jane Doe',
          status: 'pending',
          totalFormatted: '625,00 kr',
          totalExVatFormatted: '500,00 kr',
          createdAt: '2026-03-01T00:00:00Z',
        },
      ];
      mockPendingCount = 1;
      mockProductsData = {
        products: [
          {
            name: 'Hammer',
            articleNumber: 'ART-001',
            priceExVat: 40,
            priceExVatFormatted: '40,00 kr',
            priceIncVat: 50,
            priceIncVatFormatted: '50,00 kr',
            totalQuantity: 1,
            latestOrderDate: '2026-03-01T00:00:00Z',
            latestOrderId: 'o1',
            latestOrderPublicId: 'pub-o1',
            latestBuyerName: 'Jane',
          },
        ],
      };
      const wrapper = await mountPage();
      return {
        quoteRows: wrapper
          .findAll('[data-testid="quote-summary-row"]')
          .map((row) => row.text()),
        cardPrice: wrapper
          .find('[data-testid="product-card"]')
          .attributes('data-price'),
      };
    }

    it('shows the quote total and product price inc VAT when inc is chosen', async () => {
      mockShowIncVat.value = true;
      const { quoteRows, cardPrice } = await withQuoteAndProduct();
      expect(quoteRows.length).toBeGreaterThan(0);
      for (const row of quoteRows) expect(row).toContain('625,00 kr');
      expect(cardPrice).toBe('50,00 kr');
    });

    it('shows the quote total and product price ex VAT when ex is chosen', async () => {
      mockShowIncVat.value = false;
      const { quoteRows, cardPrice } = await withQuoteAndProduct();
      expect(quoteRows.length).toBeGreaterThan(0);
      for (const row of quoteRows) {
        expect(row).toContain('500,00 kr');
        expect(row).not.toContain('625,00 kr');
      }
      expect(cardPrice).toBe('40,00 kr');
    });

    it.each([false, true])(
      'shows "-" for a product without a price (inc VAT: %s)',
      async (showIncVat) => {
        mockShowIncVat.value = showIncVat;
        mockProductsData = {
          products: [
            {
              name: 'Hammer',
              articleNumber: 'ART-001',
              totalQuantity: 1,
              latestOrderDate: '2026-03-01T00:00:00Z',
              latestOrderId: 'o1',
              latestOrderPublicId: 'pub-o1',
              latestBuyerName: 'Jane',
            },
          ],
        };
        const wrapper = await mountPage();
        expect(
          wrapper.find('[data-testid="product-card"]').attributes('data-price'),
        ).toBe('-');
      },
    );
  });

  // -------------------------------------------------------------------------
  // The portal feature flags
  // -------------------------------------------------------------------------
  describe('the portal feature flags', () => {
    type Wrapper = Awaited<ReturnType<typeof mountPage>>;
    const off = (...keys: string[]) => {
      mockFeatures.value = {
        ...ALL_ON(),
        ...Object.fromEntries(keys.map((key) => [key, { enabled: false }])),
      };
    };
    const stats = (wrapper: Wrapper) =>
      wrapper.find('[data-testid="overview-stats"]');
    const statLabels = (wrapper: Wrapper) =>
      wrapper
        .findAll('[data-testid="portal-stat-card"]')
        .map((card) => card.attributes('data-label'));
    const listsRow = (wrapper: Wrapper) =>
      wrapper.find('[data-testid="overview-lists-row"]');
    const has = (wrapper: Wrapper, testId: string) =>
      wrapper.find(`[data-testid="${testId}"]`).exists();

    it('shows every part when quotes, orderHistory and lists are enabled', async () => {
      const wrapper = await mountPage();

      expect(mockLoadPending).toHaveBeenCalledTimes(1);
      expect(requested('/api/orders/overview')).toHaveLength(1);
      expect(statLabels(wrapper)).toEqual([
        'portal.overview.stat.pending_quotations',
        'portal.overview.stat.orders_placed',
        'portal.overview.stat.purchased_products',
        'portal.overview.stat.persons_in_org',
      ]);
      expect(stats(wrapper).classes()).toContain('lg:grid-cols-4');
      expect(has(wrapper, 'portal-orders-table')).toBe(true);
      expect(has(wrapper, 'pending-quotations-empty')).toBe(true);
      expect(has(wrapper, 'your-lists-empty')).toBe(true);
      expect(listsRow(wrapper).classes()).toContain('lg:grid-cols-2');
      const cards = wrapper.findAll('[data-testid="portal-stat-card"]');
      expect(cards[3]?.classes()).not.toContain('col-span-2');
    });

    it('neither loads nor shows quotations when quotes is disabled', async () => {
      off('quotes');
      mockPendingQuotes = [
        {
          id: 'q1',
          quoteNumber: 'Q-1001',
          customerName: 'Jane Doe',
          status: 'pending',
          totalFormatted: 'SEK 1,000',
          createdAt: '2026-01-15T10:00:00Z',
        },
      ];
      mockPendingCount = 1;
      const wrapper = await mountPage();

      expect(mockLoadPending).not.toHaveBeenCalled();
      expect(statLabels(wrapper)).not.toContain(
        'portal.overview.stat.pending_quotations',
      );
      expect(has(wrapper, 'pending-quotations-empty')).toBe(false);
      expect(has(wrapper, 'pending-quotations-table')).toBe(false);
      expect(wrapper.html()).not.toContain('/portal/quotations');
    });

    it('neither loads nor shows orders when orderHistory is disabled', async () => {
      off('orderHistory');
      mockOrdersData = {
        orders: [{ id: 'o1', createdAt: '2026-01-15' }],
        total: 1,
      };
      const wrapper = await mountPage();

      expect(requested('/api/orders/overview')).toHaveLength(0);
      expect(statLabels(wrapper)).not.toContain(
        'portal.overview.stat.orders_placed',
      );
      expect(has(wrapper, 'portal-orders-table')).toBe(false);
      expect(has(wrapper, 'latest-orders-error')).toBe(false);
      expect(wrapper.text()).not.toContain('portal.overview.latest_orders');
      expect(wrapper.html()).not.toContain('/portal/orders');
      // Purchased products have their own tab, which no flag hides.
      expect(requested('/api/orders/products/overview')).toHaveLength(1);
    });

    it('does not show the lists when lists is disabled', async () => {
      off('lists');
      const wrapper = await mountPage();

      expect(has(wrapper, 'your-lists-empty')).toBe(false);
      expect(has(wrapper, 'your-lists-table')).toBe(false);
      expect(wrapper.text()).not.toContain('portal.overview.your_lists');
      expect(wrapper.html()).not.toContain('/portal/lists');
    });

    it('closes the gaps the quotations leave when quotes is disabled', async () => {
      off('quotes');
      const wrapper = await mountPage();

      expect(stats(wrapper).classes()).toContain('lg:grid-cols-3');
      // Three cards in the two mobile columns: the last spans both.
      const cards = wrapper.findAll('[data-testid="portal-stat-card"]');
      expect(cards[2]?.classes()).toEqual(
        expect.arrayContaining(['col-span-2', 'lg:col-span-1']),
      );
      expect(listsRow(wrapper).classes()).not.toContain('lg:grid-cols-2');
      expect(has(wrapper, 'your-lists-empty')).toBe(true);
    });

    it('closes the gaps the orders leave when orderHistory is disabled', async () => {
      off('orderHistory');
      const wrapper = await mountPage();

      expect(stats(wrapper).classes()).toContain('lg:grid-cols-3');
      const cards = wrapper.findAll('[data-testid="portal-stat-card"]');
      expect(cards[2]?.classes()).toEqual(
        expect.arrayContaining(['col-span-2', 'lg:col-span-1']),
      );
    });

    it('closes the gap the lists leave when lists is disabled', async () => {
      off('lists');
      const wrapper = await mountPage();

      expect(listsRow(wrapper).classes()).not.toContain('lg:grid-cols-2');
      expect(has(wrapper, 'pending-quotations-empty')).toBe(true);
    });

    it('keeps two even stat columns when quotes and orderHistory are disabled', async () => {
      off('quotes', 'orderHistory');
      const wrapper = await mountPage();

      expect(stats(wrapper).classes()).toContain('lg:grid-cols-2');
      const cards = wrapper.findAll('[data-testid="portal-stat-card"]');
      expect(cards).toHaveLength(2);
      expect(cards[1]?.classes()).not.toContain('col-span-2');
    });

    it('drops the row when quotes and lists are both disabled', async () => {
      off('quotes', 'lists');
      const wrapper = await mountPage();

      expect(listsRow(wrapper).exists()).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // A sales rep working for a customer
  // -------------------------------------------------------------------------
  describe('a sales rep working for a customer', () => {
    const REP = {
      id: '2',
      name: 'Test Rep',
      email: 'rep@example.com',
      organization: { id: '2', name: 'Test Agent AB', type: 'AGENT' },
      buysForOwnCompany: false,
      sessionCompany: { id: '3', name: 'Example AB', customerNumber: null },
    };
    const has = (wrapper: Awaited<ReturnType<typeof mountPage>>, id: string) =>
      wrapper.find(`[data-testid="${id}"]`).exists();

    beforeEach(() => {
      useAuthStore().salesRep = REP;
    });

    it("shows the rep's own overview", async () => {
      expect(has(await mountPage(), 'sales-rep-portal-overview')).toBe(true);
    });

    it('shows no stat cards, purchased products or saved lists', async () => {
      mockProductsData = { products: [{ name: 'P', articleNumber: 'A1' }] };
      const wrapper = await mountPage();

      expect(has(wrapper, 'overview-stats')).toBe(false);
      expect(wrapper.findAll('[data-testid="portal-stat-card"]')).toHaveLength(
        0,
      );
      expect(has(wrapper, 'overview-lists-row')).toBe(false);
      expect(has(wrapper, 'purchased-products-grid')).toBe(false);
      expect(has(wrapper, 'purchased-products-empty')).toBe(false);
      expect(has(wrapper, 'portal-orders-table')).toBe(false);
      expect(wrapper.text()).not.toContain(
        'portal.overview.purchased_products',
      );
      expect(wrapper.text()).not.toContain('portal.overview.your_lists');
    });

    it("reads none of the buyer's start page", async () => {
      await mountPage();

      expect(requested('/api/orders/overview')).toHaveLength(0);
      expect(requested('/api/orders/products/overview')).toHaveLength(0);
      expect(requested('/api/portal/company')).toHaveLength(0);
      expect(mockLoadPending).not.toHaveBeenCalled();
    });

    it("shows a rep buying at its own company the buyer's start page", async () => {
      useAuthStore().salesRep = {
        ...REP,
        buysForOwnCompany: true,
        sessionCompany: null,
      };
      const wrapper = await mountPage();

      expect(has(wrapper, 'sales-rep-portal-overview')).toBe(false);
      expect(has(wrapper, 'overview-stats')).toBe(true);
      expect(requested('/api/orders/overview')).toHaveLength(1);
      expect(mockLoadPending).toHaveBeenCalled();
    });
  });

  it("shows a buyer no rep's overview", async () => {
    const wrapper = await mountPage();

    expect(
      wrapper.find('[data-testid="sales-rep-portal-overview"]').exists(),
    ).toBe(false);
    expect(wrapper.find('[data-testid="overview-stats"]').exists()).toBe(true);
  });

  // -------------------------------------------------------------------------
  // Persons in the organisation
  // -------------------------------------------------------------------------
  describe('persons in the organisation', () => {
    const personsCard = (wrapper: Awaited<ReturnType<typeof mountPage>>) =>
      wrapper.find(
        '[data-testid="portal-stat-card"][data-label="portal.overview.stat.persons_in_org"]',
      );

    it('shows the number of buyers in the company', async () => {
      mockCompanyData = { company: { buyers: [{}, {}, {}] } };
      const wrapper = await mountPage();

      expect(personsCard(wrapper).attributes('data-count')).toBe('3');
    });

    it('shows 0 for a company with no buyers', async () => {
      mockCompanyData = { company: { buyers: [] } };
      const wrapper = await mountPage();

      expect(personsCard(wrapper).attributes('data-count')).toBe('0');
    });

    it('shows 0 for a company whose buyers are null', async () => {
      mockCompanyData = { company: { buyers: null } };
      const wrapper = await mountPage();

      expect(personsCard(wrapper).attributes('data-count')).toBe('0');
    });

    it('shows no number while the company read is loading', async () => {
      mockCompanyPending = true;
      const wrapper = await mountPage();

      expect(personsCard(wrapper).exists()).toBe(true);
      expect(personsCard(wrapper).attributes('data-count')).toBeUndefined();
    });

    it('shows no number when the company read fails', async () => {
      mockCompanyData = { company: { buyers: [{}, {}] } };
      mockCompanyError = new Error('company read failed');
      const wrapper = await mountPage();

      expect(personsCard(wrapper).exists()).toBe(true);
      expect(personsCard(wrapper).attributes('data-count')).toBeUndefined();
    });

    it('links the persons stat to the persons page', async () => {
      const wrapper = await mountPage();

      expect(personsCard(wrapper).attributes('data-to')).toBe(
        '/se/en/portal/organisation/persons',
      );
    });

    it('reads the company under the key the persons page uses', async () => {
      await mountPage();

      expect(
        fetchCalls.filter((call) => call.url === '/api/portal/company'),
      ).toEqual([
        {
          url: '/api/portal/company',
          opts: expect.objectContaining({ key: 'portal-company' }),
        },
      ]);
    });
  });
});
