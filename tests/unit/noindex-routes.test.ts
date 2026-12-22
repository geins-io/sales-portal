import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { NOINDEX_ROUTE_RULES } from '../../config/noindex-routes';

/** The part of radix3 used here. Nitro matches route rules with it. */
interface Radix3 {
  createRouter: (options: { routes: Record<string, object> }) => object;
  toRouteMatcher: (router: object) => {
    matchAll: (path: string) => { robots?: string }[];
  };
}
// Not a dependency of ours; h3 brings it.
const fromH3 = createRequire(createRequire(import.meta.url).resolve('h3'));
const { createRouter, toRouteMatcher } = fromH3('radix3') as Radix3;

const matcher = toRouteMatcher(createRouter({ routes: NOINDEX_ROUTE_RULES }));
const robotsOf = (path: string) =>
  matcher.matchAll(path).map((rule) => rule.robots);

describe('NOINDEX_ROUTE_RULES', () => {
  it.each([
    '/se/sv/account',
    '/se/sv/account/reset-password',
    '/dk-eur/en/portal',
    '/se/sv/portal/orders/123',
    '/se/sv/cart',
    '/se/sv/checkout',
    '/se/sv/order-confirmation',
    '/se/sv/login',
    '/se/sv/sales-rep/choose-customer',
  ])('covers %s', (path) => {
    expect(robotsOf(path)).toEqual(['noindex, nofollow']);
  });

  it.each(['/se/sv/search', '/se/sv/s/epoxy'])(
    'keeps %s out but lets its links be followed',
    (path) => {
      expect(robotsOf(path)).toEqual(['noindex, follow']);
    },
  );

  it.each([
    '/se/sv',
    '/se/sv/c/epoxy',
    '/se/sv/c/cart',
    '/se/sv/p/login',
    '/se/sv/b/portal',
    '/se/sv/products',
    '/se/sv/cart-accessories',
    '/se/sv/about-us',
  ])('leaves %s indexable', (path) => {
    expect(robotsOf(path)).toEqual([]);
  });
});
