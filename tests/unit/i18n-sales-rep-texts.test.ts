/**
 * The rep's banner and the quotation texts, worded for the reader: true on
 * every page for a rep, and no seller promised where there is none.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const LOCALES_DIR = resolve(__dirname, '../../app/locales');
const LOCALES = ['da', 'de', 'en', 'fi', 'nb', 'sv'];

function messages(locale: string) {
  return JSON.parse(readFileSync(join(LOCALES_DIR, `${locale}.json`), 'utf-8'));
}

describe('rep and quotation texts', () => {
  it('has the decided wording in Swedish', () => {
    const sv = messages('sv');

    expect(sv.sales_rep.banner.current_company).toBe('Nuvarande företag:');
    expect(sv.sales_rep.panel.description).toBe(
      'Nuvarande företag: {name}. Välj ett annat kundföretag.',
    );
    expect(sv.portal.quotations.our_reference).toBe('Vår referens');
    expect(sv.portal.quotations.customer).toBe('Kund');
    expect(sv.portal.quotations.status_info_requested).toBe(
      'Förfrågan är skickad och låst.',
    );
    expect(sv.portal.quotations.status_info_pending).toBe(
      'Din säljare har skickat offerten. Granska den och svara här.',
    );
    expect(sv.portal.quotations.status_info_pending_rep).toBe(
      'Handlaren har skickat offerten. Kunden granskar och svarar på den.',
    );
    expect(sv.sales_rep.request_sent).toEqual({
      sent_by: 'Skickad av {rep}, {organisation}, för {customer}.',
      reply_to: 'Svaret går till {name}, med kopia till dig.',
    });
  });

  it.each(LOCALES)('has no text left for the old wording in %s', (l) => {
    const m = messages(l);

    expect(m.sales_rep.banner.working_for).toBeUndefined();
    expect(m.portal.quotations.contact).toBeUndefined();
    expect(m.portal.quotations.sale_contact).toBeUndefined();
  });

  it.each(LOCALES)('keeps every name in its sentence in %s', (l) => {
    const m = messages(l);

    expect(m.sales_rep.panel.description).toContain('{name}');
    for (const name of ['{rep}', '{organisation}', '{customer}']) {
      expect(m.sales_rep.request_sent.sent_by).toContain(name);
    }
    expect(m.sales_rep.request_sent.reply_to).toContain('{name}');
  });
});
