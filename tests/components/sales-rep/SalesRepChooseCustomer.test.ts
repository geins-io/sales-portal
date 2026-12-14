import { describe, it, expect, vi, beforeEach } from 'vitest';
import { nextTick, ref } from 'vue';
import { flushPromises } from '@vue/test-utils';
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

const mockHandOverOwn = vi.fn();
vi.mock('~/utils/sales-rep-hand-over', () => ({
  handOverToOwnCompany: (...args: unknown[]) => mockHandOverOwn(...args),
}));

const mockUseFetch = vi.fn(() => ({
  data: ref({ id: '4', name: 'Testkund Norr AB' }),
}));
vi.mock('#app/composables/fetch', () => ({
  useFetch: (...args: unknown[]) => mockUseFetch(...(args as [])),
}));
vi.stubGlobal('useFetch', mockUseFetch);

const PickerStub = {
  name: 'SalesRepCustomerPicker',
  props: ['openingSingle'],
  emits: ['update:openingSingle'],
  template: '<div data-testid="picker-stub" />',
};
const stubs = { SalesRepCustomerPicker: PickerStub };

type Wrapper = ReturnType<typeof mountComponent>;

/** The picker found more than one company to choose from, so it shows. */
async function giveWay(wrapper: Wrapper) {
  wrapper.findComponent(PickerStub).vm.$emit('update:openingSingle', false);
  await nextTick();
}

const loading = (wrapper: Wrapper) =>
  wrapper.find('[data-testid="sales-rep-choose-customer-loading"]');

const REP = {
  id: '2',
  name: 'Test Rep',
  email: 'rep@example.com',
  organization: { id: '2', name: 'Test Agent AB', type: 'AGENT' },
  buysForOwnCompany: false,
  sessionCompany: null,
};

describe('SalesRepChooseCustomer', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mockLogout.mockReset();
    mockReloadNuxtApp.mockReset();
    mockHandOverOwn.mockReset().mockResolvedValue('handed-over');
  });

  it('says who is signed in, for which organisation', async () => {
    useAuthStore().salesRep = REP;

    const wrapper = mountComponent(SalesRepChooseCustomer, {
      global: { stubs },
    });
    await giveWay(wrapper);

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

  describe('at sign-in, while a single company may be opened', () => {
    it('only says it is loading, with the picker asked to open it', () => {
      useAuthStore().salesRep = REP;
      const wrapper = mountComponent(SalesRepChooseCustomer, {
        global: { stubs },
      });

      expect(loading(wrapper).attributes('role')).toBe('status');
      expect(loading(wrapper).text()).toBe('common.loading');
      expect(wrapper.find('h1').exists()).toBe(false);
      expect(wrapper.text()).not.toContain('Test Rep');
      const picker = wrapper.findComponent(PickerStub);
      expect(picker.exists()).toBe(true);
      expect(picker.props('openingSingle')).toBe(true);
    });

    it('keeps the way out', async () => {
      useAuthStore().salesRep = REP;
      const wrapper = mountComponent(SalesRepChooseCustomer, {
        global: { stubs },
      });

      await wrapper.find('[data-testid="sales-rep-sign-out"]').trigger('click');

      expect(mockLogout).toHaveBeenCalledTimes(1);
    });

    it('shows the heading once the picker gives way', async () => {
      useAuthStore().salesRep = REP;
      const wrapper = mountComponent(SalesRepChooseCustomer, {
        global: { stubs },
      });

      await giveWay(wrapper);

      expect(loading(wrapper).exists()).toBe(false);
      expect(wrapper.find('h1').text()).toBe('sales_rep.choose_customer.title');
      expect(wrapper.findComponent(PickerStub).props('openingSingle')).toBe(
        false,
      );
    });
  });

  it('opens no single company for a rep already working for it: they came to switch', () => {
    useAuthStore().salesRep = {
      ...REP,
      sessionCompany: {
        id: '3',
        name: 'Example Industri AB',
        customerNumber: '777777',
      },
    };
    const wrapper = mountComponent(SalesRepChooseCustomer, {
      global: { stubs },
    });

    expect(wrapper.findComponent(PickerStub).props('openingSingle')).toBe(
      false,
    );
    expect(loading(wrapper).exists()).toBe(false);
  });

  it('opens no single company for a rep who has to read why it is here', () => {
    const store = useAuthStore();
    store.salesRep = REP;
    store.salesRepLost = { companyId: '3', name: 'Example Industri AB' };
    const wrapper = mountComponent(SalesRepChooseCustomer, {
      global: { stubs },
    });

    expect(wrapper.findComponent(PickerStub).props('openingSingle')).toBe(
      false,
    );
    expect(loading(wrapper).exists()).toBe(false);
  });

  it('shows no picker when the rep details could not be loaded', () => {
    useAuthStore().salesRepUnavailable = true;
    const wrapper = mountComponent(SalesRepChooseCustomer, {
      global: { stubs },
    });

    expect(wrapper.findComponent(PickerStub).exists()).toBe(false);
  });

  describe('a rep whose access ended', () => {
    it('says the rep account is not active, with sign-out only', async () => {
      const store = useAuthStore();
      store.salesRep = REP;
      store.salesRepInactive = true;
      const wrapper = mountComponent(SalesRepChooseCustomer, {
        global: { stubs },
      });

      const card = wrapper.find('[data-testid="sales-rep-inactive"]');
      expect(card.find('h1').text()).toBe('sales_rep.inactive.title');
      expect(card.text()).toContain('sales_rep.inactive.text');
      expect(wrapper.findComponent(PickerStub).exists()).toBe(false);

      await card.find('[data-testid="sales-rep-sign-out"]').trigger('click');
      expect(card.find('[data-testid="sales-rep-sign-out"]').text()).toBe(
        'sales_rep.inactive.sign_out',
      );
      expect(mockLogout).toHaveBeenCalledTimes(1);
    });

    it('says which customer could not be opened, above the picker', () => {
      const store = useAuthStore();
      store.salesRep = REP;
      store.salesRepRefusal = 'SALES_REP_SESSION_UNAVAILABLE';
      store.salesRepRefusedCompany = {
        companyId: '3',
        name: 'Example Industri AB',
      };
      const wrapper = mountComponent(SalesRepChooseCustomer, {
        global: { stubs },
      });

      const notice = wrapper.find(
        '[data-testid="sales-rep-session-unavailable"]',
      );
      expect(notice.attributes('role')).toBe('alert');
      expect(notice.text()).toBe(
        'sales_rep.session.unavailable Example Industri AB',
      );
      expect(wrapper.findComponent(PickerStub).exists()).toBe(true);
    });

    it('says it without a name when the name is not known', () => {
      const store = useAuthStore();
      store.salesRep = REP;
      store.salesRepRefusal = 'SALES_REP_SESSION_UNAVAILABLE';
      const wrapper = mountComponent(SalesRepChooseCustomer, {
        global: { stubs },
      });

      expect(
        wrapper.find('[data-testid="sales-rep-session-unavailable"]').text(),
      ).toBe('sales_rep.session.unavailable_unnamed');
    });

    it('shows no notice to a rep with nothing refused', () => {
      useAuthStore().salesRep = REP;
      const wrapper = mountComponent(SalesRepChooseCustomer, {
        global: { stubs },
      });

      expect(
        wrapper.find('[data-testid="sales-rep-session-unavailable"]').exists(),
      ).toBe(false);
      expect(wrapper.find('[data-testid="sales-rep-inactive"]').exists()).toBe(
        false,
      );
    });
  });

  describe('a rep who also buys for its own company', () => {
    const REP_I = { ...REP, buysForOwnCompany: true };

    it('asks where to work, not which customer to work for', () => {
      const store = useAuthStore();
      store.salesRep = REP_I;
      store.salesRepChoosing = true;
      const wrapper = mountComponent(SalesRepChooseCustomer, {
        global: { stubs },
      });

      expect(wrapper.find('h1').text()).toBe(
        'sales_rep.choose_customer.title_both',
      );
      expect(wrapper.text()).toContain(
        'sales_rep.choose_customer.signed_in_as_both Test Rep | Test Agent AB',
      );
      expect(wrapper.findComponent(PickerStub).exists()).toBe(true);
    });

    it('shows the picker at once: there are always two places to work', () => {
      useAuthStore().salesRep = REP_I;
      const wrapper = mountComponent(SalesRepChooseCustomer, {
        global: { stubs },
      });

      expect(loading(wrapper).exists()).toBe(false);
      expect(wrapper.find('h1').exists()).toBe(true);
      expect(wrapper.findComponent(PickerStub).props('openingSingle')).toBe(
        false,
      );
    });

    it('keeps the ordinary heading for a rep who buys for no company', async () => {
      useAuthStore().salesRep = REP;
      const wrapper = mountComponent(SalesRepChooseCustomer, {
        global: { stubs },
      });
      await giveWay(wrapper);

      expect(wrapper.find('h1').text()).toBe('sales_rep.choose_customer.title');
    });

    describe('whose rep account is not active', () => {
      function mountInactive(rep = REP_I) {
        const store = useAuthStore();
        store.salesRep = rep;
        store.salesRepInactive = true;
        return mountComponent(SalesRepChooseCustomer, { global: { stubs } });
      }

      it('offers the own company under the message, to go on as a buyer', async () => {
        const wrapper = mountInactive();
        await flushPromises();

        const card = wrapper.find('[data-testid="sales-rep-inactive"]');
        expect(card.text()).toContain('sales_rep.inactive.text');
        const own = card.find('[data-testid="sales-rep-pick-own"]');
        expect(own.text()).toContain('Testkund Norr AB');
        expect(wrapper.findComponent(PickerStub).exists()).toBe(false);

        await own.trigger('click');
        expect(mockHandOverOwn).toHaveBeenCalledTimes(1);
      });

      it('says the own company could not be opened', async () => {
        mockHandOverOwn.mockResolvedValue('failed');
        const wrapper = mountInactive();
        await flushPromises();

        await wrapper
          .find('[data-testid="sales-rep-pick-own"]')
          .trigger('click');
        await flushPromises();

        expect(
          wrapper.find('[data-testid="sales-rep-picker-open-failed"]').exists(),
        ).toBe(true);
      });

      it('offers no own company to a rep who buys for none', () => {
        const wrapper = mountInactive(REP);

        expect(
          wrapper.find('[data-testid="sales-rep-pick-own"]').exists(),
        ).toBe(false);
      });
    });
  });
});
