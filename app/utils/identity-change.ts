import type { IdentityNow } from '#shared/types/identity-refusal';
import { parseLocaleMarketPrefix } from '#shared/utils/locale-market';
import { buildLoginRedirect } from './api-refusal';
import { handOverTarget } from './sales-rep-hand-over';

export type IdentityChangeAction = 'ignore' | 'reload' | 'dialog';

/**
 * What a page does when it learns that another tab changed who is signed in.
 * Once per page life. A page rendered anonymous that came back through Back
 * or Forward holds nobody's data, so it loads again in place, silently.
 */
export function identityChangeAction(state: {
  reacted: boolean;
  renderedAnon: boolean;
  fromHistory: boolean;
}): IdentityChangeAction {
  if (state.reacted) return 'ignore';
  return state.renderedAnon && state.fromHistory ? 'reload' : 'dialog';
}

/**
 * Where the dialog's one button goes. A page rendered signed in may show the
 * previous identity's order or cart, so it goes to the portal start, as a
 * rep's hand-over does; a page rendered anonymous loads again in place.
 */
export function continueTarget(
  now: IdentityNow,
  page: { renderedAnon: boolean; currentPath: string },
): { reload: true } | { assign: string } {
  if (page.renderedAnon) return { reload: true };
  const start = handOverTarget(page.currentPath, undefined, null);
  if (now.kind !== 'signed-out') return { assign: start };
  const prefix = parseLocaleMarketPrefix(page.currentPath);
  const loginPath = prefix
    ? `/${prefix.market}/${prefix.locale}/login`
    : '/login';
  return {
    assign: buildLoginRedirect({ loginPath, currentPath: start }) ?? loginPath,
  };
}
