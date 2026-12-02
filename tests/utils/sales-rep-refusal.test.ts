import { describe, it, expect } from 'vitest';
import { pickerPathFor, retryReloads } from '../../app/utils/sales-rep-refusal';

describe('pickerPathFor', () => {
  it("keeps the current page's market and language", () => {
    expect(pickerPathFor('/fi/en/p/kopparror-12-mm')).toBe(
      '/fi/en/sales-rep/choose-customer',
    );
  });

  it('answers the bare picker for a path without a prefix', () => {
    expect(pickerPathFor('/cart')).toBe('/sales-rep/choose-customer');
  });
});

describe('retryReloads', () => {
  it('loads a store page again', () => {
    expect(retryReloads('/se/sv/portal')).toBe(true);
  });

  it.each([
    '/se/sv/sales-rep/choose-customer',
    '/se/sv/sales-rep/open',
    '/se/sv/login',
  ])('never loads %s again', (currentPath) => {
    expect(retryReloads(currentPath)).toBe(false);
  });
});
