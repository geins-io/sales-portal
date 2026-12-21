import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  defineComponent,
  h,
  ref,
  Suspense,
  onErrorCaptured,
  type VNode,
} from 'vue';
import { mount, flushPromises } from '@vue/test-utils';
import { Hash, Tag, Truck } from 'lucide-vue-next';
import { defaultMountOptions } from '../../utils/component';
import type {
  Quote,
  QuoteStatus,
  QuoteVersion,
} from '../../../shared/types/quote';
import { makeConfiguredQuoteLine, makeQuote } from '../../fixtures/quote';
import { mockShowIncVat } from '../../setup-components';
import type { SalesRepProfile } from '../../../shared/types/sales-rep';
import { useAuthStore } from '../../../app/stores/auth';

// Per-file override of the shared `vue-i18n` mock from `tests/setup-components.ts`.
// Wraps `t` in a `vi.fn` so individual cases (e.g. D8 subtotal-with-count) can
// assert the interpolation args were actually passed. Shape must match the shared
// mock — `useI18n` returning `{ t, locale }` — or components that read
// `locale.value` (e.g. via `formatDate`) will break. The spy must be hoisted
// so it's available inside the `vi.mock` factory (which is hoisted above
// imports).
const { tSpy } = vi.hoisted(() => ({
  tSpy: vi.fn((key: string, params?: Record<string, unknown>): string => {
    if (!params) return key;
    let result = key;
    for (const [k, v] of Object.entries(params)) {
      result = result.replace(`{${k}}`, String(v));
    }
    return result;
  }),
}));
vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: tSpy, locale: ref('en') }),
}));

// The tenant hides prices for the whole file: a quotation shows its prices
// whatever the tenant's price visibility, so every amount below must still show.
vi.mock('../../../app/composables/usePriceVisibility', async () => {
  const { ref } = await import('vue');
  return { usePriceVisibility: () => ({ showPrice: ref(false) }) };
});

const { mockCanAccess, mockCanRequestQuotes } = vi.hoisted(() => ({
  mockCanAccess: vi.fn((_name: string) => true),
  mockCanRequestQuotes: vi.fn(() => true),
}));
vi.mock('../../../app/composables/useFeatureAccess', () => ({
  useFeatureAccess: () => ({
    canAccess: mockCanAccess,
    canRequestQuotes: mockCanRequestQuotes,
  }),
}));

// Hoist reactive mock state so it's available inside vi.mock factories
const {
  mockData,
  mockError,
  mockPending,
  mockUseFetch,
  mockAcceptQuote,
  mockRejectQuote,
  mockIsActionLoading,
  mockIsLoading,
  mockStoreCurrentQuote,
  mockStoreError,
  mockCreateError,
} = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ref } = require('vue') as typeof import('vue');

  const createErrorFn = (opts: {
    statusCode: number;
    statusMessage?: string;
    fatal?: boolean;
  }) => {
    const err = new Error(opts.statusMessage ?? '') as Error & {
      statusCode: number;
      statusMessage: string;
      fatal: boolean;
    };
    err.statusCode = opts.statusCode;
    err.statusMessage = opts.statusMessage ?? '';
    err.fatal = opts.fatal ?? false;
    return err;
  };

  const storeErrorRef = ref<string | null>(null);

  return {
    mockData: ref<{ quote: Quote } | null>(null),
    mockError: ref<Error | null>(null),
    mockPending: ref(false),
    mockUseFetch: vi.fn(),
    // Default implementations simulate the real store by clearing/setting
    // the shared error ref. Individual tests can override with mockImplementationOnce.
    mockAcceptQuote: vi.fn(
      (_id: string, _message?: string): Promise<Quote | null> => {
        storeErrorRef.value = null;
        return Promise.resolve(null);
      },
    ),
    mockRejectQuote: vi.fn(
      (_id: string, _message?: string): Promise<Quote | null> => {
        storeErrorRef.value = null;
        return Promise.resolve(null);
      },
    ),
    mockIsActionLoading: ref(false),
    mockIsLoading: ref(false),
    mockStoreCurrentQuote: ref<Quote | null>(null),
    mockStoreError: storeErrorRef,
    mockCreateError: createErrorFn,
  };
});

// Mock definePageMeta (Nuxt macro)
vi.stubGlobal('definePageMeta', vi.fn());

// Mock navigateTo
const { mockNavigateTo } = vi.hoisted(() => ({ mockNavigateTo: vi.fn() }));
vi.stubGlobal('navigateTo', mockNavigateTo);

// Mock createError — throw path uses this
vi.stubGlobal('createError', mockCreateError);

vi.mock('#app/composables/error', () => ({
  createError: (...args: Parameters<typeof mockCreateError>) =>
    mockCreateError(...args),
  showError: vi.fn(),
}));

// Mock useFetch — the detail page awaits it at the top of setup
mockUseFetch.mockImplementation(() => ({
  data: mockData,
  error: mockError,
  pending: mockPending,
  refresh: vi.fn(),
  execute: vi.fn(),
  status: { value: 'success' },
}));

vi.mock('#app/composables/fetch', () => ({
  useFetch: (...args: Parameters<typeof mockUseFetch>) => mockUseFetch(...args),
}));

vi.stubGlobal('useFetch', mockUseFetch);

// Mock route with an id param
vi.stubGlobal('useRoute', () => ({
  params: { id: 'q-001' },
  path: '/portal/quotations/q-001',
  query: {},
  hash: '',
  fullPath: '/portal/quotations/q-001',
  name: 'portal-quotations-id',
  matched: [],
  meta: {},
}));

vi.mock('#app/composables/router', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    navigateTo: (...args: unknown[]) => mockNavigateTo(...args),
    useRoute: () => ({
      params: { id: 'q-001' },
      path: '/portal/quotations/q-001',
      query: {},
      hash: '',
      fullPath: '/portal/quotations/q-001',
      name: 'portal-quotations-id',
      matched: [],
      meta: {},
    }),
  };
});

vi.mock('../../../app/stores/quotes', () => ({
  useQuotesStore: () => ({
    // currentQuote is read/written by the detail page — back with a hoisted ref
    get currentQuote() {
      return mockStoreCurrentQuote.value;
    },
    set currentQuote(value: Quote | null) {
      mockStoreCurrentQuote.value = value;
    },
    get isLoading() {
      return mockIsLoading.value;
    },
    get isActionLoading() {
      return mockIsActionLoading.value;
    },
    // error is reactive so the banner v-if updates when actions mutate it
    get error() {
      return mockStoreError.value;
    },
    set error(value: string | null) {
      mockStoreError.value = value;
    },
    acceptQuote: (...args: Parameters<typeof mockAcceptQuote>) =>
      mockAcceptQuote(...args),
    rejectQuote: (...args: Parameters<typeof mockRejectQuote>) =>
      mockRejectQuote(...args),
  }),
}));

// Import the component AFTER mocks are set up. Top-level-await in the
// component's <script setup> makes it an async component, so it must be
// rendered inside a <Suspense> boundary.
const { default: PortalQuotationDetail } =
  await import('../../../app/pages/portal/quotations/[id]/index.vue');

const defaultStubs = {
  PortalShell: {
    template: '<div data-testid="portal-shell"><slot /></div>',
  },
  Button: {
    template:
      '<button v-bind="$attrs" @click="$emit(\'click\')"><slot /></button>',
    emits: ['click'],
  },
  Icon: defineComponent({
    name: 'Icon',
    props: { name: { type: String, default: '' } },
    setup(props): () => VNode {
      return () => h('span', { class: 'icon', 'data-name': props.name });
    },
  }),
  // NuxtIcon is stubbed globally in tests/utils/component.ts — no per-file
  // entry needed. @nuxt/icon actually registers as <NuxtIcon>, not <Icon>.
  // The dialog itself is covered in PortalDialogConfirmQuoteAction.test.ts;
  // here it only has to show what the page passes and hand back the answer.
  PortalDialogConfirmQuoteAction: {
    props: {
      open: null,
      title: null,
      description: null,
      confirmLabel: null,
      destructive: null,
      pending: null,
      message: null,
      messagePlaceholder: null,
      // Boolean, so the page's bare `with-message` reads as true.
      withMessage: Boolean,
    },
    emits: ['update:open', 'confirm', 'update:message'],
    template: `<div v-if="open" data-testid="quote-action-dialog" :data-destructive="String(!!destructive)" :data-pending="String(!!pending)">
      <h2 data-testid="dialog-title">{{ title }}</h2>
      <p data-testid="dialog-description">{{ description }}</p>
      <textarea v-if="withMessage" data-testid="quote-action-message" :value="message" :placeholder="messagePlaceholder" @input="$emit('update:message', $event.target.value)" />
      <button data-testid="quote-action-cancel" @click="$emit('update:open', false)">cancel</button>
      <button data-testid="quote-action-confirm" @click="$emit('confirm')">{{ confirmLabel }}</button>
    </div>`,
  },
  GeinsImage: {
    template:
      '<img data-testid="geins-image" :data-file-name="fileName" :data-type="type" :alt="alt" />',
    props: ['fileName', 'type', 'alt', 'aspectRatio', 'sizes', 'loading'],
  },
  // The picker is covered in PortalQuoteVersions.test.ts; here it only shows
  // what the page passes and hands back a pick.
  PortalQuoteVersions: {
    props: ['versions', 'currentId', 'requestSentAt'],
    emits: ['select'],
    template:
      '<button data-testid="quote-versions-stub" :data-count="versions.length" :data-current="currentId" :data-request-sent="requestSentAt" @click="$emit(\'select\', versions[versions.length - 1].quotationId)" />',
  },
  QuoteEstimateBadge: { template: '<span data-testid="estimate-badge" />' },
  // The thread reads its own data; covered in PortalQuoteThread.test.ts.
  PortalQuoteThread: {
    props: ['quoteId', 'subtitle', 'status'],
    template:
      '<div data-testid="quote-thread-stub" :data-quote-id="quoteId" :data-subtitle="subtitle" :data-status="status" />',
  },
};

// Mount the detail page wrapped in <Suspense>. Captures any error thrown
// during async setup via onErrorCaptured so callers can assert the 404 throw.
async function mountDetailPage() {
  const captured: Array<Error & { statusCode?: number; fatal?: boolean }> = [];
  const Wrapper = defineComponent({
    components: { PortalQuotationDetail },
    setup() {
      onErrorCaptured((err) => {
        captured.push(err as Error & { statusCode?: number; fatal?: boolean });
        // Swallow so the test doesn't log an unhandled error
        return false;
      });
      return () =>
        h(Suspense, null, {
          default: () => h(PortalQuotationDetail),
          fallback: () => h('div', { 'data-testid': 'suspense-fallback' }),
        });
    },
  });

  const wrapper = mount(Wrapper, {
    ...defaultMountOptions,
    global: {
      ...defaultMountOptions.global,
      stubs: {
        ...(defaultMountOptions.global?.stubs ?? {}),
        ...defaultStubs,
      },
    },
  });
  await flushPromises();
  return { wrapper, captured };
}

const pending = (overrides: Partial<Quote> = {}) =>
  makeQuote({ status: 'pending', ...overrides });

async function mountWith(quote: Quote) {
  mockData.value = { quote };
  return (await mountDetailPage()).wrapper;
}

type Wrapper = Awaited<ReturnType<typeof mountWith>>;

/** Opens the dialog from a button and confirms it. */
async function answer(wrapper: Wrapper, button: string) {
  await wrapper.find(`[data-testid="${button}"]`).trigger('click');
  await wrapper.find('[data-testid="quote-action-confirm"]').trigger('click');
  await flushPromises();
}

async function openCustomerCard(wrapper: Wrapper) {
  await wrapper.find('[data-testid="customer-card-trigger"]').trigger('click');
  await flushPromises();
}

function metaKeys(wrapper: Wrapper): string[] {
  return wrapper
    .findAll('[data-testid="quote-meta"] [data-meta-row]')
    .map((row) => row.attributes('data-meta-row')!);
}

describe('PortalQuotationDetail', () => {
  beforeEach(() => {
    mockData.value = null;
    mockError.value = null;
    mockPending.value = false;
    mockIsActionLoading.value = false;
    mockIsLoading.value = false;
    mockStoreCurrentQuote.value = null;
    mockStoreError.value = null;
    mockUseFetch.mockClear();
    mockAcceptQuote.mockClear();
    mockAcceptQuote.mockImplementation(() => {
      mockStoreError.value = null;
      return Promise.resolve(null);
    });
    mockRejectQuote.mockClear();
    mockRejectQuote.mockImplementation(() => {
      mockStoreError.value = null;
      return Promise.resolve(null);
    });
    mockShowIncVat.value = true;
    mockCanAccess.mockReset();
    mockCanAccess.mockReturnValue(true);
    mockCanRequestQuotes.mockReset();
    mockCanRequestQuotes.mockReturnValue(true);
    useAuthStore().salesRep = null;
  });

  describe('SSR 404 handling', () => {
    it('throws createError with statusCode 404 when useFetch errors', async () => {
      mockData.value = null;
      mockError.value = new Error('Network error');

      const { captured } = await mountDetailPage();

      // Vue may capture the same error at multiple boundaries (Suspense +
      // wrapper) — assert at least one matches our 404 throw.
      expect(captured.length).toBeGreaterThanOrEqual(1);
      expect(captured[0]).toMatchObject({ statusCode: 404, fatal: true });
    });

    it('throws createError with statusCode 404 when data has no quote', async () => {
      const { captured } = await mountDetailPage();

      expect(captured.length).toBeGreaterThanOrEqual(1);
      expect(captured[0]).toMatchObject({ statusCode: 404, fatal: true });
    });
  });

  describe('useFetch call', () => {
    it('calls useFetch with the quote id URL and dedupe: defer', async () => {
      await mountWith(makeQuote());

      const [urlOrFn, options] = mockUseFetch.mock.calls[0]!;
      const url = typeof urlOrFn === 'function' ? urlOrFn() : urlOrFn;
      expect(url).toBe('/api/quotes/q-001');
      expect(options).toMatchObject({ dedupe: 'defer' });
    });
  });

  describe('lines', () => {
    const twoLines = () =>
      makeQuote({
        lineItems: [
          makeQuote().lineItems[0]!,
          {
            productId: 2,
            id: 'line-b',
            skuId: 12,
            name: 'Gadget Plus',
            articleNumber: 'ART-002',
            quantity: 1,
            unitPrice: 50,
            unitPriceFormatted: '50,00 kr',
            totalPrice: 50,
            totalPriceFormatted: '50,00 kr',
            unitPriceExVat: 40,
            unitPriceExVatFormatted: '40,00 kr',
            totalPriceExVat: 40,
            totalPriceExVatFormatted: '40,00 kr',
            alias: 'gadget-plus',
          },
        ],
      });

    const sheetOf = (wrapper: Wrapper) =>
      wrapper.findComponent({ name: 'PortalItemRowsSheet' });

    it('renders every line in the desktop table', async () => {
      const wrapper = await mountWith(twoLines());

      const table = wrapper.find('[data-testid="order-items-table"]');
      const rows = table.findAll('[data-testid="order-item-row"]');
      expect(rows.map((row) => row.text())).toEqual([
        expect.stringContaining('Widget Pro'),
        expect.stringContaining('Gadget Plus'),
      ]);
      expect(rows[0]!.text()).toContain('ART-001');
      expect(rows[0]!.find('[data-testid="order-item-quantity"]').text()).toBe(
        '2',
      );
    });

    it('heads the table "items", as the quotation names its lines', async () => {
      const wrapper = await mountWith(makeQuote());

      const table = wrapper.find('[data-testid="order-items-table"]').element;
      expect(
        table.closest('div.hidden')?.querySelector('h3')?.textContent,
      ).toBe('portal.quotations.items_heading');
    });

    it('hands the same lines to the sheet for small screens, with the same numbers', async () => {
      const wrapper = await mountWith(twoLines());

      const sheet = sheetOf(wrapper);
      expect(
        (
          sheet.props('items') as {
            quantity: number;
            unitPriceFormatted: string;
            totalPriceFormatted: string;
          }[]
        ).map((row) => [
          row.quantity,
          row.unitPriceFormatted,
          row.totalPriceFormatted,
        ]),
      ).toEqual([
        [2, '100,00 kr', '200,00 kr'],
        [1, '50,00 kr', '50,00 kr'],
      ]);
      expect(sheet.props('triggerLabel')).toBe('portal.quotations.view_items');
      expect(sheet.props('title')).toBe('portal.quotations.items_heading');
      expect(sheet.props('showPrices')).toBe(true);
    });

    it('splits the table and the sheet at lg, as the order page does', async () => {
      const wrapper = await mountWith(makeQuote());

      const table = wrapper.find('[data-testid="order-items-table"]').element;
      expect([...(table.closest('div.hidden')?.classList ?? [])]).toEqual(
        expect.arrayContaining(['hidden', 'lg:block']),
      );
      expect(sheetOf(wrapper).classes()).toContain('lg:hidden');
    });

    it('opens the sheet from right under the summary card', async () => {
      const wrapper = await mountWith(makeQuote());

      expect(
        wrapper.find('[data-testid="order-summary"]').element
          .nextElementSibling,
      ).toBe(sheetOf(wrapper).element);
    });

    it('links a line with an alias to its product and leaves the others plain', async () => {
      const wrapper = await mountWith(twoLines());

      const links = wrapper.findAll('[data-testid="order-item-name-link"]');
      expect(links.map((link) => link.text())).toEqual(['Gadget Plus']);
      expect(
        wrapper.findAll('[data-testid="order-item-name"]')[0]!.text(),
      ).toBe('Widget Pro');
    });

    const withConfigured = (overrides: Partial<Quote> = {}) => {
      const quote = twoLines();
      return {
        ...quote,
        lineItems: [
          ...quote.lineItems,
          makeConfiguredQuoteLine({ alias: 'display' }),
        ],
        ...overrides,
      };
    };

    it('leaves a configured line plain once the quotation is sent', async () => {
      const wrapper = await mountWith(withConfigured());

      const links = wrapper.findAll('[data-testid="order-item-name-link"]');
      expect(links.map((link) => link.text())).toEqual(['Gadget Plus']);
      expect(sheetOf(wrapper).props('items')).toMatchObject([
        { alias: null },
        { alias: 'gadget-plus' },
        { alias: null },
      ]);
    });

    it('still links a configured draft line read by a buyer who may not edit it', async () => {
      mockCanRequestQuotes.mockReturnValue(false);
      const wrapper = await mountWith(
        withConfigured({ status: 'request_draft' }),
      );

      const links = wrapper.findAll('[data-testid="order-item-name-link"]');
      expect(links.map((link) => link.text())).toEqual([
        'Gadget Plus',
        'Configured Display',
      ]);
    });

    it('shows the thumbnail through GeinsImage, never a raw img', async () => {
      const wrapper = await mountWith(makeQuote());

      const imgs = wrapper.findAll('img');
      expect(imgs.length).toBeGreaterThan(0);
      for (const img of imgs) {
        expect(img.attributes('data-testid')).toBe('geins-image');
        expect(img.attributes('data-file-name')).toBe('/img/widget.jpg');
      }
    });

    it.each([
      [true, ['100,00 kr', '200,00 kr']],
      [false, ['80,00 kr', '160,00 kr']],
    ])(
      'prices the lines on the chosen VAT side (incl. VAT: %s)',
      async (incVat, [unit, line]) => {
        mockShowIncVat.value = incVat;
        const wrapper = await mountWith(makeQuote());
        const [row] = sheetOf(wrapper).props('items') as {
          unitPriceFormatted: string;
          totalPriceFormatted: string;
        }[];

        expect([
          wrapper.find('[data-testid="order-item-unit-price"]').text(),
          wrapper.find('[data-testid="order-item-total-price"]').text(),
          row!.unitPriceFormatted,
          row!.totalPriceFormatted,
        ]).toEqual([unit, line, unit, line]);
      },
    );
  });

  describe('header', () => {
    it('shows the name, or "detail_title #number" without one', async () => {
      expect(
        (await mountWith(makeQuote({ name: 'Dec order' })))
          .find('[data-testid="quote-title"]')
          .text(),
      ).toBe('Dec order');
      expect(
        (await mountWith(makeQuote({ name: undefined })))
          .find('[data-testid="quote-title"]')
          .text(),
      ).toBe('portal.quotations.detail_title #QUO-2026-001');
    });

    it('shows "detail_title" alone, with no "#", without a name or a number', async () => {
      const wrapper = await mountWith(
        makeQuote({ name: undefined, quoteNumber: '' }),
      );

      expect(wrapper.find('[data-testid="quote-title"]').text()).toBe(
        'portal.quotations.detail_title',
      );
    });

    it.each<[QuoteStatus, string]>([
      ['requested', 'portal.quotations.kind_request · QUO-2026-001'],
      ['pending', 'portal.quotations.kind_quotation · QUO-2026-001'],
    ])('says what a %s one is, with its number', async (status, text) => {
      const wrapper = await mountWith(makeQuote({ status }));

      expect(wrapper.find('[data-testid="quote-kind"]').text()).toBe(text);
    });

    it('leaves the number off the kind line when there is none', async () => {
      const wrapper = await mountWith(makeQuote({ quoteNumber: '' }));

      expect(wrapper.find('[data-testid="quote-kind"]').text()).toBe(
        'portal.quotations.kind_quotation',
      );
    });

    it.each<[QuoteStatus, string]>([
      ['requested', 'portal.quotations.status_requested'],
      ['pending', 'portal.quotations.status_pending'],
      ['confirmed', 'portal.quotations.status_confirmed'],
      ['canceled', 'portal.quotations.status_canceled'],
    ])('shows the %s badge', async (status, label) => {
      const wrapper = await mountWith(makeQuote({ status }));

      expect(wrapper.find('[data-testid="status-badge"]').text()).toBe(label);
    });

    it('sits above the summary card, outside it', async () => {
      const wrapper = await mountWith(makeQuote());

      const header = wrapper.find('[data-testid="quote-header"]').element;
      const card = wrapper.find('[data-testid="order-summary"]').element;
      expect(card.contains(header)).toBe(false);
      expect(
        header.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it('links back to the quotations list', async () => {
      const wrapper = await mountWith(makeQuote());

      const back = wrapper.find('[data-testid="back-link"]');
      expect(back.attributes('href')).toContain('/portal/quotations');
      expect(back.text()).toContain('portal.quotations.back_to_quotations');
    });

    it('has no communication button (it comes with the message thread)', async () => {
      const wrapper = await mountWith(makeQuote());

      expect(
        wrapper.find('[data-testid="quote-communication-open"]').exists(),
      ).toBe(false);
    });
  });

  describe('summary', () => {
    const shipped = (overrides: Partial<Quote> = {}) =>
      makeQuote({
        shipping: 100,
        shippingFormatted: '100,00 kr',
        shippingExVat: 80,
        shippingExVatFormatted: '80,00 kr',
        ...overrides,
      });

    /** The card's rows as [label, value], top to bottom. */
    function read(wrapper: Wrapper) {
      const card = wrapper.find('[data-testid="order-summary"]');
      const list = card.find('div.space-y-3\\.5').element;
      return {
        title: card.find('h3').text(),
        rows: [...list.children].map((row) =>
          [...row.children].map((cell) => cell.textContent?.trim()),
        ),
      };
    }

    it('lists the rows like the order summary, total in bold at the bottom, when inc is chosen', async () => {
      mockShowIncVat.value = true;
      tSpy.mockClear();
      const wrapper = await mountWith(shipped());

      expect(read(wrapper)).toEqual({
        title: 'portal.quotations.request.summary_title',
        rows: [
          ['portal.orders.detail.summary.subtotal_with_count', '200,00 kr'],
          ['portal.orders.detail.summary.shipping', '100,00 kr'],
          ['common.vat_included', '50,00 kr'],
          ['portal.orders.detail.summary.total', '250,00 kr'],
        ],
      });
      expect(tSpy).toHaveBeenCalledWith(
        'portal.orders.detail.summary.subtotal_with_count',
        { count: 1 },
      );
      expect(
        wrapper
          .find('[data-testid="order-summary-total"]')
          .element.parentElement?.classList.contains('font-semibold'),
      ).toBe(true);
    });

    it('ends on the inc total under the ex total, when ex is chosen', async () => {
      mockShowIncVat.value = false;
      expect(read(await mountWith(shipped())).rows).toEqual([
        ['portal.orders.detail.summary.subtotal_with_count', '160,00 kr'],
        ['portal.orders.detail.summary.shipping', '80,00 kr'],
        ['common.vat', '50,00 kr'],
        ['portal.orders.detail.summary.total', '200,00 kr'],
        ['common.total_inc_vat', '250,00 kr'],
      ]);
    });

    it('has no large lead sum above the rows', async () => {
      const wrapper = await mountWith(shipped());

      expect(wrapper.find('.text-3xl').exists()).toBe(false);
      expect(wrapper.find('[data-testid="quote-summary"]').exists()).toBe(
        false,
      );
    });

    it.each([
      [true, 'SEK\u00a062.50'],
      [false, 'SEK\u00a050.00'],
    ])(
      "shows the seller's percent discount with its rate (incl. VAT: %s)",
      async (incVat, amount) => {
        mockShowIncVat.value = incVat;
        tSpy.mockClear();
        const wrapper = await mountWith(
          makeQuote({ discount: 62.5, discountExVat: 50, discountPercent: 5 }),
        );

        expect(read(wrapper).rows[1]).toEqual([
          'portal.quotations.discount_percent',
          `-${amount}`,
        ]);
        expect(tSpy).toHaveBeenCalledWith(
          'portal.quotations.discount_percent',
          {
            percent: '5%',
          },
        );
      },
    );

    it('repeats the same rows under the table, discount included', async () => {
      mockShowIncVat.value = false;
      const wrapper = await mountWith(
        shipped({ discount: 62.5, discountExVat: 50, discountPercent: 5 }),
      );

      expect(
        wrapper
          .find('[data-testid="order-items-footer-discount"]')
          .element.previousElementSibling?.textContent?.trim(),
      ).toBe('portal.quotations.discount_percent');
      expect(
        [
          'order-items-footer-discount',
          'order-items-footer-shipping',
          'order-items-footer-total',
          'order-items-footer-total-inc-vat',
        ].map((id) => wrapper.find(`[data-testid="${id}"]`).text()),
      ).toEqual(['-SEK\u00a050.00', '80,00 kr', '200,00 kr', '250,00 kr']);
    });

    it('gives the sheet the same rows', async () => {
      mockShowIncVat.value = true;
      const wrapper = await mountWith(shipped());

      expect(
        (
          wrapper
            .findComponent({ name: 'PortalItemRowsSheet' })
            .props('totals') as { label: string; value: string }[]
        ).map((row) => [row.label, row.value]),
      ).toEqual(read(wrapper).rows);
    });

    it('drops the shipping row without a fee', async () => {
      expect(
        (await mountWith(shipped()))
          .find('[data-testid="order-summary-shipping"]')
          .exists(),
      ).toBe(true);
      expect(
        (await mountWith(makeQuote()))
          .find('[data-testid="order-summary-shipping"]')
          .exists(),
      ).toBe(false);
    });

    it('carries the value testids the e2e reads', async () => {
      mockShowIncVat.value = false;
      const wrapper = await mountWith(
        shipped({ discount: 62.5, discountExVat: 50 }),
      );

      expect(
        [
          'order-summary-subtotal',
          'order-summary-discount',
          'order-summary-shipping',
          'order-summary-tax',
          'order-summary-total',
          'order-summary-total-inc-vat',
        ].map((id) => wrapper.find(`[data-testid="${id}"]`).text()),
      ).toEqual([
        '160,00 kr',
        'discount.discount-SEK\u00a050.00',
        '80,00 kr',
        '50,00 kr',
        '200,00 kr',
        '250,00 kr',
      ]);
    });
  });

  describe('responses', () => {
    it('sit inside the summary card, under the rows', async () => {
      const wrapper = await mountWith(pending({ requiresConfirmation: true }));
      const card = wrapper.find('[data-testid="order-summary"]');

      for (const id of ['decline-btn', 'accept-btn', 'quote-accept-note']) {
        expect(card.find(`[data-testid="${id}"]`).exists(), id).toBe(true);
      }
      expect(
        card
          .find('[data-testid="order-summary-total"]')
          .element.compareDocumentPosition(
            card.find('[data-testid="accept-btn"]').element,
          ) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it('leaves no empty gap in the card when there is nothing to answer', async () => {
      // The card wraps its default slot in a spaced block; without responses
      // or an error the page passes no slot, so the block is not there.
      const actions = (wrapper: Wrapper) =>
        wrapper.find('[data-testid="order-summary"] > div.mt-4.space-y-4');

      expect(actions(await mountWith(pending())).exists()).toBe(true);
      expect(
        actions(await mountWith(makeQuote({ status: 'accepted' }))).exists(),
      ).toBe(true);
      for (const quote of [
        makeQuote({ status: 'accepted', requiresConfirmation: true }),
        makeQuote({ status: 'confirmed' }),
        makeQuote({ status: 'finalized' }),
      ]) {
        expect(actions(await mountWith(quote)).exists(), quote.status).toBe(
          false,
        );
      }
    });

    it('puts the withdraw button inside the summary card', async () => {
      const wrapper = await mountWith(makeQuote({ status: 'requested' }));

      expect(
        wrapper
          .find('[data-testid="order-summary"]')
          .find('[data-testid="quote-withdraw"]')
          .exists(),
      ).toBe(true);
    });

    // The setting covers making and changing a request, not answering one.
    describe('when the buyer may not work on quote requests', () => {
      beforeEach(() => mockCanRequestQuotes.mockReturnValue(false));

      it('still offers withdraw on a sent request', async () => {
        const wrapper = await mountWith(makeQuote({ status: 'requested' }));

        expect(wrapper.find('[data-testid="quote-withdraw"]').exists()).toBe(
          true,
        );
      });

      it('still offers decline and accept on a pending quotation', async () => {
        const wrapper = await mountWith(makeQuote({ status: 'pending' }));

        expect(wrapper.find('[data-testid="decline-btn"]').exists()).toBe(true);
        expect(wrapper.find('[data-testid="accept-btn"]').exists()).toBe(true);
      });
    });

    it('offers only "withdraw" on a sent request', async () => {
      const wrapper = await mountWith(makeQuote({ status: 'requested' }));

      expect(wrapper.find('[data-testid="quote-withdraw"]').text()).toBe(
        'portal.quotations.withdraw',
      );
      expect(wrapper.find('[data-testid="accept-btn"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="decline-btn"]').exists()).toBe(false);
    });

    const confirm = { requiresConfirmation: true };
    const IDS = [
      'quote-withdraw',
      'decline-btn',
      'accept-btn',
      'quote-place-order',
      'quote-accept-note',
    ];

    // Per status, exactly these controls, with this label and note.
    it.each([
      [
        'pending, no confirmation',
        pending(),
        true,
        {
          'decline-btn': 'portal.quotations.decline',
          'accept-btn': 'portal.quotations.accept_and_order',
          'quote-accept-note': 'portal.quotations.note_order',
        },
      ],
      [
        'pending, no confirmation, order placement off',
        pending(),
        false,
        {
          'decline-btn': 'portal.quotations.decline',
          'accept-btn': 'portal.quotations.accept_and_order',
          'quote-accept-note': 'portal.quotations.note_order',
        },
      ],
      [
        'pending, ON_ACCEPT',
        pending({ orderCreation: 'ON_ACCEPT' }),
        true,
        {
          'decline-btn': 'portal.quotations.decline',
          'accept-btn': 'portal.quotations.accept_and_order',
          'quote-accept-note': 'portal.quotations.note_order',
        },
      ],
      [
        'pending, SELLER',
        pending({ orderCreation: 'SELLER' }),
        true,
        {
          'decline-btn': 'portal.quotations.decline',
          'accept-btn': 'portal.quotations.accept_and_send_order',
          'quote-accept-note': 'portal.quotations.note_seller',
        },
      ],
      [
        'accepted, SELLER',
        makeQuote({ status: 'accepted', orderCreation: 'SELLER' }),
        true,
        {},
      ],
      [
        'pending, confirmation',
        pending(confirm),
        true,
        {
          'decline-btn': 'portal.quotations.decline',
          'accept-btn': 'portal.quotations.accept_confirm',
          'quote-accept-note': 'portal.quotations.note_confirm_order',
        },
      ],
      [
        'pending, confirmation, order placement off',
        pending(confirm),
        false,
        {
          'decline-btn': 'portal.quotations.decline',
          'accept-btn': 'portal.quotations.accept_confirm',
          'quote-accept-note': 'portal.quotations.note_confirm_order',
        },
      ],
      [
        'accepted, no confirmation',
        makeQuote({ status: 'accepted' }),
        true,
        { 'quote-place-order': 'checkout.place_order' },
      ],
      [
        'accepted, no confirmation, order placement off',
        makeQuote({ status: 'accepted' }),
        false,
        { 'quote-place-order': 'checkout.place_order' },
      ],
      [
        'accepted, waiting for confirmation',
        makeQuote({ status: 'accepted', ...confirm }),
        true,
        {},
      ],
      [
        'confirmed',
        makeQuote({ status: 'confirmed', ...confirm }),
        true,
        { 'quote-place-order': 'checkout.place_order' },
      ],
      [
        'confirmed, order placement off',
        makeQuote({ status: 'confirmed', ...confirm }),
        false,
        { 'quote-place-order': 'checkout.place_order' },
      ],
      [
        'confirmed without needing it',
        makeQuote({ status: 'confirmed' }),
        true,
        {},
      ],
      [
        'finalized',
        makeQuote({ status: 'finalized', orderId: '1155' }),
        true,
        {},
      ],
    ] as const)(
      'shows exactly its controls: %s',
      async (_, quote, canOrder, expected) => {
        mockCanAccess.mockImplementation(
          (name) => name !== 'orderPlacement' || canOrder,
        );
        const wrapper = await mountWith(quote);

        const shown = Object.fromEntries(
          IDS.filter((id) =>
            wrapper.find(`[data-testid="${id}"]`).exists(),
          ).map((id) => [id, wrapper.find(`[data-testid="${id}"]`).text()]),
        );
        expect(shown).toEqual(expected);
        expect(mockCanAccess).not.toHaveBeenCalledWith('orderPlacement');
      },
    );

    it.each([
      ['SELLER', 'info'],
      ['ON_ACCEPT', undefined],
      ['PLATFORM', undefined],
    ] as const)(
      'shows the note under accept on a %s quotation as an info callout: %s',
      async (orderCreation, variant) => {
        const wrapper = await mountWith(pending({ orderCreation }));
        const note = wrapper.find('[data-testid="quote-accept-note"]');

        expect(note.attributes('data-variant')).toBe(variant);
      },
    );

    it('"accept and order" on a SELLER quotation links to the order page too', async () => {
      const wrapper = await mountWith(pending({ orderCreation: 'SELLER' }));

      expect(
        wrapper.find('[data-testid="accept-btn"]').find('a').attributes('href'),
      ).toBe('/se/en/portal/quotations/q-001/order');
    });

    it('"accept and place order" is a link to the order page: no dialog, no accept', async () => {
      const wrapper = await mountWith(pending());
      const accept = wrapper.find('[data-testid="accept-btn"]');

      expect(accept.find('a').attributes('href')).toBe(
        '/se/en/portal/quotations/q-001/order',
      );
      await accept.trigger('click');
      await flushPromises();

      expect(wrapper.find('[data-testid="quote-action-dialog"]').exists()).toBe(
        false,
      );
      expect(mockAcceptQuote).not.toHaveBeenCalled();
    });

    it.each([
      ['accepted', makeQuote({ status: 'accepted' })],
      ['confirmed', makeQuote({ status: 'confirmed', ...confirm })],
    ])(
      '"place order" on a %s quotation links to the order page',
      async (_, quote) => {
        const wrapper = await mountWith(quote);
        const place = wrapper.find('[data-testid="quote-place-order"]');

        expect(place.find('a').attributes('href')).toBe(
          '/se/en/portal/quotations/q-001/order',
        );
        expect(
          wrapper
            .find('[data-testid="order-summary"]')
            .element.contains(place.element),
        ).toBe(true);
      },
    );

    it.each<QuoteStatus>([
      'request_draft',
      'rejected',
      'canceled',
      'expired',
      'unknown',
    ])('offers no response on %s', async (status) => {
      const wrapper = await mountWith(makeQuote({ status }));

      for (const id of IDS) {
        expect(wrapper.find(`[data-testid="${id}"]`).exists()).toBe(false);
      }
    });

    it.each([
      [
        'withdraw',
        makeQuote({ status: 'requested' }),
        'quote-withdraw',
        'withdraw',
        true,
      ],
      ['decline', pending(), 'decline-btn', 'decline', true],
      [
        'accept with confirmation',
        pending({ requiresConfirmation: true }),
        'accept-btn',
        'accept_confirm',
        false,
        true,
        'accept_confirm_order_body',
      ],
      [
        'accept with confirmation, order placement off',
        pending({ requiresConfirmation: true }),
        'accept-btn',
        'accept_confirm',
        false,
        false,
        'accept_confirm_order_body',
      ],
    ])(
      'asks first before a %s, and does nothing yet',
      async (_, quote, button, copy, destructive, canOrder = true, body?) => {
        mockCanAccess.mockImplementation(
          (name) => name !== 'orderPlacement' || canOrder,
        );
        const wrapper = await mountWith(quote);
        expect(
          wrapper.find('[data-testid="quote-action-dialog"]').exists(),
        ).toBe(false);

        await wrapper.find(`[data-testid="${button}"]`).trigger('click');

        const dialog = wrapper.find('[data-testid="quote-action-dialog"]');
        const k = (key: string) => `portal.quotations.${key}`;
        expect({
          title: dialog.find('[data-testid="dialog-title"]').text(),
          description: dialog.find('[data-testid="dialog-description"]').text(),
          confirm: dialog.find('[data-testid="quote-action-confirm"]').text(),
          destructive: dialog.attributes('data-destructive'),
        }).toEqual({
          title: k(`${copy}_title`),
          description: k(body ?? `${copy}_body`),
          confirm: k(copy),
          destructive: String(destructive),
        });
        expect(mockAcceptQuote).not.toHaveBeenCalled();
        expect(mockRejectQuote).not.toHaveBeenCalled();
      },
    );

    it('does nothing when the dialog is cancelled', async () => {
      const wrapper = await mountWith(pending());

      await wrapper.find('[data-testid="decline-btn"]').trigger('click');
      await wrapper
        .find('[data-testid="quote-action-cancel"]')
        .trigger('click');
      await flushPromises();

      expect(wrapper.find('[data-testid="quote-action-dialog"]').exists()).toBe(
        false,
      );
      expect(mockRejectQuote).not.toHaveBeenCalled();
      expect(mockAcceptQuote).not.toHaveBeenCalled();
    });

    it.each([
      [
        'withdraw',
        makeQuote({ status: 'requested' }),
        'quote-withdraw',
        'reject',
      ],
      ['decline', pending(), 'decline-btn', 'reject'],
      [
        'accept',
        pending({ requiresConfirmation: true }),
        'accept-btn',
        'accept',
      ],
    ])(
      'sends a confirmed %s once, with no message for an empty field',
      async (_, quote, button, call) => {
        const wrapper = await mountWith(quote);

        await answer(wrapper, button);

        const [used, unused] =
          call === 'accept'
            ? [mockAcceptQuote, mockRejectQuote]
            : [mockRejectQuote, mockAcceptQuote];
        expect(used).toHaveBeenCalledTimes(1);
        expect(used).toHaveBeenCalledWith('q-001', undefined);
        expect(unused).not.toHaveBeenCalled();
      },
    );

    describe('the message to the seller', () => {
      const actions = [
        [
          'withdraw',
          makeQuote({ status: 'requested' }),
          'quote-withdraw',
          mockRejectQuote,
        ],
        ['decline', pending(), 'decline-btn', mockRejectQuote],
        [
          'accept',
          pending({ requiresConfirmation: true }),
          'accept-btn',
          mockAcceptQuote,
        ],
      ] as const;

      async function write(wrapper: Wrapper, button: string, text: string) {
        await wrapper.find(`[data-testid="${button}"]`).trigger('click');
        await wrapper
          .find('[data-testid="quote-action-message"]')
          .setValue(text);
      }

      const confirm = async (wrapper: Wrapper) => {
        await wrapper
          .find('[data-testid="quote-action-confirm"]')
          .trigger('click');
        await flushPromises();
      };

      const field = (wrapper: Wrapper) =>
        wrapper.find('[data-testid="quote-action-message"]')
          .element as HTMLTextAreaElement;

      it.each(actions)(
        'gives the %s dialog its own placeholder',
        async (action, quote, button) => {
          const wrapper = await mountWith(quote);

          await wrapper.find(`[data-testid="${button}"]`).trigger('click');

          expect(field(wrapper).placeholder).toBe(
            `portal.quotations.answer_message_placeholder_${action}`,
          );
        },
      );

      it.each(actions)(
        'sends the %s with the message, trimmed',
        async (_, quote, button, call) => {
          const wrapper = await mountWith(quote);

          await write(wrapper, button, '  Vi hör av oss i vår \n');
          await confirm(wrapper);

          expect(call).toHaveBeenCalledTimes(1);
          expect(call).toHaveBeenCalledWith('q-001', 'Vi hör av oss i vår');
        },
      );

      it.each(actions)(
        'sends the %s with no message for a blank field',
        async (_, quote, button, call) => {
          const wrapper = await mountWith(quote);

          await write(wrapper, button, ' \n\t ');
          await confirm(wrapper);

          expect(call).toHaveBeenCalledWith('q-001', undefined);
        },
      );

      it('keeps the text after a failed answer, to send again', async () => {
        mockRejectQuote.mockImplementationOnce(() => {
          mockStoreError.value = 'portal.quotations.decline_failed';
          return Promise.resolve(null);
        });
        const wrapper = await mountWith(pending());

        await write(wrapper, 'decline-btn', 'För dyrt');
        await confirm(wrapper);
        await wrapper.find('[data-testid="decline-btn"]').trigger('click');

        expect(field(wrapper).value).toBe('För dyrt');
        await confirm(wrapper);
        expect(mockRejectQuote).toHaveBeenLastCalledWith('q-001', 'För dyrt');
      });

      it("keeps a failed answer's text for that action only", async () => {
        mockRejectQuote.mockImplementationOnce(() => {
          mockStoreError.value = 'portal.quotations.decline_failed';
          return Promise.resolve(null);
        });
        const wrapper = await mountWith(
          pending({ requiresConfirmation: true }),
        );

        await write(wrapper, 'decline-btn', 'För dyrt');
        await confirm(wrapper);
        await wrapper.find('[data-testid="accept-btn"]').trigger('click');
        expect(field(wrapper).value).toBe('');

        await confirm(wrapper);
        expect(mockAcceptQuote).toHaveBeenCalledWith('q-001', undefined);
      });

      it('shows the kept text again after another action was cancelled', async () => {
        mockRejectQuote.mockImplementationOnce(() => {
          mockStoreError.value = 'portal.quotations.decline_failed';
          return Promise.resolve(null);
        });
        const wrapper = await mountWith(
          pending({ requiresConfirmation: true }),
        );

        await write(wrapper, 'decline-btn', 'För dyrt');
        await confirm(wrapper);
        await write(wrapper, 'accept-btn', 'Tack');
        await wrapper
          .find('[data-testid="quote-action-cancel"]')
          .trigger('click');
        await wrapper.find('[data-testid="decline-btn"]').trigger('click');

        expect(field(wrapper).value).toBe('För dyrt');
      });

      it('clears the text on cancel', async () => {
        const wrapper = await mountWith(pending());

        await write(wrapper, 'decline-btn', 'För dyrt');
        await wrapper
          .find('[data-testid="quote-action-cancel"]')
          .trigger('click');
        await wrapper.find('[data-testid="decline-btn"]').trigger('click');

        expect(field(wrapper).value).toBe('');
      });

      it('clears the text once the answer has landed', async () => {
        // Still pending in the answer, so the dialog can be opened again.
        mockAcceptQuote.mockResolvedValueOnce(
          pending({ requiresConfirmation: true }),
        );
        const wrapper = await mountWith(
          pending({ requiresConfirmation: true }),
        );

        await write(wrapper, 'accept-btn', 'Tack');
        await confirm(wrapper);
        await wrapper.find('[data-testid="accept-btn"]').trigger('click');

        expect(field(wrapper).value).toBe('');
      });
    });

    it('disables the confirm while the answer is on its way', async () => {
      mockIsActionLoading.value = true;
      const wrapper = await mountWith(pending({ requiresConfirmation: true }));

      await wrapper.find('[data-testid="accept-btn"]').trigger('click');

      expect(
        wrapper
          .find('[data-testid="quote-action-dialog"]')
          .attributes('data-pending'),
      ).toBe('true');
    });

    it.each([
      ['accept-btn', 'accepted' as const, mockAcceptQuote],
      ['decline-btn', 'rejected' as const, mockRejectQuote],
    ])(
      'after %s succeeds: shows %s, closes the dialog, drops the buttons',
      async (button, status, call) => {
        call.mockResolvedValueOnce(
          makeQuote({ status, requiresConfirmation: true }),
        );
        const wrapper = await mountWith(
          pending({ requiresConfirmation: true }),
        );

        await answer(wrapper, button);

        expect(wrapper.find('[data-testid="status-badge"]').text()).toBe(
          `portal.quotations.status_${status}`,
        );
        expect(
          wrapper.find('[data-testid="quote-action-dialog"]').exists(),
        ).toBe(false);
        expect(wrapper.find('[data-testid="accept-btn"]').exists()).toBe(false);
        expect(wrapper.find('[data-testid="decline-btn"]').exists()).toBe(
          false,
        );
      },
    );

    it('after a withdraw succeeds the request shows as rejected, without the button', async () => {
      mockRejectQuote.mockResolvedValueOnce(makeQuote({ status: 'rejected' }));
      const wrapper = await mountWith(makeQuote({ status: 'requested' }));

      await answer(wrapper, 'quote-withdraw');

      expect(wrapper.find('[data-testid="status-badge"]').text()).toBe(
        'portal.quotations.status_rejected',
      );
      expect(wrapper.find('[data-testid="quote-withdraw"]').exists()).toBe(
        false,
      );
    });

    it.each([
      ['accept-btn', 'portal.quotations.accept_failed', mockAcceptQuote],
      ['decline-btn', 'portal.quotations.decline_failed', mockRejectQuote],
    ])(
      'after %s fails: stays pending with the buttons and the banner',
      async (button, key, call) => {
        call.mockImplementationOnce(() => {
          mockStoreError.value = key;
          return Promise.resolve(null);
        });
        const wrapper = await mountWith(
          pending({ requiresConfirmation: true }),
        );

        await answer(wrapper, button);

        expect(wrapper.find('[data-testid="status-badge"]').text()).toBe(
          'portal.quotations.status_pending',
        );
        expect(
          wrapper.find('[data-testid="quote-action-dialog"]').exists(),
        ).toBe(false);
        expect(wrapper.find('[data-testid="accept-btn"]').exists()).toBe(true);
        const banner = wrapper.find('[data-testid="action-error"]');
        expect(banner.text()).toBe(key);
        expect(
          wrapper
            .find('[data-testid="order-summary"]')
            .element.contains(banner.element),
        ).toBe(true);
        expect(banner.attributes('role')).toBe('alert');
      },
    );

    it('clears the banner when a second try succeeds', async () => {
      mockAcceptQuote.mockImplementationOnce(() => {
        mockStoreError.value = 'portal.quotations.accept_failed';
        return Promise.resolve(null);
      });
      const wrapper = await mountWith(pending({ requiresConfirmation: true }));

      await answer(wrapper, 'accept-btn');
      expect(wrapper.find('[data-testid="action-error"]').exists()).toBe(true);
      await answer(wrapper, 'accept-btn');

      expect(wrapper.find('[data-testid="action-error"]').exists()).toBe(false);
    });

    it('clears a stale store error on mount', async () => {
      mockStoreError.value = 'portal.quotations.accept_failed';
      const wrapper = await mountWith(pending());

      expect(wrapper.find('[data-testid="action-error"]').exists()).toBe(false);
    });
  });

  // Geins refuses accept, reject and finalize in a rep's customer session.
  describe('a sales rep', () => {
    const REP: SalesRepProfile = {
      id: '2',
      name: 'Test Rep',
      email: 'rep@example.com',
      organization: { id: '2', name: 'Test Agent AB', type: 'AGENT' },
      buysForOwnCompany: false,
      sessionCompany: null,
    };
    const inSession = () => {
      useAuthStore().salesRep = {
        ...REP,
        sessionCompany: { id: '3', name: 'Example AB', customerNumber: null },
      };
    };
    const CONTROLS = [
      'quote-withdraw',
      'decline-btn',
      'accept-btn',
      'quote-place-order',
      'quote-accept-note',
    ];
    const shownControls = (wrapper: Wrapper) =>
      CONTROLS.filter((id) => wrapper.find(`[data-testid="${id}"]`).exists());
    const statusText = (wrapper: Wrapper) =>
      wrapper.find('[data-testid="quote-meta-status"]').findAll('p')[1]!.text();
    const confirm = { requiresConfirmation: true };

    it.each([
      ['a sent request', makeQuote({ status: 'requested' })],
      ['a pending quotation', pending()],
      ['a pending quotation that needs confirmation', pending(confirm)],
      ['an accepted quotation', makeQuote({ status: 'accepted' })],
      ['a confirmed quotation', makeQuote({ status: 'confirmed', ...confirm })],
    ])('offers no answer on %s in a customer session', async (_, quote) => {
      inSession();

      const wrapper = await mountWith(quote);

      expect(shownControls(wrapper)).toEqual([]);
      expect(
        wrapper
          .find('[data-testid="order-summary"] > div.mt-4.space-y-4')
          .exists(),
      ).toBe(false);
    });

    it.each([
      ['accepted', {}, 'status_info_accepted_plain'],
      ['confirmed', confirm, 'status_info_confirmed'],
    ] as const)(
      'does not tell it that it can order: %s',
      async (status, overrides, key) => {
        inSession();

        const wrapper = await mountWith(makeQuote({ status, ...overrides }));

        expect(statusText(wrapper)).toBe(`portal.quotations.${key}`);
      },
    );

    it('says the merchant sent the quotation and the customer answers it', async () => {
      inSession();

      const wrapper = await mountWith(pending());

      expect(statusText(wrapper)).toBe(
        'portal.quotations.status_info_pending_rep',
      );
    });

    it('says a sent request is sent and locked, as to a buyer', async () => {
      inSession();

      const wrapper = await mountWith(makeQuote({ status: 'requested' }));

      expect(statusText(wrapper)).toBe(
        'portal.quotations.status_info_requested',
      );
    });

    it.each([
      // Login-as signs in with the buyer's own token, which carries no rep.
      ['a buyer, also under login-as', null],
      ['a rep buying for its own company', { ...REP, buysForOwnCompany: true }],
    ] as const)('leaves every answer to %s as before', async (_, salesRep) => {
      useAuthStore().salesRep = salesRep;

      const request = await mountWith(makeQuote({ status: 'requested' }));
      expect(shownControls(request)).toEqual(['quote-withdraw']);

      const offer = await mountWith(pending());
      expect(shownControls(offer)).toEqual([
        'decline-btn',
        'accept-btn',
        'quote-accept-note',
      ]);
      expect(statusText(offer)).toBe('portal.quotations.status_info_pending');

      const accepted = await mountWith(makeQuote({ status: 'accepted' }));
      expect(shownControls(accepted)).toEqual(['quote-place-order']);
      expect(statusText(accepted)).toBe(
        'portal.quotations.status_info_accepted_plain_order',
      );
    });
  });

  describe('details', () => {
    it('lists the rows in the prototype order, only those with a value', async () => {
      const wrapper = await mountWith(
        makeQuote({
          ourReference: { name: 'Sam Seller', phone: '+4670000' },
          acceptedAt: '2026-10-28T09:00:00Z',
          acceptedBy: 'Bo Buyer',
          status: 'accepted',
        }),
      );

      expect(metaKeys(wrapper)).toEqual([
        'reference',
        'created',
        'status',
        'expires',
        'terms',
        'accepted',
        'contact',
      ]);
    });

    it('leaves out a row without a value', async () => {
      const wrapper = await mountWith(
        makeQuote({
          quoteNumber: '',
          expiresAt: undefined,
          paymentTerms: undefined,
        }),
      );

      expect(metaKeys(wrapper)).toEqual(['created', 'status']);
    });

    it('keeps the testids the e2e and the old view used', async () => {
      const wrapper = await mountWith(
        makeQuote({ ourReference: { name: 'Sam Seller' } }),
      );

      for (const id of [
        'quote-reference',
        'expires-at',
        'payment-terms',
        'sale-contact',
      ]) {
        expect(wrapper.find(`[data-testid="${id}"]`).exists()).toBe(true);
      }
      expect(wrapper.find('[data-testid="quote-reference"]').text()).toContain(
        'REF: QUO-2026-001',
      );
    });

    it('names our reference and their phone, never the buyer', async () => {
      const wrapper = await mountWith(
        makeQuote({
          customer: { firstName: 'Jane', lastName: 'Buyer' },
          contactEmail: 'jane@buyer.test',
          ourReference: { name: 'Sam Seller', phone: '+4670000' },
        }),
      );

      const contact = wrapper.find('[data-testid="sale-contact"]');
      expect(contact.text()).toContain('portal.quotations.our_reference');
      expect(contact.text()).toContain('Sam Seller');
      expect(contact.text()).toContain('+4670000');
      expect(contact.text()).not.toContain('Jane Buyer');
      expect(contact.text()).not.toContain('jane@buyer.test');
    });

    it('has no contact row without our reference', async () => {
      const wrapper = await mountWith(
        makeQuote({
          customer: { firstName: 'Jane', lastName: 'Buyer' },
          ourReference: undefined,
        }),
      );

      expect(wrapper.find('[data-testid="sale-contact"]').exists()).toBe(false);
    });

    it('says when and by whom it was accepted, only once the API says so', async () => {
      const without = await mountWith(makeQuote({ status: 'accepted' }));
      expect(without.find('[data-testid="quote-meta-accepted"]').exists()).toBe(
        false,
      );

      const withIt = await mountWith(
        makeQuote({
          status: 'accepted',
          acceptedAt: '2026-10-28T09:00:00Z',
          acceptedBy: 'Bo Buyer',
        }),
      );
      const row = withIt.find('[data-testid="quote-meta-accepted"]');
      expect(row.text()).toContain('portal.quotations.accepted_at');
      expect(row.text()).toContain('Bo Buyer');
      expect(row.text()).toMatch(/2026/);
    });

    it.each([
      ['pending', {}, 'status_info_pending'],
      ['requested', {}, 'status_info_requested'],
      ['accepted', {}, 'status_info_accepted_plain_order'],
      [
        'accepted',
        { requiresConfirmation: true },
        'status_info_accepted_confirm',
      ],
      ['confirmed', {}, 'status_info_confirmed'],
      [
        'accepted',
        { orderCreation: 'ON_ACCEPT' },
        'status_info_accepted_ordered',
      ],
      ['accepted', { orderCreation: 'SELLER' }, 'status_info_accepted_seller'],
    ] as const)(
      'explains a %s quotation in the status row (%j)',
      async (status, overrides, key) => {
        const wrapper = await mountWith(makeQuote({ status, ...overrides }));

        const row = wrapper.find('[data-testid="quote-meta-status"]');
        expect(row.text()).toContain('portal.quotations.status_label');
        expect(row.findAll('p')[1]!.text()).toBe(`portal.quotations.${key}`);
      },
    );

    it.each([
      ['accepted', {}, 'status_info_accepted_plain'],
      ['confirmed', { requiresConfirmation: true }, 'status_info_confirmed'],
    ] as const)(
      'tells the buyer they can order a %s quotation, whether or not order placement is on',
      async (status, overrides, key) => {
        const text = async (canOrder: boolean) => {
          mockCanAccess.mockImplementation(
            (name) => name !== 'orderPlacement' || canOrder,
          );
          const wrapper = await mountWith(makeQuote({ status, ...overrides }));
          return wrapper
            .find('[data-testid="quote-meta-status"]')
            .findAll('p')[1]!
            .text();
        };

        expect(await text(true)).toBe(`portal.quotations.${key}_order`);
        expect(await text(false)).toBe(`portal.quotations.${key}_order`);
      },
    );

    describe('the order it was finalized into', () => {
      const finalized = (overrides: Partial<Quote> = {}) =>
        makeQuote({
          status: 'finalized',
          orderId: '1155',
          orderPublicId: 'pub-1155',
          acceptedAt: '2026-10-28T09:00:00Z',
          ourReference: { name: 'Sam Seller' },
          ...overrides,
        });
      const orderRow = (wrapper: Wrapper) =>
        wrapper.find('[data-testid="quote-meta-order"]');

      it('comes after the acceptance and before our reference', async () => {
        const keys = metaKeys(await mountWith(finalized()));

        expect(keys.slice(keys.indexOf('accepted'))).toEqual([
          'accepted',
          'order',
          'contact',
        ]);
      });

      it('links the order number to the order', async () => {
        const row = orderRow(await mountWith(finalized()));

        expect(row.text()).toContain('portal.quotations.order_row');
        const link = row.find('[data-testid="quote-meta-order-link"]');
        expect(link.text()).toBe('#1155');
        expect(link.attributes('href')).toBe('/se/en/portal/orders/pub-1155');
        expect(mockCanAccess).toHaveBeenCalledWith('orderHistory');
      });

      it('shows the number without a link to a buyer without order history', async () => {
        mockCanAccess.mockImplementation((name) => name !== 'orderHistory');

        const row = orderRow(await mountWith(finalized()));

        expect(row.text()).toContain('#1155');
        expect(row.find('a').exists()).toBe(false);
      });

      it('shows the number without a link while the order is not readable', async () => {
        const row = orderRow(
          await mountWith(finalized({ orderPublicId: undefined })),
        );

        expect(row.text()).toContain('#1155');
        expect(row.find('a').exists()).toBe(false);
      });

      it('has no order row without an order', async () => {
        const wrapper = await mountWith(
          finalized({ orderId: undefined, orderPublicId: undefined }),
        );

        expect(orderRow(wrapper).exists()).toBe(false);
      });
    });

    it('has no status row on a request draft', async () => {
      const wrapper = await mountWith(makeQuote({ status: 'request_draft' }));

      expect(wrapper.find('[data-testid="quote-meta-status"]').exists()).toBe(
        false,
      );
    });

    describe('what the buyer sent', () => {
      const SENT = {
        customerOrderNumber: 'PO-7781',
        desiredDeliveryDate: '2026-12-09',
        goodsLabel: 'Lastbrygga B',
        comment: 'Leverans till lager 2\nPorten på baksidan',
      };
      const row = (wrapper: Wrapper, id: string) =>
        wrapper.find(`[data-testid="quote-meta-${id}"]`);

      it('adds the three rows after the status, in the prototype order', async () => {
        const wrapper = await mountWith(
          makeQuote({ status: 'requested', request: SENT }),
        );

        expect(metaKeys(wrapper)).toEqual([
          'reference',
          'created',
          'status',
          'your-reference',
          'desired-date',
          'goods-label',
          'expires',
          'terms',
        ]);
      });

      // The comment is read in the thread now, as "sent the request".
      it('shows no comment row', async () => {
        const wrapper = await mountWith(
          makeQuote({ status: 'pending', request: SENT }),
        );

        expect(row(wrapper, 'comment').exists()).toBe(false);
        expect(wrapper.text()).not.toContain('Leverans till lager 2');
      });

      it('labels each row and shows what was sent', async () => {
        const wrapper = await mountWith(
          makeQuote({ status: 'pending', request: SENT }),
        );

        expect(row(wrapper, 'your-reference').text()).toBe(
          'portal.quotations.your_reference' + 'PO-7781',
        );
        expect(row(wrapper, 'goods-label').text()).toBe(
          'portal.quotations.goods_label' + 'Lastbrygga B',
        );
        const date = row(wrapper, 'desired-date');
        expect(date.text()).toContain('portal.quotations.desired_date');
        // A calendar day: the same day in every timezone, never the one before.
        expect(date.text()).toMatch(/2026/);
        expect(date.text()).toMatch(/\b9\b/);
        expect(date.text()).not.toMatch(/\b8\b/);
      });

      it('gives each row its own icon', async () => {
        const wrapper = await mountWith(
          makeQuote({ status: 'requested', request: SENT }),
        );

        const iconOf = (key: string) =>
          wrapper
            .findAllComponents({ name: 'PortalMetaRow' })
            .find((row) => row.props('rowKey') === key)
            ?.props('icon');
        expect(iconOf('your-reference')).toBe(Hash);
        expect(iconOf('desired-date')).toBe(Truck);
        expect(iconOf('goods-label')).toBe(Tag);
      });

      it('shows only the ones that are set', async () => {
        const wrapper = await mountWith(
          makeQuote({
            status: 'requested',
            request: { desiredDeliveryDate: '2026-12-09', comment: 'Hej' },
          }),
        );

        expect(metaKeys(wrapper)).toEqual([
          'reference',
          'created',
          'status',
          'desired-date',
          'expires',
          'terms',
        ]);
      });

      it.each([
        ['no request', undefined],
        ['an empty request', {}],
      ])('adds none with %s', async (_label, request) => {
        const wrapper = await mountWith(
          makeQuote({ status: 'requested', request }),
        );

        expect(metaKeys(wrapper)).toEqual([
          'reference',
          'created',
          'status',
          'expires',
          'terms',
        ]);
      });

      it('adds none on a request draft', async () => {
        const wrapper = await mountWith(
          makeQuote({ status: 'request_draft', request: SENT }),
        );

        for (const id of ['your-reference', 'desired-date', 'goods-label']) {
          expect(row(wrapper, id).exists()).toBe(false);
        }
      });
    });
  });

  describe('the thread', () => {
    it.each(['requested', 'pending', 'finalized', 'rejected'] as const)(
      'offers the thread on a %s quotation, named by number and name',
      async (status) => {
        const wrapper = await mountWith(
          makeQuote({ status, quoteNumber: '2611-2-0024-00', name: 'Verktyg' }),
        );

        const thread = wrapper.find('[data-testid="quote-thread-stub"]');
        expect(thread.attributes('data-quote-id')).toBe('q-001');
        expect(thread.attributes('data-subtitle')).toBe(
          '2611-2-0024-00 · Verktyg',
        );
      },
    );

    it('names the thread by number alone when the quotation has no name', async () => {
      const wrapper = await mountWith(
        makeQuote({ quoteNumber: '2611-2-0024-00', name: undefined }),
      );

      expect(
        wrapper
          .find('[data-testid="quote-thread-stub"]')
          .attributes('data-subtitle'),
      ).toBe('2611-2-0024-00');
    });

    it('sits in the toolbar beside the back link, not under the title', async () => {
      const wrapper = await mountWith(pending());

      const toolbar = wrapper.find('[data-testid="quote-toolbar"]');
      expect(toolbar.find('[data-testid="back-link"]').exists()).toBe(true);
      expect(toolbar.find('[data-testid="quote-thread-stub"]').exists()).toBe(
        true,
      );
      expect(
        wrapper
          .find('[data-testid="quote-header"]')
          .find('[data-testid="quote-thread-stub"]')
          .exists(),
      ).toBe(false);
    });

    it('offers no thread on a request draft, which has none', async () => {
      const wrapper = await mountWith(makeQuote({ status: 'request_draft' }));

      expect(wrapper.find('[data-testid="quote-thread-stub"]').exists()).toBe(
        false,
      );
    });

    it('hands the thread the answered status, so it reads the log again', async () => {
      // Without a confirmation step the accept leads to the order page instead.
      mockAcceptQuote.mockResolvedValueOnce(
        makeQuote({ status: 'accepted', requiresConfirmation: true }),
      );
      const wrapper = await mountWith(pending({ requiresConfirmation: true }));
      const thread = () => wrapper.find('[data-testid="quote-thread-stub"]');
      expect(thread().attributes('data-status')).toBe('pending');

      await wrapper.find('[data-testid="accept-btn"]').trigger('click');
      await wrapper
        .find('[data-testid="quote-action-message"]')
        .setValue('Accepterar');
      await wrapper
        .find('[data-testid="quote-action-confirm"]')
        .trigger('click');
      await flushPromises();

      expect(mockAcceptQuote).toHaveBeenCalledWith('q-001', 'Accepterar');
      expect(thread().attributes('data-status')).toBe('accepted');
    });

    it("reads the quotation alone: the thread's read is the thread's own", async () => {
      await mountWith(pending());

      expect(mockUseFetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('customer and addresses', () => {
    it('is collapsed, with company and delivery address on one line', async () => {
      const wrapper = await mountWith(
        makeQuote({
          company: { name: 'Acme Corp' },
          shippingAddress: { addressLine1: 'Street 1', city: 'Stockholm' },
        }),
      );

      expect(wrapper.find('[data-testid="customer-info"]').exists()).toBe(
        false,
      );
      expect(wrapper.find('[data-testid="customer-card-summary"]').text()).toBe(
        'Acme Corp · portal.quotations.delivery_short',
      );
      expect(tSpy).toHaveBeenCalledWith('portal.quotations.delivery_short', {
        address: 'Street 1, Stockholm',
      });
    });

    it('opens to the customer and both addresses', async () => {
      const wrapper = await mountWith(
        makeQuote({
          company: {
            name: 'Acme Corp',
            companyId: 'internal-7',
            vatNumber: '556677-8899',
          },
          billingAddress: { addressLine1: 'Bill 1', city: 'Lund' },
          shippingAddress: { addressLine1: 'Ship 1', city: 'Malmö' },
        }),
      );

      await openCustomerCard(wrapper);

      const info = wrapper.find('[data-testid="customer-info"]');
      expect(info.text()).toContain('Acme Corp');
      expect(wrapper.find('[data-testid="customer-org-number"]').text()).toBe(
        'checkout.vat_number: 556677-8899',
      );
      expect(info.text()).not.toContain('internal-7');
      expect(info.text()).not.toContain('portal.quotations.org_number');
      expect(wrapper.find('[data-testid="invoice-address"]').text()).toContain(
        'Bill 1',
      );
      expect(wrapper.find('[data-testid="delivery-address"]').text()).toContain(
        'Ship 1',
      );
    });

    it('has no org number row when the company has no org number', async () => {
      const wrapper = await mountWith(
        makeQuote({ company: { name: 'Acme Corp', companyId: 'internal-7' } }),
      );

      await openCustomerCard(wrapper);

      expect(wrapper.find('[data-testid="customer-org-number"]').exists()).toBe(
        false,
      );
      expect(
        wrapper.find('[data-testid="customer-info"]').text(),
      ).not.toContain('internal-7');
    });

    it('is not there without a company or an address', async () => {
      const wrapper = await mountWith(
        makeQuote({
          company: undefined,
          billingAddress: undefined,
          shippingAddress: undefined,
        }),
      );

      expect(wrapper.find('[data-testid="customer-info-card"]').exists()).toBe(
        false,
      );
    });
  });

  describe('versions', () => {
    // A request and three offers, newest first as Geins sends them; the page
    // opens q-001, the first offer.
    const chain: QuoteVersion[] = [
      {
        quotationId: 'q-003',
        quotationNumber: '2611-2-1066-03',
        quoteNumber: '2611-2-1066-03',
        status: 'pending',
        validFrom: '2026-11-18T10:03:00Z',
        validTo: '2026-12-31T00:00:00Z',
      },
      {
        quotationId: 'q-002',
        quotationNumber: '2611-2-1066-02',
        quoteNumber: '2611-2-1066-02',
        status: 'revised',
        validFrom: '2026-11-18T10:02:00Z',
      },
      {
        quotationId: 'q-001',
        quotationNumber: '2611-2-1066-01',
        quoteNumber: '2611-2-1066-01',
        status: 'revised',
        validFrom: '2026-11-18T10:01:00Z',
      },
      {
        quotationId: 'q-000',
        quotationNumber: '2611-2-1066-00',
        quoteNumber: '2611-2-1066-00',
        status: 'revised',
      },
    ];
    const replaced = (overrides: Partial<Quote> = {}) =>
      makeQuote({
        id: 'q-001',
        quoteNumber: '2611-2-1066-01',
        status: 'revised',
        versions: chain,
        requestSentAt: '2026-11-16T08:55:22Z',
        ...overrides,
      });
    /** The chain as a tenant on external numbers sees it: no number per version. */
    const unnumbered = (overrides: Partial<Quote> = {}) =>
      replaced({
        quoteNumber: '',
        versions: chain.map((v) => ({ ...v, quoteNumber: '' })),
        ...overrides,
      });
    const single: QuoteVersion[] = [
      {
        quotationId: 'q-001',
        quotationNumber: '2611-2-1066-00',
        quoteNumber: '2611-2-1066-00',
        status: 'pending',
        validFrom: '2026-11-18T10:00:00Z',
      },
    ];

    describe('a replaced version', () => {
      it('shows the Ersatt badge', async () => {
        const wrapper = await mountWith(replaced());

        expect(wrapper.find('[data-testid="status-badge"]').text()).toBe(
          'portal.quotations.status_revised',
        );
      });

      it('names itself and the version that replaced it by their numbers', async () => {
        tSpy.mockClear();
        const wrapper = await mountWith(replaced());

        const notice = wrapper.find('[data-testid="quote-superseded"]');
        expect(notice.exists()).toBe(true);
        expect(tSpy).toHaveBeenCalledWith(
          'portal.quotations.revisions.superseded_title',
          { name: '2611-2-1066-01' },
        );
        expect(tSpy).toHaveBeenCalledWith(
          'portal.quotations.revisions.superseded_text',
          { name: '2611-2-1066-03' },
        );
      });

      it('opens the newest version, never only the next one', async () => {
        const wrapper = await mountWith(replaced());

        const latest = wrapper.find('[data-testid="quote-view-latest"]');
        expect(latest.text()).toBe('portal.quotations.revisions.view_latest');
        expect(latest.find('a').attributes('href')).toBe(
          '/se/en/portal/quotations/q-003',
        );
      });

      it('sits between the toolbar and the quotation', async () => {
        const wrapper = await mountWith(replaced());

        const toolbar = wrapper.find('[data-testid="quote-toolbar"]').element;
        const notice = wrapper.find('[data-testid="quote-superseded"]').element;
        const header = wrapper.find('[data-testid="quote-header"]').element;
        expect(
          toolbar.compareDocumentPosition(notice) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        expect(
          notice.compareDocumentPosition(header) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
      });

      it.each([true, false])(
        'offers no answer and no order (requires confirmation: %s)',
        async (requiresConfirmation) => {
          const wrapper = await mountWith(replaced({ requiresConfirmation }));

          for (const id of [
            'accept-btn',
            'decline-btn',
            'quote-withdraw',
            'quote-place-order',
          ]) {
            expect(wrapper.find(`[data-testid="${id}"]`).exists()).toBe(false);
          }
        },
      );

      it('explains the status by the number of the version that replaced it', async () => {
        tSpy.mockClear();
        await mountWith(replaced());

        expect(tSpy).toHaveBeenCalledWith(
          'portal.quotations.status_info_revised',
          { name: '2611-2-1066-03' },
        );
      });

      describe('without numbers to show', () => {
        it('words the notice without a number, never the other one', async () => {
          const wrapper = await mountWith(unnumbered());

          const notice = wrapper.find('[data-testid="quote-superseded"]');
          expect(notice.text()).toContain(
            'portal.quotations.revisions.superseded_title_unnamed',
          );
          expect(notice.text()).toContain(
            'portal.quotations.revisions.superseded_text_unnamed',
          );
          expect(notice.text()).not.toContain('2611-2-1066');
        });

        it('explains the status without a number', async () => {
          const wrapper = await mountWith(unnumbered());

          expect(
            wrapper.find('[data-testid="quote-meta-status"]').text(),
          ).toContain('portal.quotations.status_info_revised_unnamed');
        });
      });
    });

    describe("the buyer's request", () => {
      const request = (overrides: Partial<Quote> = {}) =>
        replaced({
          id: 'q-000',
          quoteNumber: '2611-2-1066-00',
          ...overrides,
        });

      it('is called a quote request', async () => {
        const wrapper = await mountWith(request());

        expect(wrapper.find('[data-testid="quote-kind"]').text()).toBe(
          'portal.quotations.kind_request · 2611-2-1066-00',
        );
      });

      it('says it is the request as sent, dated, never that it was replaced', async () => {
        tSpy.mockClear();
        const wrapper = await mountWith(request());

        const notice = wrapper.find('[data-testid="quote-superseded"]');
        expect(notice.text()).toContain(
          'portal.quotations.revisions.request_title',
        );
        expect(notice.text()).toContain(
          'portal.quotations.revisions.request_text',
        );
        const dated = tSpy.mock.calls.find(
          ([key]) => key === 'portal.quotations.revisions.request_text',
        );
        expect(dated?.[1]).toEqual({ date: expect.stringContaining('2026') });
        expect(notice.text()).not.toContain('superseded');
      });

      it('words the notice without a date when the send date is missing', async () => {
        const wrapper = await mountWith(request({ requestSentAt: undefined }));

        expect(
          wrapper.find('[data-testid="quote-superseded"]').text(),
        ).toContain('portal.quotations.revisions.request_text_undated');
      });

      it('leads to the newest version', async () => {
        const wrapper = await mountWith(request());

        expect(
          wrapper
            .find('[data-testid="quote-view-latest"] a')
            .attributes('href'),
        ).toBe('/se/en/portal/quotations/q-003');
      });

      it('explains its status as the request the offer is based on', async () => {
        const wrapper = await mountWith(request());

        const status = wrapper.find('[data-testid="quote-meta-status"]').text();
        expect(status).toContain(
          'portal.quotations.revisions.request_status_info',
        );
        expect(status).not.toContain('status_info_revised');
      });

      it('marks its prices as estimates', async () => {
        const wrapper = await mountWith(request());

        expect(wrapper.find('[data-testid="estimate-badge"]').exists()).toBe(
          true,
        );
      });

      it.each([true, false])(
        'offers no answer and no order (requires confirmation: %s)',
        async (requiresConfirmation) => {
          const wrapper = await mountWith(request({ requiresConfirmation }));

          for (const id of [
            'accept-btn',
            'decline-btn',
            'quote-withdraw',
            'quote-place-order',
          ]) {
            expect(wrapper.find(`[data-testid="${id}"]`).exists()).toBe(false);
          }
        },
      );

      it('reads the same without numbers to show', async () => {
        const wrapper = await mountWith(unnumbered({ id: 'q-000' }));

        const notice = wrapper.find('[data-testid="quote-superseded"]');
        expect(notice.text()).toContain(
          'portal.quotations.revisions.request_title',
        );
      });
    });

    describe('a replaced -00 the seller started', () => {
      // The seller sent -00, so it is an offer, not a request.
      const sellerStarted: QuoteVersion[] = [
        { ...chain[0]!, quotationId: 'q-001', quoteNumber: '2611-2-1067-01' },
        {
          quotationId: 'q-000',
          quotationNumber: '2611-2-1067-00',
          quoteNumber: '2611-2-1067-00',
          status: 'revised',
          validFrom: '2026-11-17T10:00:00Z',
        },
      ];
      const offer = () =>
        makeQuote({
          id: 'q-000',
          quoteNumber: '2611-2-1067-00',
          status: 'revised',
          versions: sellerStarted,
        });

      it('reads as a replaced quotation, not as a request', async () => {
        tSpy.mockClear();
        const wrapper = await mountWith(offer());

        expect(wrapper.find('[data-testid="quote-kind"]').text()).toBe(
          'portal.quotations.kind_quotation · 2611-2-1067-00',
        );
        expect(tSpy).toHaveBeenCalledWith(
          'portal.quotations.revisions.superseded_title',
          { name: '2611-2-1067-00' },
        );
        expect(
          wrapper.find('[data-testid="quote-superseded"]').text(),
        ).not.toContain('request_title');
        expect(wrapper.find('[data-testid="estimate-badge"]').exists()).toBe(
          false,
        );
      });
    });

    describe('the estimate badge', () => {
      it.each<[QuoteStatus, boolean]>([
        ['requested', true],
        ['pending', false],
        ['accepted', false],
      ])('a %s quotation: %s', async (status, shown) => {
        const wrapper = await mountWith(makeQuote({ status }));

        expect(wrapper.find('[data-testid="estimate-badge"]').exists()).toBe(
          shown,
        );
      });

      it('is not on a replaced offer', async () => {
        const wrapper = await mountWith(replaced());

        expect(wrapper.find('[data-testid="estimate-badge"]').exists()).toBe(
          false,
        );
      });
    });

    it('leaves an unanswered request as it is: no notice, its own status text', async () => {
      const wrapper = await mountWith(
        makeQuote({
          id: 'q-000',
          status: 'requested',
          versions: [{ ...chain[3]!, status: 'requested' }],
        }),
      );

      expect(wrapper.find('[data-testid="quote-superseded"]').exists()).toBe(
        false,
      );
      expect(
        wrapper.find('[data-testid="quote-meta-status"]').text(),
      ).toContain('portal.quotations.status_info_requested');
    });

    it.each<QuoteStatus>(['pending', 'canceled'])(
      'shows no notice on a %s version',
      async (status) => {
        const wrapper = await mountWith(replaced({ id: 'q-003', status }));

        expect(wrapper.find('[data-testid="quote-superseded"]').exists()).toBe(
          false,
        );
      },
    );

    describe('the picker', () => {
      it('sits in the toolbar before the thread with every version', async () => {
        const wrapper = await mountWith(replaced());

        const toolbar = wrapper.find('[data-testid="quote-toolbar"]');
        const picker = toolbar.find('[data-testid="quote-versions-stub"]');
        expect(picker.attributes('data-count')).toBe('4');
        expect(picker.attributes('data-current')).toBe('q-001');
        expect(picker.attributes('data-request-sent')).toBe(
          '2026-11-16T08:55:22Z',
        );
        const thread = toolbar.find('[data-testid="quote-thread-stub"]');
        expect(
          picker.element.compareDocumentPosition(thread.element) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
      });

      it('opens the picked version on its own page', async () => {
        mockNavigateTo.mockClear();
        const wrapper = await mountWith(replaced());

        await wrapper
          .find('[data-testid="quote-versions-stub"]')
          .trigger('click');

        expect(mockNavigateTo).toHaveBeenCalledWith(
          '/se/en/portal/quotations/q-000',
        );
      });

      it.each([
        ['one version', single],
        ['no versions', []],
      ])('is not there with %s', async (_label, versions) => {
        const wrapper = await mountWith(pending({ versions }));

        expect(
          wrapper.find('[data-testid="quote-versions-stub"]').exists(),
        ).toBe(false);
      });
    });

    it('keeps the kind line as it is: the number names the version', async () => {
      const wrapper = await mountWith(
        replaced({
          id: 'q-003',
          status: 'pending',
          quoteNumber: '2611-2-1066-03',
        }),
      );

      expect(wrapper.find('[data-testid="quote-kind"]').text()).toBe(
        'portal.quotations.kind_quotation · 2611-2-1066-03',
      );
    });

    it('adds no details row for the version', async () => {
      const wrapper = await mountWith(replaced());

      expect(metaKeys(wrapper)).not.toContain('version');
    });
  });

  describe('store seeding', () => {
    it('seeds the quotes store currentQuote from the fetch result', async () => {
      const quote = makeQuote({ id: 'q-001' });
      await mountWith(quote);

      expect(mockStoreCurrentQuote.value).toEqual(quote);
    });
  });
});
