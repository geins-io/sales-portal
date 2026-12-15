import { describe, it, expect, vi, beforeEach, assert } from 'vitest';
import { ref, type Ref } from 'vue';
import { mountComponent } from '../../utils/component';
import { makeQuoteListItem as makeQuote } from '../../fixtures/quote';
import { useTenant } from '../../../app/composables/useTenant';
import SalesRepPortalOverview from '../../../app/components/sales-rep/SalesRepPortalOverview.vue';

// The features drive which sections show, so the real useFeatureAccess runs.
vi.unmock('../../../app/composables/useFeatureAccess');

interface FetchState {
  data: Ref<unknown>;
  pending: Ref<boolean>;
  error: Ref<Error | null>;
  refresh: ReturnType<typeof vi.fn>;
}
const reads = new Map<string, FetchState>();
function stateFor(url: string): FetchState {
  let state = reads.get(url);
  if (!state) {
    state = {
      data: ref(null),
      pending: ref(false),
      error: ref(null),
      refresh: vi.fn(),
    };
    reads.set(url, state);
  }
  return state;
}

const mockUseFetch = vi.fn((url: string, _opts?: unknown) => stateFor(url));
vi.mock('#app/composables/fetch', () => ({
  useFetch: (url: string, opts?: unknown) => mockUseFetch(url, opts),
}));
vi.stubGlobal('useFetch', mockUseFetch);

const optionsOf = (url: string) =>
  mockUseFetch.mock.calls.find(([called]) => called === url)?.[1];

function setFeatures(features: Record<string, { enabled: boolean }>) {
  const { tenant } = useTenant();
  const current = tenant.value;
  assert.isDefined(current);
  tenant.value = { ...current, features: { ...current.features, ...features } };
}

const stubs = {
  PortalOrdersTable: {
    template:
      '<div data-testid="portal-orders-table" :data-count="orders.length" :data-limit="limit"></div>',
    props: ['orders', 'limit'],
  },
  PortalQuoteSummaryTable: {
    template:
      '<div data-testid="portal-quote-summary-table" :data-ids="quotes.map((q) => q.id).join(\',\')"></div>',
    props: ['quotes'],
  },
};
const mountOverview = () =>
  mountComponent(SalesRepPortalOverview, { global: { stubs } });

const ORDERS = '/api/orders';
const QUOTES = '/api/quotes';

describe('SalesRepPortalOverview', () => {
  beforeEach(() => {
    mockUseFetch.mockClear();
    reads.clear();
    setFeatures({
      orderHistory: { enabled: true },
      quotes: { enabled: true },
    });
  });

  describe('the reads', () => {
    it("reads the rep's five newest orders as the Orders tab reads them", () => {
      mountOverview();

      expect(optionsOf(ORDERS)).toMatchObject({
        query: { take: 5 },
        immediate: true,
      });
    });

    it("reads the rep's five newest quotations of any status as the Quotations tab reads them", () => {
      mountOverview();

      expect(optionsOf(QUOTES)).toMatchObject({
        query: { tab: 'all', take: 5 },
        immediate: true,
      });
    });

    it("reads neither of the buyer's overviews", () => {
      mountOverview();

      const urls = mockUseFetch.mock.calls.map(([url]) => url);
      expect(urls).not.toContain('/api/orders/overview');
      expect(urls).not.toContain('/api/quotes/overview');
    });
  });

  describe('the orders', () => {
    it('has its heading and a link to every order', () => {
      stateFor(ORDERS).data.value = { orders: [{ id: 1 }], total: 1 };
      const section = mountOverview().find('[data-testid="sales-rep-orders"]');

      expect(section.find('h3').text()).toBe('portal.sales_rep.latest_orders');
      expect(section.find('a').attributes('href')).toBe('/se/en/portal/orders');
    });

    it('lists the orders read, at most five', () => {
      stateFor(ORDERS).data.value = {
        orders: [{ id: 1 }, { id: 2 }],
        total: 9,
      };
      const table = mountOverview().find('[data-testid="portal-orders-table"]');

      expect(table.attributes('data-count')).toBe('2');
      expect(table.attributes('data-limit')).toBe('5');
    });

    it('offers no link to every order when there is none', () => {
      stateFor(ORDERS).data.value = { orders: [], total: 0 };
      const section = mountOverview().find('[data-testid="sales-rep-orders"]');

      expect(section.find('a').exists()).toBe(false);
      expect(section.find('[data-testid="portal-orders-table"]').exists()).toBe(
        true,
      );
    });

    it('shows the error and a retry, not the table, when the read fails', async () => {
      stateFor(ORDERS).data.value = { orders: [{ id: 1 }], total: 1 };
      stateFor(ORDERS).error.value = new Error('boom');
      const wrapper = mountOverview();

      expect(wrapper.find('[data-testid="portal-orders-table"]').exists()).toBe(
        false,
      );
      expect(wrapper.text()).toContain('portal.orders.error_loading');
      await wrapper
        .find('[data-testid="sales-rep-orders-retry"]')
        .trigger('click');
      expect(stateFor(ORDERS).refresh).toHaveBeenCalled();
    });

    it('says it is loading while the read runs', () => {
      stateFor(ORDERS).pending.value = true;
      const section = mountOverview().find('[data-testid="sales-rep-orders"]');

      expect(section.text()).toContain('common.loading');
      expect(section.find('[data-testid="portal-orders-table"]').exists()).toBe(
        false,
      );
    });

    it('neither reads nor shows the orders when orderHistory is off', () => {
      setFeatures({ orderHistory: { enabled: false } });
      const wrapper = mountOverview();

      expect(optionsOf(ORDERS)).toMatchObject({ immediate: false });
      expect(wrapper.find('[data-testid="sales-rep-orders"]').exists()).toBe(
        false,
      );
    });
  });

  describe('the quotations', () => {
    it('has its heading and a link to every quotation', () => {
      stateFor(QUOTES).data.value = { quotes: [makeQuote()], total: 1 };
      const section = mountOverview().find(
        '[data-testid="sales-rep-quotations"]',
      );

      expect(section.find('h3').text()).toBe(
        'portal.sales_rep.latest_quotations',
      );
      expect(section.find('a').attributes('href')).toBe(
        '/se/en/portal/quotations',
      );
    });

    it('lists the quotations read, whatever their status', () => {
      stateFor(QUOTES).data.value = {
        quotes: [
          makeQuote({ id: 'q1', status: 'request_draft' }),
          makeQuote({ id: 'q2', status: 'requested' }),
          makeQuote({ id: 'q3', status: 'accepted' }),
        ],
        total: 3,
      };
      const table = mountOverview().find(
        '[data-testid="portal-quote-summary-table"]',
      );

      expect(table.attributes('data-ids')).toBe('q1,q2,q3');
    });

    it('says the rep has none, with no link, when there is none', () => {
      stateFor(QUOTES).data.value = { quotes: [], total: 0 };
      const section = mountOverview().find(
        '[data-testid="sales-rep-quotations"]',
      );

      expect(section.text()).toContain('portal.sales_rep.no_quotations');
      expect(section.find('a').exists()).toBe(false);
      expect(
        section.find('[data-testid="portal-quote-summary-table"]').exists(),
      ).toBe(false);
    });

    it('shows the error and a retry, not an empty list, when the read fails', async () => {
      stateFor(QUOTES).error.value = new Error('boom');
      const wrapper = mountOverview();
      const section = wrapper.find('[data-testid="sales-rep-quotations"]');

      expect(section.text()).toContain('portal.quotations.error_loading');
      expect(section.text()).not.toContain('portal.sales_rep.no_quotations');
      await wrapper
        .find('[data-testid="sales-rep-quotations-retry"]')
        .trigger('click');
      expect(stateFor(QUOTES).refresh).toHaveBeenCalled();
    });

    it('says it is loading while the read runs', () => {
      stateFor(QUOTES).pending.value = true;
      const section = mountOverview().find(
        '[data-testid="sales-rep-quotations"]',
      );

      expect(section.text()).toContain('common.loading');
      expect(section.text()).not.toContain('portal.sales_rep.no_quotations');
    });

    it('neither reads nor shows the quotations when quotes is off', () => {
      setFeatures({ quotes: { enabled: false } });
      const wrapper = mountOverview();

      expect(optionsOf(QUOTES)).toMatchObject({ immediate: false });
      expect(
        wrapper.find('[data-testid="sales-rep-quotations"]').exists(),
      ).toBe(false);
    });
  });
});
