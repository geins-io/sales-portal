import type { H3Event } from 'h3';
import type { AuthResponse } from '@geins/types';
import type { SalesRepRefusalCode } from '#shared/types/identity-refusal';
import { getAuthCookies, getSalesRepSessionCookie } from './cookies';
import { ErrorCode, createAppError } from './errors';
import { customerSessionFor, isLiveToken } from './sales-rep';

export interface AuthTokens {
  authToken: string;
  refreshToken: string;
}

/**
 * The session as decided once per request by `resolveSession`
 * (`server/utils/auth.ts`). Absent on `event.context` means nothing decided it:
 * a path the session middleware skips, or a refresh that failed inside our own
 * layer.
 */
export type SessionState =
  | { status: 'anonymous' }
  | { status: 'expired' }
  | {
      status: 'active';
      tokens: AuthTokens;
      /**
       * A rep's own pair while a customer session speaks in `tokens`. That
       * session has no refresh token, so `tokens.refreshToken` is empty.
       */
      own?: AuthTokens;
      /** The refresh answer, when this request rotated the pair. */
      rotation?: AuthResponse;
    }
  | {
      /**
       * A rep's customer session that cannot speak. Nothing speaks for this
       * request instead, neither the own pair nor anonymous; only the rep's
       * own routes read `own`.
       */
      status: 'refused';
      code: SalesRepRefusalCode;
      own: AuthTokens;
      /** The company of the refused session; its name from the company cookie. */
      company: { id: string; name: string | null };
      rotation?: AuthResponse;
    };

const REFUSAL_CODES: Record<SalesRepRefusalCode, ErrorCode> = {
  SALES_REP_CUSTOMER_GONE: ErrorCode.SALES_REP_CUSTOMER_GONE,
  SALES_REP_INACTIVE: ErrorCode.SALES_REP_INACTIVE,
  SALES_REP_SESSION_UNAVAILABLE: ErrorCode.SALES_REP_SESSION_UNAVAILABLE,
};

export function salesRepRefusal(code: SalesRepRefusalCode) {
  return createAppError(REFUSAL_CODES[code]);
}

/**
 * The rep's customer-session token when it counts for `ownToken`, read from
 * the cookies alone. `refuse`: this rep's session has run out, and only
 * `resolveSession` can renew it. One still live in its last 90 s works, so it
 * is used.
 */
function customerSessionFromCookies(
  event: H3Event,
  ownToken: string | undefined,
): string | 'refuse' | undefined {
  const token = getSalesRepSessionCookie(event);
  const verdict = customerSessionFor(ownToken, token);
  if (verdict === 'use') return token;
  if (verdict !== 'renew') return undefined;
  return isLiveToken(token) ? token : 'refuse';
}

/**
 * The user token this request speaks to Geins with, or none. Throws the
 * refusal while a rep's customer session cannot speak: never the rep's own
 * token, and never anonymous, instead. Every token sent to Geins or keyed in a
 * cache comes from here.
 */
export function sessionTokenOrRefuse(event: H3Event): string | undefined {
  const session = event.context?.session;
  if (session) {
    if (session.status === 'refused') throw salesRepRefusal(session.code);
    return session.status === 'active' ? session.tokens.authToken : undefined;
  }
  const { authToken } = getAuthCookies(event);
  const sessionToken = customerSessionFromCookies(event, authToken);
  if (sessionToken === 'refuse') {
    throw salesRepRefusal('SALES_REP_SESSION_UNAVAILABLE');
  }
  return sessionToken ?? authToken;
}

/**
 * The user token of this request, for what never sends it to Geins: headers
 * and notes. A refused customer session has none.
 */
export function getSessionToken(event: H3Event): string | undefined {
  try {
    return sessionTokenOrRefuse(event);
  } catch {
    return undefined;
  }
}

/** Whether this request speaks as someone, a refused customer session included. */
export function speaksAsSomeone(event: H3Event): boolean {
  try {
    return Boolean(sessionTokenOrRefuse(event));
  } catch {
    return true;
  }
}
