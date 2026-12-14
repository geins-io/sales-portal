import { stripLocaleMarketPrefix } from './locale-market';

/** Where a rep who buys for no company chooses which customer to work for. */
export const SALES_REP_PICKER_PATH = '/sales-rep/choose-customer';

/** A direct link to one company: `?company={id}&to={path}`. */
export const SALES_REP_OPEN_PATH = '/sales-rep/open';

/** Where a rep in a customer session lands instead of a page closed to it. */
export const CUSTOMER_SESSION_START_PATH = '/portal';

/**
 * Portal pages closed to a rep working for a customer, each with every page
 * under it. A rep is not part of the customer's organisation, keeps no lists
 * or favourites for it, and the account is the customer's own: the rep's
 * portal is orders and quotations. Without the `/{market}/{locale}` prefix.
 */
const CUSTOMER_SESSION_CLOSED_PATHS: readonly string[] = [
  '/portal/organisation',
  '/portal/products',
  '/portal/lists',
  '/portal/saved-lists',
  '/portal/favorites',
  '/portal/account',
];

/**
 * The only pages a rep who buys for no company may open before a customer is
 * chosen: the picker, a direct link to a company, signing in, password reset
 * and the login-as entry.
 * Without the `/{market}/{locale}` prefix.
 */
const REP_ONLY_PAGES: ReadonlySet<string> = new Set([
  SALES_REP_PICKER_PATH,
  SALES_REP_OPEN_PATH,
  '/login',
  '/account/reset-password',
  '/account',
]);

/** `/se/sv/login/?x=1` → `/login`; the start page becomes `''`. */
function barePath(path: string): string {
  return stripLocaleMarketPrefix(path.split('?')[0]!).replace(/\/$/, '');
}

export function repOnlyMayOpen(path: string): boolean {
  return REP_ONLY_PAGES.has(barePath(path));
}

/** The picker or a direct link to a company: for a rep-only login alone. */
export function isSalesRepStepPath(path: string): boolean {
  const bare = barePath(path);
  return bare === SALES_REP_PICKER_PATH || bare === SALES_REP_OPEN_PATH;
}

/** False for a page closed to a rep working in a customer session. */
export function customerSessionMayOpen(path: string): boolean {
  const bare = barePath(path);
  return !CUSTOMER_SESSION_CLOSED_PATHS.some(
    (closed) => bare === closed || bare.startsWith(`${closed}/`),
  );
}
