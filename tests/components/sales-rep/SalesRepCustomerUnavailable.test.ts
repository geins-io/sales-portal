import { describe, it, expect, vi } from 'vitest';
import { mountComponent } from '../../utils/component';
import SalesRepCustomerUnavailable from '../../../app/components/sales-rep/SalesRepCustomerUnavailable.vue';

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

describe('SalesRepCustomerUnavailable', () => {
  it("says the company is not one of the rep's, and nothing about it", () => {
    const wrapper = mountComponent(SalesRepCustomerUnavailable);

    expect(wrapper.find('h1').text()).toBe('sales_rep.unavailable.title');
    expect(wrapper.text()).toContain('sales_rep.unavailable.text');
  });

  it('leads back to the picker', () => {
    const wrapper = mountComponent(SalesRepCustomerUnavailable);

    const back = wrapper.find('a');
    expect(back.attributes('href')).toBe('/se/en/sales-rep/choose-customer');
    expect(back.text()).toBe('sales_rep.choose_customer.title');
  });
});
