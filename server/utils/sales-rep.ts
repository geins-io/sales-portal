import type { H3Event } from 'h3';
import type { SalesRepCompanyRef } from '#shared/types/identity-refusal';
import { EXPIRES_SOON_SECONDS, decodeJwtPayload, resolveSession } from './auth';
import { getAuthCookies, getSalesRepCompanyCookie } from './cookies';
import { ErrorCode, createAppError } from './errors';
import type { AuthTokens } from './session';

const SID_CLAIM = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid';

export interface SalesRepClaims {
  salesRepId: string;
  /** The token also carries a `MemberId`: the rep is a buyer of their own company. */
  buysForOwnCompany: boolean;
  /** A customer session: the company the rep works for; its `MemberId` is not the rep's own. */
  sessionCompanyId: string | null;
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

/**
 * The rep a sign-in or customer-session token belongs to, read from its
 * claims with no API call. Geins leaves `SalesRepId` empty for a rep or
 * organisation deactivated before sign-in; that reads as no rep.
 */
export function salesRepClaimsOf(
  token: string | undefined,
): SalesRepClaims | null {
  if (!token) return null;
  const payload = decodeJwtPayload(token);
  if (!nonEmpty(payload?.SalesRepId)) return null;
  const memberId = nonEmpty(payload.MemberId) ? payload.MemberId : null;
  const inSession = payload.SalesRepSession === 'True';
  return {
    salesRepId: payload.SalesRepId,
    buysForOwnCompany: !inSession && memberId !== null,
    sessionCompanyId: inSession ? memberId : null,
  };
}

/** A rep who buys for no company: Geins refuses every buyer call for this token. */
export function isRepOnlyToken(token: string | undefined): boolean {
  const claims = salesRepClaimsOf(token);
  return (
    claims !== null && !claims.buysForOwnCompany && !claims.sessionCompanyId
  );
}

/** Whole seconds left on a token; NaN when it has no readable end. */
function secondsLeftOn(token: string | undefined): number {
  if (!token) return Number.NaN;
  const exp = decodeJwtPayload(token)?.exp;
  if (typeof exp !== 'number') return Number.NaN;
  return exp - Math.floor(Date.now() / 1000);
}

export function isLiveToken(token: string | undefined): boolean {
  return secondsLeftOn(token) > 0;
}

/**
 * Whether a customer-session token may speak for the rep signed in with
 * `ownToken`. `renew`: this rep's session with less than 90 s left, or already
 * over, however long ago: Geins starts a new one for the same company.
 * `drop`: it can never count (another login's, not a session, no readable
 * end). `ignore`: nothing to compare it with, so leave it.
 *
 * The sid is the person, not the sign-in (measured): a new sign-in of the same
 * rep keeps its session.
 */
export function customerSessionFor(
  ownToken: string | undefined,
  sessionToken: string | undefined,
): 'use' | 'renew' | 'drop' | 'ignore' {
  if (!sessionToken || !ownToken) return 'ignore';
  const session = decodeJwtPayload(sessionToken);
  const own = decodeJwtPayload(ownToken);
  const sameRep =
    nonEmpty(own?.SalesRepId) &&
    own.SalesRepId === session?.SalesRepId &&
    nonEmpty(own[SID_CLAIM]) &&
    own[SID_CLAIM] === session[SID_CLAIM];
  const isSession = Boolean(salesRepClaimsOf(sessionToken)?.sessionCompanyId);
  const left = secondsLeftOn(sessionToken);
  if (!isSession || !sameRep || Number.isNaN(left)) return 'drop';
  return left < EXPIRES_SOON_SECONDS ? 'renew' : 'use';
}

/**
 * The rep's own pair, also while a customer session speaks for the request or
 * is refused. Only the routes that act for the rep itself read it: the
 * picker's, starting a session, and `/api/auth/me`.
 *
 * @throws 401 SESSION_EXPIRED when the own login could not be renewed;
 *   401 UNAUTHORIZED without a sign-in
 */
export async function requireOwnSignIn(event: H3Event): Promise<AuthTokens> {
  const session = await resolveSession(event);
  if (session?.status === 'expired') {
    throw createAppError(ErrorCode.SESSION_EXPIRED, 'Session expired');
  }
  if (session?.status === 'refused') return session.own;
  if (session?.status === 'active') return session.own ?? session.tokens;
  const { authToken, refreshToken } = getAuthCookies(event);
  if (!session && authToken) {
    return { authToken, refreshToken: refreshToken ?? '' };
  }
  throw createAppError(ErrorCode.UNAUTHORIZED, 'Authentication required');
}

/**
 * The signed-in rep's own token; anyone else is refused. The rep's own reads
 * never use a customer session, which ends (and refuses every call) before the
 * rep's own login does.
 */
export async function requireSalesRep(event: H3Event): Promise<string> {
  const { authToken } = await requireOwnSignIn(event);
  const claims = salesRepClaimsOf(authToken);
  if (!claims || claims.sessionCompanyId) {
    throw createAppError(ErrorCode.FORBIDDEN, 'Sales rep only');
  }
  return authToken;
}

/**
 * The own pair of a rep who also buys for its own company; anyone else is
 * refused. Also while a customer session speaks for the request or is refused.
 */
export async function requireRepWhoBuys(event: H3Event): Promise<AuthTokens> {
  const own = await requireOwnSignIn(event);
  if (!salesRepClaimsOf(own.authToken)?.buysForOwnCompany) {
    throw createAppError(ErrorCode.FORBIDDEN, 'Not a rep who buys');
  }
  return own;
}

/**
 * The company this browser's rep lost access to, until it starts a new
 * session. On the request that found the loss, the cookie it carried still
 * says active: this request's refusal answers.
 */
export function lostCompanyOf(event: H3Event): SalesRepCompanyRef | null {
  const session = event.context?.session;
  if (session?.status === 'refused') {
    return session.code === 'SALES_REP_CUSTOMER_GONE'
      ? { companyId: session.company.id, name: session.company.name }
      : null;
  }
  const mark = getSalesRepCompanyCookie(event);
  return mark?.state === 'lost'
    ? { companyId: mark.id, name: mark.name }
    : null;
}
