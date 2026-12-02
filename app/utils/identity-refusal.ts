import type { SalesRepRefusalCode } from '#shared/types/identity-refusal';
import { parseLocaleMarketPrefix } from '#shared/utils/locale-market';
import { SALES_REP_PICKER_PATH } from '#shared/utils/sales-rep-routes';

/**
 * What the page does about a refused request. `picker`: a full page load of
 * the customer picker. `reload`: a full page load of this page, which renews
 * the session or lands on the picker.
 */
export type RefusalReaction = 'picker' | 'reload';

const REACTIONS: Record<SalesRepRefusalCode, RefusalReaction> = {
  SALES_REP_CUSTOMER_GONE: 'picker',
  SALES_REP_INACTIVE: 'picker',
  SALES_REP_SESSION_UNAVAILABLE: 'reload',
};

/**
 * The reaction to a refused request's error data (`response._data.data`),
 * keyed on its code alone; null for any other error. The data may carry more
 * than the code. What the page then shows comes from the server state on the
 * page load, not from this request.
 */
export function reactionTo(data: unknown): RefusalReaction | null {
  if (typeof data !== 'object' || data === null) return null;
  const code = Reflect.get(data, 'code') as PropertyKey;
  return Object.hasOwn(REACTIONS, code)
    ? REACTIONS[code as SalesRepRefusalCode]
    : null;
}

export interface RefusalContext {
  /** The current page's path. */
  currentPath: string;
  /** The picker's path, with the current prefix. */
  pickerPath: string;
  /**
   * A page a rep may open while the session cannot be renewed (the picker, a
   * direct company link, sign-in): it reads only the rep's own token, so
   * loading it again changes nothing.
   */
  onRepStepPage: boolean;
  /** This page life has already been reloaded for a refusal. */
  reloadedBefore: boolean;
}

/**
 * What to load for a reaction, or nothing. A reload happens at most once per
 * page life and never on a rep-step page: while renewal keeps failing, every
 * load would answer the same and the page would load forever.
 */
export function refusalAction(
  reaction: RefusalReaction,
  context: RefusalContext,
): 'reload' | 'picker' | null {
  if (reaction === 'reload') {
    return context.onRepStepPage || context.reloadedBefore ? null : 'reload';
  }
  return context.currentPath === context.pickerPath ? null : 'picker';
}

/**
 * The picker in the current page's market and language. Read from the path:
 * a fetch hook runs outside any component, where i18n cannot be reached.
 */
export function pickerPathFor(currentPath: string): string {
  const prefix = parseLocaleMarketPrefix(currentPath);
  return prefix
    ? `/${prefix.market}/${prefix.locale}${SALES_REP_PICKER_PATH}`
    : SALES_REP_PICKER_PATH;
}
