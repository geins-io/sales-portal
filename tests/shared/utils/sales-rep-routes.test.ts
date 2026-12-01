import { describe, it, expect } from 'vitest';
import {
  SALES_REP_PICKER_PATH,
  isSalesRepPickerPath,
  repOnlyMayOpen,
} from '#shared/utils/sales-rep-routes';

describe('isSalesRepPickerPath', () => {
  it('recognises the picker with or without a prefix or trailing slash', () => {
    expect(isSalesRepPickerPath(SALES_REP_PICKER_PATH)).toBe(true);
    expect(isSalesRepPickerPath(`/se/sv${SALES_REP_PICKER_PATH}/`)).toBe(true);
    expect(isSalesRepPickerPath(`/se/sv${SALES_REP_PICKER_PATH}?x=1`)).toBe(
      true,
    );
  });

  it('is false for any other page', () => {
    expect(isSalesRepPickerPath('/se/sv/login')).toBe(false);
    expect(isSalesRepPickerPath('/se/sv/')).toBe(false);
    expect(isSalesRepPickerPath(`/se/sv${SALES_REP_PICKER_PATH}/x`)).toBe(
      false,
    );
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
