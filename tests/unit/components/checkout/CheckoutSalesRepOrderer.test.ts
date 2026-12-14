// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { ref } from 'vue';
import type { SalesRepProfile } from '../../../../shared/types/sales-rep';
import type { CompanyBuyer } from '../../../../shared/types/company';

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
  Label: { template: '<label><slot /></label>' },
  Select: {
    template:
      '<div data-testid="select" :data-value="modelValue" :data-disabled="String(disabled)"><slot /></div>',
    props: ['modelValue', 'disabled'],
    emits: ['update:modelValue'],
  },
  SelectTrigger: {
    template: '<div :data-testid="$attrs[\'data-testid\']"><slot /></div>',
  },
  SelectValue: {
    template: '<span data-testid="select-value"><slot /></span>',
  },
  SelectContent: { template: '<div><slot /></div>' },
  SelectItem: {
    template:
      '<div data-testid="select-item" :data-value="value"><slot /></div>',
    props: ['value'],
  },
};

function buyer(overrides: Partial<CompanyBuyer>): CompanyBuyer {
  return {
    id: 'anna@company.example',
    internalId: '11',
    firstName: 'Anna',
    lastName: 'Andersson',
    phone: null,
    companyId: '2',
    active: true,
    restrictToDedicatedPriceLists: false,
    ...overrides,
  };
}

const BUYERS = [
  buyer({}),
  buyer({ id: 'old@company.example', firstName: 'Olle', active: false }),
  buyer({ id: 'noname@company.example', firstName: null, lastName: null }),
];

function mountOrderer(props: Record<string, unknown> = {}) {
  return mount(CheckoutSalesRepOrderer, {
    props: { rep: REP, buyers: BUYERS, ...props },
    global: { stubs },
  });
}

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
    const wrapper = mountOrderer();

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

  describe('contact person', () => {
    it("offers no contact first, then the company's active buyers", () => {
      const items = mountOrderer().findAll('[data-testid="select-item"]');

      expect(items.map((i) => [i.attributes('data-value'), i.text()])).toEqual([
        ['none', 'sales_rep.checkout.contact_none'],
        ['anna@company.example', 'Anna Andersson'],
        ['noname@company.example', 'noname@company.example'],
      ]);
    });

    it('starts on no contact', () => {
      expect(
        mountOrderer().find('[data-testid="select"]').attributes('data-value'),
      ).toBe('none');
    });

    it.each([
      [undefined, 'sales_rep.checkout.contact_none'],
      ['anna@company.example', 'Anna Andersson'],
      ['noname@company.example', 'noname@company.example'],
    ])('names the choice %s in the field itself', (contactId, label) => {
      expect(
        mountOrderer({ contactId }).find('[data-testid="select-value"]').text(),
      ).toBe(label);
    });

    it('shows the chosen contact', () => {
      expect(
        mountOrderer({ contactId: 'anna@company.example' })
          .find('[data-testid="select"]')
          .attributes('data-value'),
      ).toBe('anna@company.example');
    });

    it("emits the chosen buyer's id, and empty for no contact", async () => {
      const wrapper = mountOrderer({ contactId: 'anna@company.example' });
      const select = wrapper.findComponent(stubs.Select);

      select.vm.$emit('update:modelValue', 'noname@company.example');
      select.vm.$emit('update:modelValue', 'none');

      expect(wrapper.emitted('update:contactId')).toEqual([
        ['noname@company.example'],
        [''],
      ]);
    });

    it("tells where the confirmation goes, with the rep's email", () => {
      expect(mountOrderer().text()).toContain(
        'sales_rep.checkout.contact_hint(rita@agent.example)',
      );
      expect(mountOrderer().text()).toContain('sales_rep.checkout.contact');
    });

    it('is locked while the order is placed', () => {
      expect(
        mountOrderer({ disabled: true })
          .find('[data-testid="select"]')
          .attributes('data-disabled'),
      ).toBe('true');
    });
  });

  // The sender of a quotation request: the contact is required there.
  describe('as the sender of a quotation request', () => {
    const mountSender = (props: Record<string, unknown> = {}) =>
      mountOrderer({ kind: 'request', ...props });

    it('names the rep as the one sending the request', () => {
      const wrapper = mountSender();

      expect(wrapper.find('[data-testid="checkout-card-header"]').text()).toBe(
        'sales_rep.quote_request.sender_title',
      );
      const placedBy = wrapper.find(
        '[data-testid="checkout-sales-rep-placed-by"]',
      );
      expect(placedBy.findAll('p').map((p) => p.text())).toEqual([
        'sales_rep.quote_request.sent_by',
        'Rita Rep',
        'sales_rep.checkout.rep_at(Test Agent AB)',
        'rita@agent.example',
      ]);
    });

    it("offers only the company's active buyers, with no 'no contact' choice", () => {
      const items = mountSender().findAll('[data-testid="select-item"]');

      expect(items.map((i) => [i.attributes('data-value'), i.text()])).toEqual([
        ['anna@company.example', 'Anna Andersson'],
        ['noname@company.example', 'noname@company.example'],
      ]);
    });

    it('asks for a contact before one is chosen', () => {
      const wrapper = mountSender();

      expect(wrapper.find('[data-testid="select-value"]').text()).toBe(
        'sales_rep.quote_request.contact_placeholder',
      );
      expect(
        wrapper.find('[data-testid="select"]').attributes('data-value'),
      ).toBeUndefined();
    });

    it('names the chosen contact in the field', () => {
      expect(
        mountSender({ contactId: 'anna@company.example' })
          .find('[data-testid="select-value"]')
          .text(),
      ).toBe('Anna Andersson');
    });

    it("emits the chosen buyer's id", async () => {
      const wrapper = mountSender();

      wrapper
        .findComponent(stubs.Select)
        .vm.$emit('update:modelValue', 'anna@company.example');

      expect(wrapper.emitted('update:contactId')).toEqual([
        ['anna@company.example'],
      ]);
    });

    it("tells where the answer goes, with the rep's email, and nothing about no contact", () => {
      const text = mountSender().text();

      expect(text).toContain(
        'sales_rep.quote_request.contact_hint(rita@agent.example)',
      );
      expect(text).not.toContain('sales_rep.checkout.contact_hint');
    });

    it('shows the error it is given under the field, and none without one', () => {
      expect(
        mountSender({ error: 'Choose one' })
          .find('[data-testid="checkout-sales-rep-contact-error"]')
          .text(),
      ).toBe('Choose one');
      expect(
        mountSender()
          .find('[data-testid="checkout-sales-rep-contact-error"]')
          .exists(),
      ).toBe(false);
    });

    it('says why it cannot be sent when the company has no active buyer', () => {
      const wrapper = mountSender({
        buyers: [buyer({ active: false })],
      });

      expect(wrapper.find('[data-testid="select"]').exists()).toBe(false);
      expect(
        wrapper.find('[data-testid="checkout-sales-rep-no-buyers"]').text(),
      ).toBe('sales_rep.quote_request.no_buyers(Acme AB)');
      expect(wrapper.text()).not.toContain(
        'sales_rep.quote_request.contact_hint',
      );
    });
  });
});
