import { describe, it, expect } from 'vitest';
import {
  SALES_REP_OPEN_PATH,
  SALES_REP_PICKER_PATH,
  customerSessionMayOpen,
  isSalesRepStepPath,
  repOnlyMayOpen,
} from '#shared/utils/sales-rep-routes';

describe('isSalesRepStepPath', () => {
  it('recognises the picker with or without a prefix or trailing slash', () => {
    expect(isSalesRepStepPath(SALES_REP_PICKER_PATH)).toBe(true);
    expect(isSalesRepStepPath(`/se/sv${SALES_REP_PICKER_PATH}/`)).toBe(true);
    expect(isSalesRepStepPath(`/se/sv${SALES_REP_PICKER_PATH}?x=1`)).toBe(true);
  });

  it('recognises the direct link to a company', () => {
    expect(isSalesRepStepPath(SALES_REP_OPEN_PATH)).toBe(true);
    expect(
      isSalesRepStepPath(`/se/sv${SALES_REP_OPEN_PATH}?company=3&to=/portal`),
    ).toBe(true);
  });

  it('is false for any other page', () => {
    expect(isSalesRepStepPath('/se/sv/login')).toBe(false);
    expect(isSalesRepStepPath('/se/sv/')).toBe(false);
    expect(isSalesRepStepPath(`/se/sv${SALES_REP_PICKER_PATH}/x`)).toBe(false);
    expect(isSalesRepStepPath(`/se/sv${SALES_REP_OPEN_PATH}/3`)).toBe(false);
  });
});

describe('repOnlyMayOpen', () => {
  it.each([
    SALES_REP_PICKER_PATH,
    '/login',
    '/account/reset-password',
    '/account',
    `/se/sv${SALES_REP_PICKER_PATH}`,
    '/fi/en/login',
    '/se/sv/account/reset-password',
    '/se/sv/login/',
    '/login/',
    `${SALES_REP_PICKER_PATH}/`,
    '/login?redirect=/portal',
    `/se/sv${SALES_REP_OPEN_PATH}?company=3&to=/se/sv/portal`,
    `${SALES_REP_OPEN_PATH}/`,
  ])('lets a rep-only login open %s', (path) => {
    expect(repOnlyMayOpen(path)).toBe(true);
  });

  it.each([
    '/',
    '/se/sv',
    '/se/sv/',
    '/se/sv/portal',
    '/se/sv/portal/orders',
    '/se/sv/cart',
    '/se/sv/checkout',
    '/se/sv/order-confirmation',
    '/se/sv/p/kopparror-12-mm',
    '/se/sv/c/ror',
    '/se/sv/search',
    '/se/sv/om-oss',
    '/se/sv/account/orders',
    '/se/sv/login-help',
    `/se/sv${SALES_REP_PICKER_PATH}/other`,
  ])('keeps a rep-only login out of %s', (path) => {
    expect(repOnlyMayOpen(path)).toBe(false);
  });
});

describe('customerSessionMayOpen', () => {
  it.each([
    '/portal/organisation',
    '/portal/organisation/',
    '/portal/organisation/persons',
    '/se/sv/portal/organisation',
    '/se/sv/portal/organisation/',
    '/se/sv/portal/organisation/persons',
    '/fi/en/portal/organisation/persons/',
    '/se/sv/portal/organisation?tab=1',
    '/portal/products',
    '/se/sv/portal/products/',
    '/se/sv/portal/lists',
    '/fi/en/portal/lists/',
    '/se/sv/portal/saved-lists/42',
    '/se/sv/portal/saved-lists',
    '/se/sv/portal/favorites',
    '/se/sv/portal/favorites?sort=name',
    '/portal/account',
    '/se/sv/portal/account/',
  ])('closes %s to a rep in a customer session', (path) => {
    expect(customerSessionMayOpen(path)).toBe(false);
  });

  it.each([
    '/',
    '/se/sv/',
    '/se/sv/portal',
    '/se/sv/portal/orders',
    '/se/sv/portal/quotations',
    '/se/sv/checkout',
    `/se/sv${SALES_REP_PICKER_PATH}`,
    // Whole segments only: a sibling path that starts the same stays open.
    '/se/sv/portal/organisations',
    '/se/sv/portal/organisation-settings',
    '/se/sv/organisation',
    '/se/sv/portal/products-archive',
    '/se/sv/portal/listsx',
    '/se/sv/portal/favorites-old',
    '/se/sv/portal/accounts',
    // The password-reset area at the root is not the customer's account page.
    '/se/sv/account',
    '/se/sv/account/reset-password',
    '/se/sv/portal/orders/1',
    '/se/sv/portal/quotations/7/request',
  ])('keeps %s open to a rep in a customer session', (path) => {
    expect(customerSessionMayOpen(path)).toBe(true);
  });
});
