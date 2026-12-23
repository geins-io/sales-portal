import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ref } from 'vue';
import type { SalesRepProfile } from '#shared/types/sales-rep';
import { mountComponent } from '../../utils/component';
import QuoteConfirmation from '../../../app/components/checkout/QuoteConfirmation.vue';
import { useAppStore } from '../../../app/stores/app';
import { useAuthStore } from '../../../app/stores/auth';

// Appends the values, so the number inside a sentence can be checked.
vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${Object.values(params).join(' ')}` : key,
    locale: ref('en'),
  }),
}));

const QUOTATION_PATH = '/se/en/portal/quotations/q-001';

function mountCard(props: {
  kind: 'request' | 'order' | 'placed' | 'sent';
  number: string;
  quoteNumber?: string;
  customer?: string;
  contact?: string;
}) {
  return mountComponent(QuoteConfirmation, {
    props: { quotationPath: QUOTATION_PATH, ...props },
  });
}

const find = (wrapper: ReturnType<typeof mountCard>, id: string) =>
  wrapper.find(`[data-testid="${id}"]`);

/** The top card of both thank-you pages in the quotation flow. */
describe('QuoteConfirmation', () => {
  beforeEach(() => {
    useAuthStore().salesRep = null;
    useAppStore().salesRepSwitchOpen = false;
  });

  describe('after a quote request', () => {
    const mountRequest = () =>
      mountCard({ kind: 'request', number: '2610-2-0007-00' });

    it('says the request was sent, with its number', () => {
      const wrapper = mountRequest();

      expect(find(wrapper, 'quote-thanks').attributes('data-kind')).toBe(
        'request',
      );
      expect(wrapper.find('h1').text()).toBe(
        'portal.quotations.confirm.request_title',
      );
      expect(wrapper.text()).toContain(
        'portal.quotations.confirm.request_body',
      );
      expect(find(wrapper, 'quote-thanks-number').text()).toBe(
        'portal.quotations.confirm.request_number: 2610-2-0007-00',
      );
    });

    it('shows no number box for a request without a number yet', () => {
      const wrapper = mountCard({ kind: 'request', number: '' });

      expect(find(wrapper, 'quote-thanks-number').exists()).toBe(false);
    });

    it('lists what happens next, in order', () => {
      const steps = find(mountRequest(), 'quote-thanks-next').findAll('li');

      expect(steps.map((step) => step.text())).toEqual([
        'portal.quotations.confirm.next_1',
        'portal.quotations.confirm.next_2',
        'portal.quotations.confirm.next_3',
      ]);
    });

    it('names no quotation an order came from', () => {
      expect(find(mountRequest(), 'quote-thanks-from').exists()).toBe(false);
    });

    it('says nothing about a rep to a buyer', () => {
      const wrapper = mountRequest();

      expect(find(wrapper, 'quote-thanks-sent-by').exists()).toBe(false);
      expect(find(wrapper, 'confirmation-continue-for').exists()).toBe(false);
      expect(find(wrapper, 'confirmation-switch-company').exists()).toBe(false);
    });

    it('leads to the request in the portal', () => {
      const cta = find(mountRequest(), 'quote-thanks-portal');

      expect(cta.attributes('href')).toBe(QUOTATION_PATH);
      expect(cta.text()).toBe('portal.quotations.confirm.view_request');
    });
  });

  describe('after a rep sent a request for a customer', () => {
    const ACME = { id: 'c1', name: 'Acme AB', customerNumber: '888888' };
    function signInRep(overrides: Partial<SalesRepProfile> = {}): void {
      useAuthStore().salesRep = {
        id: 'rep-2',
        name: 'Rita Rep',
        email: 'rita@agent.example',
        organization: { id: 'org-2', name: 'Test Agent AB', type: 'EXTERNAL' },
        buysForOwnCompany: false,
        sessionCompany: ACME,
        ...overrides,
      };
    }
    const mountRepRequest = (
      props: { customer?: string; contact?: string } = {},
    ) =>
      mountCard({
        kind: 'request',
        number: '2610-2-0007-00',
        customer: 'Acme Industri AB',
        contact: 'Kim Kontakt',
        ...props,
      });

    it('says who sent it for whom, and where the answer goes', () => {
      signInRep();

      expect(find(mountRepRequest(), 'quote-thanks-sent-by').text()).toBe(
        'sales_rep.request_sent.sent_by Rita Rep Test Agent AB Acme Industri AB ' +
          'sales_rep.request_sent.reply_to Kim Kontakt',
      );
    });

    it("names the session's company when the quotation has none", () => {
      signInRep();

      expect(
        find(mountRepRequest({ customer: '' }), 'quote-thanks-sent-by').text(),
      ).toContain(
        'sales_rep.request_sent.sent_by Rita Rep Test Agent AB Acme AB',
      );
    });

    it('says nothing about the answer without a contact', () => {
      signInRep();

      const line = find(
        mountRepRequest({ contact: '' }),
        'quote-thanks-sent-by',
      ).text();
      expect(line).toContain('sales_rep.request_sent.sent_by');
      expect(line).not.toContain('sales_rep.request_sent.reply_to');
    });

    it('lists no numbered steps', () => {
      signInRep();

      expect(find(mountRepRequest(), 'quote-thanks-next').exists()).toBe(false);
    });

    it('still leads to the request in the portal', () => {
      signInRep();

      const cta = find(mountRepRequest(), 'quote-thanks-portal');
      expect(cta.attributes('href')).toBe(QUOTATION_PATH);
      expect(cta.text()).toBe('portal.quotations.confirm.view_request');
    });

    it('goes on for the same customer, or to another, instead of shopping', async () => {
      signInRep();
      const wrapper = mountRepRequest();

      expect(find(wrapper, 'quote-thanks-continue').exists()).toBe(false);
      const go = find(wrapper, 'confirmation-continue-for');
      expect(go.text()).toBe('sales_rep.confirmation.continue_for Acme AB');
      expect(go.attributes('href')).toBe('/se/en/');

      const swap = find(wrapper, 'confirmation-switch-company');
      expect(swap.text()).toBe('sales_rep.banner.switch');
      await swap.trigger('click');
      expect(useAppStore().salesRepSwitchOpen).toBe(true);
    });

    it('shows a rep at its own company, who buys there, the buyer page', () => {
      signInRep({ buysForOwnCompany: true, sessionCompany: null });
      const wrapper = mountRepRequest();

      expect(find(wrapper, 'quote-thanks-sent-by').exists()).toBe(false);
      expect(find(wrapper, 'quote-thanks-next').exists()).toBe(true);
      expect(find(wrapper, 'quote-thanks-continue').exists()).toBe(true);
      expect(find(wrapper, 'confirmation-continue-for').exists()).toBe(false);
    });

    it('changes nothing on an order page', () => {
      signInRep();
      const wrapper = mountCard({
        kind: 'order',
        number: '1155',
        customer: 'Acme Industri AB',
        contact: 'Kim Kontakt',
      });

      expect(find(wrapper, 'quote-thanks-sent-by').exists()).toBe(false);
      expect(find(wrapper, 'quote-thanks-continue').exists()).toBe(true);
      expect(find(wrapper, 'confirmation-continue-for').exists()).toBe(false);
    });
  });

  describe('after an order from a quotation', () => {
    const mountOrder = () =>
      mountCard({
        kind: 'order',
        number: '1155',
        quoteNumber: '2610-2-0011-00',
      });

    it('says the order is confirmed, with the order number', () => {
      const wrapper = mountOrder();

      expect(find(wrapper, 'quote-thanks').attributes('data-kind')).toBe(
        'order',
      );
      expect(wrapper.find('h1').text()).toBe(
        'portal.quotations.confirm.order_title',
      );
      expect(wrapper.text()).toContain('portal.quotations.confirm.order_body');
      expect(find(wrapper, 'quote-thanks-number').text()).toBe(
        'portal.quotations.confirm.order_number: 1155',
      );
    });

    it('names the quotation the order came from', () => {
      expect(find(mountOrder(), 'quote-thanks-from').text()).toBe(
        'portal.quotations.confirm.from_quotation 2610-2-0011-00',
      );
    });

    it('lists no next steps', () => {
      expect(find(mountOrder(), 'quote-thanks-next').exists()).toBe(false);
    });

    it('leads to the quotation in the portal', () => {
      const cta = find(mountOrder(), 'quote-thanks-portal');

      expect(cta.attributes('href')).toBe(QUOTATION_PATH);
      expect(cta.text()).toBe('portal.quotations.confirm.view_quotation');
    });
  });

  // The external system places the order; its number comes later.
  describe('after an order placed by accepting the quotation', () => {
    const mountPlaced = () =>
      mountCard({ kind: 'placed', number: '', quoteNumber: '180' });

    it('thanks for the order and says where it will show, with no number', () => {
      const wrapper = mountPlaced();

      expect(find(wrapper, 'quote-thanks').attributes('data-kind')).toBe(
        'placed',
      );
      expect(wrapper.find('h1').text()).toBe(
        'portal.quotations.confirm.order_title',
      );
      expect(wrapper.text()).toContain('portal.quotations.confirm.placed_body');
      expect(wrapper.text()).not.toContain(
        'portal.quotations.confirm.order_body',
      );
      expect(find(wrapper, 'quote-thanks-number').exists()).toBe(false);
    });

    it('names the quotation the order came from', () => {
      expect(find(mountPlaced(), 'quote-thanks-from').text()).toBe(
        'portal.quotations.confirm.from_quotation 180',
      );
    });

    it('lists no next steps', () => {
      expect(find(mountPlaced(), 'quote-thanks-next').exists()).toBe(false);
    });

    it('leads to the quotation in the portal', () => {
      const cta = find(mountPlaced(), 'quote-thanks-portal');

      expect(cta.attributes('href')).toBe(QUOTATION_PATH);
      expect(cta.text()).toBe('portal.quotations.confirm.view_quotation');
    });
  });

  // The seller creates the order later: nothing says it is placed.
  describe('after an order sent to the seller by accepting the quotation', () => {
    const mountSent = () =>
      mountCard({ kind: 'sent', number: '', quoteNumber: '241' });

    it('says the order is sent and the seller creates it, with no number', () => {
      const wrapper = mountSent();

      expect(find(wrapper, 'quote-thanks').attributes('data-kind')).toBe(
        'sent',
      );
      expect(wrapper.find('h1').text()).toBe(
        'portal.quotations.confirm.sent_title',
      );
      expect(wrapper.text()).toContain('portal.quotations.confirm.sent_body');
      expect(wrapper.text()).not.toContain('placed_body');
      expect(wrapper.text()).not.toContain('order_title');
      expect(find(wrapper, 'quote-thanks-number').exists()).toBe(false);
    });

    it('names the quotation and leads back to it', () => {
      const wrapper = mountSent();

      expect(find(wrapper, 'quote-thanks-from').text()).toBe(
        'portal.quotations.confirm.from_quotation 241',
      );
      expect(find(wrapper, 'quote-thanks-portal').attributes('href')).toBe(
        QUOTATION_PATH,
      );
      expect(find(wrapper, 'quote-thanks-next').exists()).toBe(false);
    });
  });

  it.each(['request', 'order', 'placed', 'sent'] as const)(
    'offers a small link to the start page (%s)',
    (kind) => {
      const link = find(
        mountCard({ kind, number: 'Q-1' }),
        'quote-thanks-continue',
      );

      expect(link.attributes('href')).toBe('/se/en/');
      expect(link.text()).toBe('portal.quotations.confirm.go_to_start_page');
      expect(link.classes()).toContain('text-xs');
      expect(link.classes()).not.toContain('text-sm');
    },
  );

  it("paints the portal button with the store's button colours", () => {
    const classes = find(
      mountCard({ kind: 'order', number: '1155' }),
      'quote-thanks-portal',
    ).classes();

    expect(classes).toContain('bg-button-background');
    expect(classes).toContain('text-button-text');
  });

  it('renders what it is given below the card', () => {
    const wrapper = mountComponent(QuoteConfirmation, {
      props: { kind: 'order', number: '1155', quotationPath: QUOTATION_PATH },
      slots: { default: '<div data-testid="contents" />' },
    });

    expect(wrapper.find('[data-testid="contents"]').exists()).toBe(true);
  });
});
