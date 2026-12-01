import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ref, type Ref } from 'vue';
import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { SalesRepCompany } from '#shared/types/sales-rep';
import { mountComponent } from '../../utils/component';
import { useAuthStore } from '../../../app/stores/auth';
import SalesRepOpenCustomer from '../../../app/components/sales-rep/SalesRepOpenCustomer.vue';

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

const mockHandOver = vi.fn();
vi.mock('~/utils/sales-rep-hand-over', () => ({
  handOverToCustomer: (...args: unknown[]) => mockHandOver(...args),
}));

const mockNavigateTo = vi.fn();
let mockQuery: Record<string, unknown> = {};
vi.mock('#app/composables/router', () => ({
  useRoute: () => ({ query: mockQuery }),
  navigateTo: (...args: unknown[]) => mockNavigateTo(...args),
}));

let data: Ref<{ company: SalesRepCompany } | null>;
let error: Ref<{ statusCode?: number } | null>;
let status: Ref<string>;
const refresh = vi.fn();
let fetchedUrl: string | (() => string);
let fetchOptions: { immediate?: boolean; server?: boolean };
const mockUseFetch = vi.fn(
  (url: string | (() => string), options: { immediate?: boolean }) => {
    fetchedUrl = url;
    fetchOptions = options;
    return { data, error, status, refresh };
  },
);
vi.mock('#app/composables/fetch', () => ({
  useFetch: (...args: unknown[]) =>
    mockUseFetch(...(args as [string, { immediate?: boolean }])),
}));
vi.stubGlobal('useFetch', mockUseFetch);

const REP = {
  id: '2',
  name: 'Test Rep',
  email: 'rep@example.com',
  organization: { id: '2', name: 'Test Agent AB', type: 'AGENT' },
  buysForOwnCompany: false,
};
const COMPANY: SalesRepCompany = {
  id: '3',
  name: 'Example Industri AB',
  customerNumber: '777777',
  district: null,
  access: 'BOTH',
};

const stubs = {
  SalesRepCustomerUnavailable: {
    template: '<div data-testid="unavailable-stub" />',
  },
  SalesRepHandOverPlaceholder: {
    name: 'SalesRepHandOverPlaceholder',
    props: ['company'],
    emits: ['back'],
    template: '<div data-testid="placeholder-stub">{{ company.name }}</div>',
  },
};

function urlAsked(): string {
  return typeof fetchedUrl === 'function' ? fetchedUrl() : fetchedUrl;
}

async function mountOpen() {
  const wrapper = mountComponent(SalesRepOpenCustomer, { global: { stubs } });
  await flushPromises();
  return wrapper;
}

describe('SalesRepOpenCustomer', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useAuthStore().salesRep = REP;
    localStorage.clear();
    data = ref(null);
    error = ref(null);
    status = ref('pending');
    refresh.mockReset();
    mockQuery = { company: '3' };
    mockHandOver.mockReset().mockResolvedValue(false);
    mockNavigateTo.mockReset();
  });

  it("asks the API whether the company is the rep's", async () => {
    mockQuery = { company: 'a/b' };
    await mountOpen();

    expect(urlAsked()).toBe('/api/sales-rep/companies/a%2Fb');
    expect(fetchOptions.immediate).toBe(true);
    expect(fetchOptions.server).toBe(false);
  });

  it('says it is opening while it asks', async () => {
    const wrapper = await mountOpen();

    expect(wrapper.text()).toContain('sales_rep.open.opening');
    expect(mockHandOver).not.toHaveBeenCalled();
  });

  it('hands over a company the API answers, with a safe link target', async () => {
    mockQuery = { company: '3', to: '/se/sv/portal/quotations' };
    data.value = { company: COMPANY };
    status.value = 'success';
    const wrapper = await mountOpen();

    expect(mockHandOver).toHaveBeenCalledWith(
      COMPANY,
      '/se/sv/portal/quotations',
    );
    expect(JSON.parse(localStorage.getItem('sales-rep-recent:2')!)).toEqual([
      '3',
    ]);
    expect(wrapper.find('[data-testid="placeholder-stub"]').text()).toBe(
      'Example Industri AB',
    );
  });

  it('drops a link target that leaves the store', async () => {
    mockQuery = { company: '3', to: 'https://evil.example/' };
    data.value = { company: COMPANY };
    status.value = 'success';
    await mountOpen();

    expect(mockHandOver).toHaveBeenCalledWith(COMPANY, undefined);
  });

  it('shows no placeholder once the hand-over took the rep on', async () => {
    mockHandOver.mockResolvedValue(true);
    data.value = { company: COMPANY };
    status.value = 'success';
    const wrapper = await mountOpen();

    expect(wrapper.find('[data-testid="placeholder-stub"]').exists()).toBe(
      false,
    );
  });

  it("says the company is not one of the rep's on a 404", async () => {
    error.value = { statusCode: 404 };
    status.value = 'error';
    const wrapper = await mountOpen();

    expect(wrapper.find('[data-testid="unavailable-stub"]').exists()).toBe(
      true,
    );
    expect(wrapper.text()).not.toContain('Example Industri AB');
    expect(mockHandOver).not.toHaveBeenCalled();
  });

  it('says the same for a link without a company, asking nothing', async () => {
    mockQuery = {};
    const wrapper = await mountOpen();

    expect(fetchOptions.immediate).toBe(false);
    expect(wrapper.find('[data-testid="unavailable-stub"]').exists()).toBe(
      true,
    );
  });

  it('offers to try again when the API failed otherwise', async () => {
    error.value = { statusCode: 502 };
    status.value = 'error';
    const wrapper = await mountOpen();

    expect(wrapper.find('[data-testid="unavailable-stub"]').exists()).toBe(
      false,
    );
    const failed = wrapper.find('[data-testid="sales-rep-open-failed"]');
    expect(failed.text()).toContain('sales_rep.customers.load_failed');
    await failed.find('button').trigger('click');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('goes to the picker from the placeholder', async () => {
    data.value = { company: COMPANY };
    status.value = 'success';
    const wrapper = await mountOpen();

    await wrapper
      .findComponent({ name: 'SalesRepHandOverPlaceholder' })
      .vm.$emit('back');

    expect(mockNavigateTo).toHaveBeenCalledWith(
      '/se/en/sales-rep/choose-customer',
    );
  });
});
