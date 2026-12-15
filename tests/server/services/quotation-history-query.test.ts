import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const FILE = join(
  __dirname,
  '../../../server/services/graphql/quotes/quotation-history.graphql',
);

/** What the document asks `getQuotationCart` for, comments and spacing removed. */
function quotationCartSelection(): string {
  const text = readFileSync(FILE, 'utf8')
    .replace(/#.*$/gm, '')
    .replace(/\s+/g, ' ');
  const root = text.indexOf('getQuotationCart(');
  expect(root).toBeGreaterThan(-1);
  const open = text.indexOf('{', text.indexOf(')', root));
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    if (text[i] === '}' && --depth === 0) {
      return text.slice(open + 1, i).trim();
    }
  }
  throw new Error('unbalanced selection in quotation-history.graphql');
}

describe('the quotation history document', () => {
  it('reads the history, the versions, the customer and the rep who made the request', () => {
    expect(quotationCartSelection()).toBe(
      'id quotation { orderId revisions { quotationId quotationNumber validFrom } customer { firstName lastName } sales { repName } statusHistory { timestamp action statusFrom statusTo actor quotationNumber } }',
    );
  });
});
