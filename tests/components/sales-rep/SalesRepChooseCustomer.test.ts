import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { mountComponent } from '../../utils/component';
import { useAuthStore } from '../../../app/stores/auth';
import SalesRepChooseCustomer from '../../../app/components/sales-rep/SalesRepChooseCustomer.vue';

const mockLogout = vi.fn();
vi.mock('~/composables/useLogout', () => ({
  useLogout: () => ({ logout: mockLogout }),
}));

// The shared passthrough `t` only fills placeholders the key itself carries.
vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${Object.values(params).join(' | ')}` : key,
  }),
}));

const mockReloadNuxtApp = vi.fn();
vi.mock('#app/composables/chunk', () => ({
  reloadNuxtApp: (...args: unknown[]) => mockReloadNuxtApp(...args),
}));

const PickerStub = {
  name: 'SalesRepCustomerPicker',
  props: ['autoOpenSingle'],
  emits: ['chosen'],
  template: '<div data-testid="picker-stub" />',
};
const PlaceholderStub = {
  name: 'SalesRepHandOverPlaceholder',
  props: ['company'],
  emits: ['back'],
  template: '<div data-testid="placeholder-stub">{{ company.name }}</div>',
};
const stubs = {
  SalesRepCustomerPicker: PickerStub,
  SalesRepHandOverPlaceholder: PlaceholderStub,
};

const COMPANY = {
  id: '3',
  name: 'Example Industri AB',
  customerNumber: '777777',
  district: null,
  access: 'BOTH',
};

const REP = {
  id: '2',
  name: 'Test Rep',
  email: 'rep@example.com',
  organization: { id: '2', name: 'Test Agent AB', type: 'AGENT' },
  buysForOwnCompany: false,
};

describe('SalesRepChooseCustomer', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mockLogout.mockReset();
    mockReloadNuxtApp.mockReset();
  });

  it('says who is signed in, for which organisation', () => {
    useAuthStore().salesRep = REP;

    const wrapper = mountComponent(SalesRepChooseCustomer, {
      global: { stubs },
    });

    expect(wrapper.find('h1').text()).toBe('sales_rep.choose_customer.title');
    expect(wrapper.text()).toContain('Test Rep');
    expect(wrapper.text()).toContain('Test Agent AB');
    expect(wrapper.find('[data-testid="sales-rep-unavailable"]').exists()).toBe(
      false,
    );
  });

  it('signs the rep out', async () => {
    useAuthStore().salesRep = REP;
    const wrapper = mountComponent(SalesRepChooseCustomer, {
      global: { stubs },
    });

    await wrapper.find('[data-testid="sales-rep-sign-out"]').trigger('click');

    expect(mockLogout).toHaveBeenCalledTimes(1);
  });

  it('says the rep details could not be loaded, and offers to try again', async () => {
    useAuthStore().salesRepUnavailable = true;
    const wrapper = mountComponent(SalesRepChooseCustomer, {
      global: { stubs },
    });

    expect(
      wrapper.find('[data-testid="sales-rep-unavailable"]').text(),
    ).toContain('sales_rep.choose_customer.unavailable_text');
    expect(wrapper.text()).not.toContain('Test Rep');

    await wrapper.find('[data-testid="sales-rep-retry"]').trigger('click');
    expect(mockReloadNuxtApp).toHaveBeenCalledTimes(1);
  });

  it('offers sign-out when the rep details could not be loaded', async () => {
    useAuthStore().salesRepUnavailable = true;
    const wrapper = mountComponent(SalesRepChooseCustomer, {
      global: { stubs },
    });

    await wrapper.find('[data-testid="sales-rep-sign-out"]').trigger('click');

    expect(mockLogout).toHaveBeenCalledTimes(1);
  });

  it('shows the picker, opening a single company straight away', () => {
    useAuthStore().salesRep = REP;
    const wrapper = mountComponent(SalesRepChooseCustomer, {
      global: { stubs },
    });

    const picker = wrapper.findComponent(PickerStub);
    expect(picker.exists()).toBe(true);
    expect(picker.props('autoOpenSingle')).toBe(true);
    expect(wrapper.find('[data-testid="placeholder-stub"]').exists()).toBe(
      false,
    );
  });

  it('shows the chosen company in place of the picker', async () => {
    useAuthStore().salesRep = REP;
    const wrapper = mountComponent(SalesRepChooseCustomer, {
      global: { stubs },
    });

    await wrapper.findComponent(PickerStub).vm.$emit('chosen', COMPANY);

    expect(wrapper.findComponent(PickerStub).exists()).toBe(false);
    expect(wrapper.findComponent(PlaceholderStub).props('company')).toEqual(
      COMPANY,
    );
  });

  it('goes back to the list, without opening a single company again', async () => {
    useAuthStore().salesRep = REP;
    const wrapper = mountComponent(SalesRepChooseCustomer, {
      global: { stubs },
    });
    await wrapper.findComponent(PickerStub).vm.$emit('chosen', COMPANY);

    await wrapper.findComponent(PlaceholderStub).vm.$emit('back');

    const picker = wrapper.findComponent(PickerStub);
    expect(picker.exists()).toBe(true);
    expect(picker.props('autoOpenSingle')).toBe(false);
  });

  it('shows no picker when the rep details could not be loaded', () => {
    useAuthStore().salesRepUnavailable = true;
    const wrapper = mountComponent(SalesRepChooseCustomer, {
      global: { stubs },
    });

    expect(wrapper.findComponent(PickerStub).exists()).toBe(false);
  });
});
