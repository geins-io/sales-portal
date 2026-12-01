import type { H3Event } from 'h3';
import type { SalesRepProfile } from '#shared/types/sales-rep';
import * as authService from '../../services/auth';
import { getSalesRep } from '../../services/sales-rep';
import { resolveBuyerMarket } from '../../utils/buyer-market-resolver';
import { logger } from '../../utils/logger';
import { salesRepClaimsOf } from '../../utils/sales-rep';

/** The rep's profile, or null when the call failed or Geins answered none. */
async function salesRepFor(
  event: H3Event,
  token: string,
): Promise<SalesRepProfile | null> {
  try {
    const profile = await getSalesRep(event, token);
    if (profile) return profile;
    logger.warn('[sales-rep] Geins answered no rep for a rep token', {
      hostname: event.context.tenant?.hostname,
    });
  } catch (error) {
    logger.warn('[sales-rep] salesRep read failed', {
      hostname: event.context.tenant?.hostname,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return null;
}

const NAME_CLAIM = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name';

/**
 * A rep's customer session, answered from its claims: the SDK's getUser would
 * swap a session near its end for the rep's own login, or sign the rep out
 * without a refresh token.
 */
async function customerSession(event: H3Event, token: string) {
  const payload = decodeJwtPayload(token) ?? {};
  const exp = Number(payload.exp);
  const [market, salesRep] = await Promise.all([
    resolveBuyerMarket(event, token).catch(() => null),
    salesRepFor(event, token),
  ]);
  const answer = {
    user: {
      username: payload[NAME_CLAIM] as string | undefined,
      customerType: payload.CustomerType as string | undefined,
      memberId: payload.MemberId as string | undefined,
    },
    expiresAt: Number.isFinite(exp) ? new Date(exp * 1000).toISOString() : null,
    market,
  };
  // Without the rep read, the rep still shops for the company this load.
  return salesRep ? { ...answer, salesRep } : answer;
}

export default defineEventHandler(async (event) => {
  // Impersonation (login-as): decode the JWT directly, no CRM call. The token
  // has no refresh token, so optionalAuth would fall through to getUser(),
  // which fails → clearAuthCookies → redirect loop. A CMS preview is no
  // sign-in and takes the ordinary path.
  const spoofedBy = getSpoofedByCookie(event);

  if (spoofedBy) {
    const { authToken } = getAuthCookies(event);
    if (!authToken) {
      return { user: null };
    }

    const payload = decodeJwtPayload(authToken);
    if (!payload) {
      return { user: null };
    }

    const username = payload[NAME_CLAIM] as string | undefined;
    const customerType = payload.CustomerType as string | undefined;
    const memberId = payload.MemberId as string | undefined;

    return {
      user: { username, customerType, memberId },
      spoofedBy,
    };
  }

  const tokens = await optionalAuth(event);

  if (!tokens) {
    return { user: null };
  }

  if (salesRepClaimsOf(tokens.authToken)?.sessionCompanyId) {
    return customerSession(event, tokens.authToken);
  }

  // crm.auth.getUser renews on its own below EXPIRES_SOON_SECONDS and the new
  // pair would be lost with the response, consuming the browser's refresh
  // token. A request that rotated already holds the user; one that could not
  // rotate a token that close to expiry answers signed out for this load.
  const session = event.context.session;
  const rotation = session?.status === 'active' ? session.rotation : undefined;
  if (!rotation && isExpiringSoon(tokens.authToken)) {
    return { user: null };
  }

  try {
    const result =
      rotation ??
      (await authService.getUser(tokens.refreshToken, tokens.authToken, event));

    if (result?.succeeded && result.user) {
      const rep = salesRepClaimsOf(tokens.authToken);
      const answer = {
        user: result.user,
        expiresAt: result.tokens?.expiresIn
          ? new Date(Date.now() + result.tokens.expiresIn * 1000).toISOString()
          : null,
      };

      // A rep who buys for no company: Geins refuses its company read.
      if (rep && !rep.buysForOwnCompany) {
        const salesRep = await salesRepFor(event, tokens.authToken);
        return salesRep
          ? { ...answer, market: null, salesRep }
          : { ...answer, market: null, salesRepUnavailable: true as const };
      }

      // Re-affirm the market on session restore: pick the market matching the
      // buyer's company delivery country so a stale cookie (set on a previous
      // session, after a tenant config change, or after the company moved
      // pricelists) self-heals. crm.auth.getUser returns the JWT-decoded shape
      // without availableChannels, so the resolver fetches the market data
      // itself from the token.
      const [resolvedMarket, salesRep] = await Promise.all([
        resolveBuyerMarket(event, tokens.authToken).catch(() => null),
        rep ? salesRepFor(event, tokens.authToken) : null,
      ]);
      // A rep who also buys stays a plain buyer when the rep read fails.
      return salesRep
        ? { ...answer, market: resolvedMarket, salesRep }
        : { ...answer, market: resolvedMarket };
    }
  } catch {
    // getUser failed — session invalid
  }

  // Failed — clear cookies
  clearAuthCookies(event);

  return { user: null };
});
