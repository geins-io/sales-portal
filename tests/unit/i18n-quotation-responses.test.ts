/**
 * Every text the quotation view's responses and details can show exists in
 * every locale, and the sv/en wording of the accepted cases is the agreed one.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  quoteKindLabelKey,
  quoteStatusInfoKey,
} from '../../app/utils/quote-view';
import { QUOTE_STATUS_DISPLAY } from '../../app/utils/quote-status';
import type { QuoteStatus } from '../../shared/types/quote';
import { makeQuote } from '../fixtures/quote';

const LOCALES_DIR = resolve(__dirname, '../../app/locales');

function loadLocale(file: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(LOCALES_DIR, file), 'utf-8'));
}

function lookup(obj: Record<string, unknown>, key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>(
      (cur, part) =>
        typeof cur === 'object' && cur !== null
          ? (cur as Record<string, unknown>)[part]
          : undefined,
      obj,
    );
}

const statuses = Object.keys(QUOTE_STATUS_DISPLAY) as QuoteStatus[];
const acceptCases = [
  {},
  { requiresConfirmation: true },
  { orderCreation: 'ON_ACCEPT' as const },
  { orderCreation: 'ON_ACCEPT' as const, requiresConfirmation: true },
  { orderCreation: 'SELLER' as const },
  { orderCreation: 'SELLER' as const, requiresConfirmation: true },
];

const helperKeys = [
  ...statuses.map((status) => quoteKindLabelKey(status)),
  ...statuses.flatMap((status) =>
    acceptCases.flatMap((o) =>
      [{}, { rep: true }].map((reader) =>
        quoteStatusInfoKey(makeQuote({ status, ...o }), reader),
      ),
    ),
  ),
].filter((key): key is string => !!key);

const copyKeys = [
  'withdraw',
  'withdraw_title',
  'withdraw_body',
  'decline',
  'decline_title',
  'decline_body',
  'accept_confirm',
  'accept_confirm_title',
  'accept_confirm_order_body',
  'accept_and_order',
  'accept_and_send_order',
  'note_order',
  'note_seller',
  'note_confirm_order',
  'order.send_order',
  'order.sending_order',
  'order.send_failed',
  'confirm.order_title',
  'confirm.placed_body',
  'confirm.sent_title',
  'confirm.sent_body',
  'view_items',
  'status_label',
  'accepted_at',
  'customer_and_addresses',
  'delivery_short',
]
  .map((key) => `portal.quotations.${key}`)
  .concat('checkout.place_order');

const keys = [...new Set([...helperKeys, ...copyKeys])];
const localeFiles = readdirSync(LOCALES_DIR).filter((f) => f.endsWith('.json'));

describe('quotation response texts', () => {
  describe.each(localeFiles)('%s', (file) => {
    const locale = loadLocale(file);

    it.each(keys)('has %s', (key) => {
      const text = lookup(locale, key);
      expect(typeof text).toBe('string');
      expect((text as string).trim()).not.toBe('');
    });

    // The buyer submits a seller's order; only the other tracks place one.
    it('words a seller-created order apart from a placed one', () => {
      const q = (key: string) => lookup(locale, `portal.quotations.${key}`);
      expect(q('accept_and_send_order')).not.toBe(q('accept_and_order'));
      expect(q('order.send_order')).not.toBe(
        lookup(locale, 'checkout.place_order'),
      );
      expect(q('confirm.sent_title')).not.toBe(q('confirm.order_title'));
      expect(q('order.send_failed')).not.toBe(q('order.failed'));
    });

    it('no longer promises an order on accept', () => {
      expect(lookup(locale, 'portal.quotations.accept')).toBeUndefined();
    });

    // Order placement no longer limits a quotation, so no accept skips the
    // order step.
    it.each([
      'accept_plain',
      'accept_plain_title',
      'accept_plain_body',
      'accept_confirm_body',
      'note_confirm',
    ])('no longer has %s', (key) => {
      expect(lookup(locale, `portal.quotations.${key}`)).toBeUndefined();
    });
  });

  it.each([
    [
      'accepted_plain',
      'Du har accepterat offerten. Din säljare ser att den är accepterad.',
      'You have accepted the quotation. Your seller can see that it is accepted.',
    ],
    [
      'accepted_confirm',
      'Du har accepterat offerten. Den väntar på bekräftelse från din säljare.',
      'You have accepted the quotation. It is waiting for confirmation from your seller.',
    ],
    [
      'confirmed',
      'Din säljare har bekräftat offerten.',
      'Your seller has confirmed the quotation.',
    ],
    [
      'accepted_ordered',
      'Du har accepterat offerten och ordern är lagd. Den visas under Beställningar inom kort.',
      'You have accepted the quotation and the order is placed. It will show under Orders shortly.',
    ],
  ])('words status_info_%s as agreed', (key, sv, en) => {
    const full = `portal.quotations.status_info_${key}`;
    expect(lookup(loadLocale('sv.json'), full)).toBe(sv);
    expect(lookup(loadLocale('en.json'), full)).toBe(en);
  });

  // A buyer who can order is told so, in the prototype's words.
  it.each([
    [
      'status_info_accepted_plain_order',
      'Du har accepterat offerten. Du kan lägga ordern.',
      'You have accepted the quotation. You can place the order.',
    ],
    [
      'status_info_confirmed_order',
      'Offerten är bekräftad. Du kan lägga ordern.',
      'The quotation is confirmed. You can place the order.',
    ],
    [
      'accept_confirm_order_body',
      'Din säljare bekräftar offerten. Därefter kan du lägga ordern.',
      'Your seller confirms the quotation. Then you can place the order.',
    ],
    [
      'note_confirm_order',
      'Din säljare bekräftar innan du kan lägga ordern.',
      'Your seller confirms before you can place the order.',
    ],
    [
      'note_order',
      'Ordern läggs på offertens priser och villkor.',
      "The order is placed at the quotation's prices and terms.",
    ],
    ['accept_and_order', 'Acceptera och lägg order', 'Accept and place order'],
  ])('words %s as in the prototype', (key, sv, en) => {
    const full = `portal.quotations.${key}`;
    expect(lookup(loadLocale('sv.json'), full)).toBe(sv);
    expect(lookup(loadLocale('en.json'), full)).toBe(en);
  });

  // A seller creates the order later: no text says it is placed.
  it.each([
    [
      'accept_and_send_order',
      'Acceptera och beställ',
      'Accept and submit order',
    ],
    [
      'note_seller',
      'Säljaren skapar ordern efter din beställning.',
      'The seller creates the order once you have submitted it.',
    ],
    ['order.send_order', 'Skicka beställning', 'Submit order'],
    ['order.sending_order', 'Skickar beställning…', 'Submitting order…'],
    [
      'order.send_failed',
      'Det gick inte att skicka beställningen. Försök igen.',
      'The order could not be submitted. Please try again.',
    ],
    ['confirm.sent_title', 'Beställning skickad!', 'Order submitted!'],
    [
      'confirm.sent_body',
      'Tack för din beställning. Säljaren skapar ordern, och den visas under Beställningar när den är klar.',
      'Thank you for your order. The seller will create it, and it will show under Orders when it is ready.',
    ],
    [
      'status_info_accepted_seller',
      'Du har beställt. Säljaren skapar ordern, och den visas under Beställningar när den är klar.',
      'You have submitted your order. The seller creates it, and it will show under Orders when it is ready.',
    ],
  ])('words %s for a seller-created order as agreed', (key, sv, en) => {
    const full = `portal.quotations.${key}`;
    expect(lookup(loadLocale('sv.json'), full)).toBe(sv);
    expect(lookup(loadLocale('en.json'), full)).toBe(en);
  });
});
