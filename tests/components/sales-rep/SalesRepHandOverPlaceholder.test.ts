import { describe, it, expect, vi } from 'vitest';
import { mountComponent } from '../../utils/component';
import SalesRepHandOverPlaceholder from '../../../app/components/sales-rep/SalesRepHandOverPlaceholder.vue';

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${Object.values(params).join(' | ')}` : key,
  }),
}));

const COMPANY = {
  id: '3',
  name: 'Example Industri AB',
  customerNumber: '777777',
  district: { id: '1', name: 'Test district' },
  access: 'BOTH' as const,
};

describe('SalesRepHandOverPlaceholder', () => {
  it('names the chosen company and says working for it is not there yet', () => {
    const wrapper = mountComponent(SalesRepHandOverPlaceholder, {
      props: { company: COMPANY },
    });

    expect(wrapper.text()).toContain('Example Industri AB');
    expect(wrapper.text()).toContain('sales_rep.customer_number 777777');
    expect(wrapper.text()).toContain('sales_rep.hand_over.text');
  });

  it('leaves out a customer number the company does not have', () => {
    const wrapper = mountComponent(SalesRepHandOverPlaceholder, {
      props: { company: { ...COMPANY, customerNumber: null } },
    });

    expect(wrapper.text()).not.toContain('sales_rep.customer_number');
  });

  it('goes back to choosing', async () => {
    const wrapper = mountComponent(SalesRepHandOverPlaceholder, {
      props: { company: COMPANY },
    });

    await wrapper
      .find('[data-testid="sales-rep-choose-other"]')
      .trigger('click');

    expect(wrapper.text()).toContain('sales_rep.hand_over.choose_other');
    expect(wrapper.emitted('back')).toHaveLength(1);
  });
});
