import { stripLocaleMarketPrefix } from './locale-market';

/** Where a rep who buys for no company chooses which customer to work for. */
export const SALES_REP_PICKER_PATH = '/sales-rep/choose-customer';

/**
 * The only pages a rep who buys for no company may open before a customer is
 * chosen: the picker, signing in, password reset and the login-as entry.
 * Without the `/{market}/{locale}` prefix.
 */
const REP_ONLY_PAGES: ReadonlySet<string> = new Set([
  SALES_REP_PICKER_PATH,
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

export function isSalesRepPickerPath(path: string): boolean {
  return barePath(path) === SALES_REP_PICKER_PATH;
}
