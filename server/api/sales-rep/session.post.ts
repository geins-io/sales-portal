import type { SalesRepSessionStarted } from '#shared/types/sales-rep';
import { SalesRepSessionSchema } from '../../schemas/api-input';
import { startSalesRepSession } from '../../services/sales-rep';
import { resolveBuyerMarket } from '../../utils/buyer-market-resolver';
import { NO_MARKET_MOVE } from '../../utils/buyer-market';
import { switchCartOwner } from '../../utils/cart-owner';
import {
  clearSalesRepOwnCookie,
  clearSalesRepSessionCookie,
  getSalesRepSessionCookie,
  setSalesRepCompanyCookie,
  setSalesRepSessionCookie,
} from '../../utils/cookies';
import { appErrorCodeOf } from '../../utils/errors';
import {
  customerSessionFor,
  requireOwnSignIn,
  salesRepClaimsOf,
} from '../../utils/sales-rep';

/**
 * Starts, or switches, the customer session a rep works in, also while the
 * current one is refused. The session token gets its own cookie next to the
 * rep's own pair, and its company the company cookie; the browser's cart is
 * the company's, never carried over from the previous one.
 */
export default defineEventHandler(
  async (event): Promise<SalesRepSessionStarted> => {
    const own = await requireOwnSignIn(event);
    const claims = salesRepClaimsOf(own.authToken);
    if (claims?.sessionCompanyId) {
      throw createAppError(
        ErrorCode.SERVICE_UNAVAILABLE,
        "The rep's own sign-in is not readable",
      );
    }
    if (!claims) {
      throw createAppError(ErrorCode.FORBIDDEN, 'Not a sales rep');
    }
    const { companyId } = await readValidatedBody(
      event,
      SalesRepSessionSchema.parse,
    );
    setResponseHeader(event, 'cache-control', 'no-store');

    // The browser's cart belongs to the current session's company, whatever
    // became of that session; with none, to the own pair.
    const current = getSalesRepSessionCookie(event);
    const from =
      current && customerSessionFor(own.authToken, current) !== 'drop'
        ? current
        : own.authToken;

    return withErrorHandling(
      async () => {
        let started;
        try {
          started = await startSalesRepSession(event, own.authToken, companyId);
        } catch (error) {
          if (appErrorCodeOf(error) === ErrorCode.SALES_REP_INACTIVE) {
            clearSalesRepSessionCookie(event);
            // Rep I chooses again: the inactive card offers its own company.
            clearSalesRepOwnCookie(event);
            setSalesRepCompanyCookie(event, {
              id: companyId,
              state: 'inactive',
              name: null,
            });
          }
          throw error;
        }
        if (!salesRepClaimsOf(started.token)?.sessionCompanyId) {
          throw new Error('startSalesRepSession answered no customer session');
        }
        setSalesRepSessionCookie(event, started.token);
        clearSalesRepOwnCookie(event);
        setSalesRepCompanyCookie(event, {
          id: started.company.id,
          state: 'active',
          name: started.company.name,
        });
        const cartId = switchCartOwner(event, from, started.token);
        if (cartId) setCartCookie(event, cartId);
        else clearCartCookie(event);
        const { market } = await resolveBuyerMarket(event, started.token).catch(
          () => NO_MARKET_MOVE,
        );
        return { company: started.company, market };
      },
      { operation: 'salesRep.startSession' },
    );
  },
);
