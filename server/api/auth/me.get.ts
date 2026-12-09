import type { H3Event } from 'h3';
import type { AuthResponse } from '@geins/types';
import type {
  SalesRepRefusalCode,
  SalesRepStanding,
} from '#shared/types/identity-refusal';
import type { SalesRepProfile } from '#shared/types/sales-rep';
import * as authService from '../../services/auth';
import { getSalesRep } from '../../services/sales-rep';
import { resolveBuyerMarket } from '../../utils/buyer-market-resolver';
import {
  type BuyerMarketResolution,
  NO_MARKET_MOVE,
} from '../../utils/buyer-market';
import {
  getSalesRepCompanyCookie,
  getSalesRepOwnCookie,
} from '../../utils/cookies';
import { appErrorCodeOf } from '../../utils/errors';
import { ANONYMOUS_PAGE_IDENTITY } from '#shared/utils/page-identity';
import { logger } from '../../utils/logger';
import { renderedIdentityOf } from '../../utils/page-identity';
import { requireOwnSignIn, salesRepClaimsOf } from '../../utils/sales-rep';
import { recordEndedSession } from '../../utils/sales-rep-renewal';
import type { AuthTokens, SessionState } from '../../utils/session';

type RefusedSession = Extract<SessionState, { status: 'refused' }>;

/** Geins refused the rep's customer session itself, not just this read. */
function refusalOf(error: unknown): SalesRepRefusalCode | null {
  const code = appErrorCodeOf(error);
  return code === ErrorCode.SALES_REP_CUSTOMER_GONE ||
    code === ErrorCode.SALES_REP_INACTIVE
    ? code
    : null;
}

/**
 * The rep's profile, or null when the call failed or Geins answered none.
 * Throws when Geins refused the customer session the token speaks for.
 */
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
    if (refusalOf(error)) throw error;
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
async function customerSession(
  event: H3Event,
  token: string,
  ownToken: string | undefined,
) {
  const payload = decodeJwtPayload(token) ?? {};
  const exp = Number(payload.exp);
  let salesRep: SalesRepProfile | null;
  let buyerMarket: BuyerMarketResolution;
  try {
    [buyerMarket, salesRep] = await Promise.all([
      resolveBuyerMarket(event, token).catch(() => NO_MARKET_MOVE),
      salesRepFor(event, token),
    ]);
  } catch (error) {
    const code = refusalOf(error);
    if (!code) throw error;
    return refusedInSession(event, token, code);
  }
  const answer = {
    user: {
      username: payload[NAME_CLAIM] as string | undefined,
      customerType: payload.CustomerType as string | undefined,
      memberId: payload.MemberId as string | undefined,
    },
    expiresAt: Number.isFinite(exp) ? new Date(exp * 1000).toISOString() : null,
    ...buyerMarket,
  };
  // Without the rep read, the rep still shops for the company this load.
  if (!salesRep) return answer;
  // A session's claims never carry the rep's own company; its own login does.
  return ownToken
    ? {
        ...answer,
        salesRep: {
          ...salesRep,
          buysForOwnCompany:
            salesRepClaimsOf(ownToken)?.buysForOwnCompany === true,
        },
      }
    : { ...answer, salesRep };
}

async function answerFor(event: H3Event) {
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

  const decided = await resolveSession(event);
  if (decided?.status === 'refused') {
    return withStanding(
      event,
      decided.own,
      await ownPair(event, decided.own, decided.rotation),
      refusedStanding(decided.code, decided.company),
    );
  }

  const tokens = await optionalAuth(event);

  if (!tokens) {
    return { user: null };
  }

  if (salesRepClaimsOf(tokens.authToken)?.sessionCompanyId) {
    return customerSession(
      event,
      tokens.authToken,
      decided?.status === 'active' ? decided.own?.authToken : undefined,
    );
  }

  const rotation = decided?.status === 'active' ? decided.rotation : undefined;
  return withStanding(
    event,
    tokens,
    await ownPair(event, tokens, rotation),
    {},
  );
}

/** The answer, and the identity the page is rendered for, which it sends with every write. */
export default defineEventHandler(async (event) => {
  const answer = await answerFor(event);
  return { identity: renderedIdentityOf(event), ...answer };
});

/**
 * The answer for a sign-in's own pair: a buyer, a rep, or a rep who also
 * buys. Clears the auth cookies when Geins no longer knows the sign-in.
 */
async function ownPair(
  event: H3Event,
  tokens: AuthTokens,
  rotation: AuthResponse | undefined,
) {
  // crm.auth.getUser renews on its own below EXPIRES_SOON_SECONDS and the new
  // pair would be lost with the response, consuming the browser's refresh
  // token. A request that rotated already holds the user; one that could not
  // rotate a token that close to expiry answers signed out for this load.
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
          ? { ...answer, ...NO_MARKET_MOVE, salesRep }
          : {
              ...answer,
              ...NO_MARKET_MOVE,
              salesRepUnavailable: true as const,
            };
      }

      // Re-affirm the market on session restore, so a stale `market-id` (from
      // a previous session, or after the company's markets changed) heals.
      // crm.auth.getUser returns the JWT-decoded shape without
      // availableChannels, so the resolver reads the user itself.
      const [buyerMarket, salesRep] = await Promise.all([
        resolveBuyerMarket(event, tokens.authToken).catch(() => NO_MARKET_MOVE),
        rep ? salesRepFor(event, tokens.authToken) : null,
      ]);
      // A rep who also buys stays a plain buyer when the rep read fails.
      return salesRep
        ? { ...answer, ...buyerMarket, salesRep }
        : { ...answer, ...buyerMarket };
    }
  } catch {
    // getUser failed — session invalid
  }

  // Failed — clear cookies
  clearAuthCookies(event);

  // The page renders signed out, and holds no sign-in from here on.
  return { user: null, identity: ANONYMOUS_PAGE_IDENTITY };
}

/** What this request refused, named from the session's company. */
function refusedStanding(
  code: SalesRepRefusalCode,
  company: RefusedSession['company'],
): SalesRepStanding {
  const ref = { companyId: company.id, name: company.name };
  return {
    salesRepRefusal: code,
    salesRepRefusedCompany: ref,
    ...(code === 'SALES_REP_CUSTOMER_GONE' ? { salesRepLost: ref } : {}),
    ...(code === 'SALES_REP_INACTIVE'
      ? { salesRepInactive: true as const }
      : {}),
  };
}

/** What earlier requests found, kept in the company cookie. */
function cookieStanding(event: H3Event): SalesRepStanding {
  const mark = getSalesRepCompanyCookie(event);
  if (mark?.state === 'lost') {
    return { salesRepLost: { companyId: mark.id, name: mark.name } };
  }
  if (mark?.state === 'inactive') return { salesRepInactive: true };
  return {};
}

/**
 * A rep who also buys chooses where to work after every sign-in, as any rep
 * does: its own company or a customer. Read from the token, so it holds when
 * the rep read fails too.
 */
function choosingStanding(event: H3Event, ownToken: string): SalesRepStanding {
  return salesRepClaimsOf(ownToken)?.buysForOwnCompany &&
    !getSalesRepOwnCookie(event)
    ? { salesRepChoosing: true }
    : {};
}

/**
 * A rep's answer with what it has to choose again for. On the request that
 * found the loss, the cookie it carried still says active: this request's
 * refusal wins over it.
 */
function withStanding<T extends object>(
  event: H3Event,
  own: AuthTokens,
  answer: T,
  refused: SalesRepStanding,
): T & SalesRepStanding {
  if (!salesRepClaimsOf(own.authToken) || !('user' in answer) || !answer.user) {
    return answer;
  }
  return {
    ...answer,
    ...cookieStanding(event),
    ...choosingStanding(event, own.authToken),
    ...refused,
  };
}

/**
 * The session read found the customer session refused: answered from the
 * rep's own pair, as the next request will be.
 */
async function refusedInSession(
  event: H3Event,
  token: string,
  code: SalesRepRefusalCode,
) {
  if (code === 'SALES_REP_CUSTOMER_GONE') recordEndedSession(token);
  const companyId = salesRepClaimsOf(token)?.sessionCompanyId ?? '';
  const mark = getSalesRepCompanyCookie(event);
  const company = {
    id: companyId,
    name: mark?.id === companyId ? mark.name : null,
  };
  const own = await requireOwnSignIn(event);
  return withStanding(
    event,
    own,
    await ownPair(event, own, undefined),
    refusedStanding(code, company),
  );
}
