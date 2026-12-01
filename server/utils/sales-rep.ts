import type { H3Event } from 'h3';
import { decodeJwtPayload, requireAuth } from './auth';
import { getAuthCookies } from './cookies';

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

/**
 * Whether a customer-session token may speak for the rep signed in with
 * `ownToken`. `drop`: it can never count (another login's, not a session, or
 * its hour is over). `ignore`: nothing to compare it with, so leave it.
 */
export function customerSessionFor(
  ownToken: string | undefined,
  sessionToken: string | undefined,
): 'use' | 'drop' | 'ignore' {
  if (!sessionToken || !ownToken) return 'ignore';
  const session = decodeJwtPayload(sessionToken);
  const own = decodeJwtPayload(ownToken);
  const live = Number(session?.exp) > Math.floor(Date.now() / 1000);
  const sameRep =
    nonEmpty(own?.SalesRepId) &&
    own.SalesRepId === session?.SalesRepId &&
    nonEmpty(own[SID_CLAIM]) &&
    own[SID_CLAIM] === session[SID_CLAIM];
  const isSession = Boolean(salesRepClaimsOf(sessionToken)?.sessionCompanyId);
  return isSession && live && sameRep ? 'use' : 'drop';
}

/**
 * The rep's own sign-in token, also while a customer session speaks for the
 * request: the session is never one. Undecided, the auth cookie holds it.
 */
export function ownSignInToken(
  event: H3Event,
  current: string,
): string | undefined {
  const session = event.context?.session;
  if (session?.status === 'active') {
    return (session.own ?? session.tokens).authToken;
  }
  if (!salesRepClaimsOf(current)?.sessionCompanyId) return current;
  const own = getAuthCookies(event).authToken;
  return salesRepClaimsOf(own)?.sessionCompanyId ? undefined : own;
}

/**
 * The signed-in rep's own token; anyone else is refused. The rep's own reads
 * never use a customer session, which ends (and refuses every call) before the
 * rep's own login does.
 */
export async function requireSalesRep(event: H3Event): Promise<string> {
  const { authToken } = await requireAuth(event);
  const own = ownSignInToken(event, authToken);
  if (!own || !salesRepClaimsOf(own)) {
    throw createAppError(ErrorCode.FORBIDDEN, 'Sales rep only');
  }
  return own;
}
