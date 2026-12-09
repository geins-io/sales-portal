import { resolveBuyerMarket } from '../../utils/buyer-market-resolver';
import { NO_MARKET_MOVE } from '../../utils/buyer-market';
import { switchCartOwner } from '../../utils/cart-owner';
import {
  clearSalesRepCookies,
  getSalesRepSessionCookie,
  setSalesRepOwnCookie,
} from '../../utils/cookies';
import { customerSessionFor, requireRepWhoBuys } from '../../utils/sales-rep';

/**
 * A rep who also buys goes to work at its own company, as an ordinary buyer:
 * the customer session ends, also one that is refused, and the browser gets
 * the own company's cart back. Asks Geins nothing about the rep, so an
 * inactive rep goes on as a buyer too.
 */
export default defineEventHandler(
  async (event): Promise<{ market: string | null }> => {
    const own = await requireRepWhoBuys(event);
    setResponseHeader(event, 'cache-control', 'no-store');

    const current = getSalesRepSessionCookie(event);
    const from =
      current && customerSessionFor(own.authToken, current) !== 'drop'
        ? current
        : own.authToken;
    const cartId = switchCartOwner(event, from, own.authToken);
    if (cartId) setCartCookie(event, cartId);
    else clearCartCookie(event);

    clearSalesRepCookies(event);
    setSalesRepOwnCookie(event);

    const { market } = await resolveBuyerMarket(event, own.authToken).catch(
      () => NO_MARKET_MOVE,
    );
    return { market };
  },
);
