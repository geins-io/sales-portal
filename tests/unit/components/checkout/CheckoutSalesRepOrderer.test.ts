// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { ref } from 'vue';
import type { SalesRepProfile } from '../../../../shared/types/sales-rep';

// Params shown after the key, so the test sees what reached each text.
const t = (key: string, params?: Record<string, unknown>) =>
  params ? `${key}(${Object.values(params).join(',')})` : key;

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t, locale: ref('sv') }),
}));

const stubs = {
  Card: { template: '<div><slot /></div>' },
  CardContent: { template: '<div><slot /></div>' },
  CheckoutCardHeader: {
    template: '<h2 data-testid="checkout-card-header">{{ title }}</h2>',
    props: ['icon', 'title'],
  },
};

const { default: CheckoutSalesRepOrderer } =
  await import('../../../../app/components/checkout/CheckoutSalesRepOrderer.vue');

const REP: SalesRepProfile = {
  id: 'rep-2',
  name: 'Rita Rep',
  email: 'rita@agent.example',
  organization: { id: 'org-2', name: 'Test Agent AB', type: 'AGENT' },
  buysForOwnCompany: false,
  sessionCompany: { id: 'c1', name: 'Acme AB', customerNumber: '888888' },
};

describe('CheckoutSalesRepOrderer', () => {
  it('names the rep as the one placing the order', () => {
    const wrapper = mount(CheckoutSalesRepOrderer, {
      props: { rep: REP },
      global: { stubs },
    });

    expect(wrapper.find('[data-testid="checkout-card-header"]').text()).toBe(
      'sales_rep.checkout.orderer_title',
    );
    const placedBy = wrapper.find(
      '[data-testid="checkout-sales-rep-placed-by"]',
    );
    expect(placedBy.findAll('p').map((p) => p.text())).toEqual([
      'sales_rep.checkout.placed_by',
      'Rita Rep',
      'sales_rep.checkout.rep_at(Test Agent AB)',
      'rita@agent.example',
    ]);
  });
});
