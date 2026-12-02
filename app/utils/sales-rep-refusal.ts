import { parseLocaleMarketPrefix } from '#shared/utils/locale-market';
import {
  SALES_REP_PICKER_PATH,
  repOnlyMayOpen,
} from '#shared/utils/sales-rep-routes';

/**
 * The picker in the current page's market and language. Read from the path:
 * a fetch watcher runs outside any component, where i18n cannot be reached.
 */
export function pickerPathFor(currentPath: string): string {
  const prefix = parseLocaleMarketPrefix(currentPath);
  return prefix
    ? `/${prefix.market}/${prefix.locale}${SALES_REP_PICKER_PATH}`
    : SALES_REP_PICKER_PATH;
}

/**
 * Whether a refused customer session loads this page again. Never on a page
 * a rep may open without one (the picker, a direct company link, sign-in):
 * those read the rep's own token only, so loading them again would answer the
 * same for as long as renewal fails.
 */
export function retryReloads(currentPath: string): boolean {
  return !repOnlyMayOpen(currentPath);
}
