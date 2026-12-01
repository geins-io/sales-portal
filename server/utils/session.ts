import type { H3Event } from 'h3';
import type { AuthResponse } from '@geins/types';
import { getAuthCookies, getSalesRepSessionCookie } from './cookies';
import { customerSessionFor } from './sales-rep';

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
    };

/**
 * The rep's customer-session token, when it counts for `ownToken`. Reads
 * cookies only; deleting a session that can never count is `resolveSession`'s.
 */
export function customerSessionToken(
  event: H3Event,
  ownToken: string | undefined,
): string | undefined {
  const token = getSalesRepSessionCookie(event);
  return customerSessionFor(ownToken, token) === 'use' ? token : undefined;
}

/** The tokens a request speaks with, given the own pair: a customer session on top when it counts. */
export function withCustomerSession(
  event: H3Event,
  own: AuthTokens,
): { tokens: AuthTokens; own?: AuthTokens } {
  const sessionToken = customerSessionToken(event, own.authToken);
  if (!sessionToken) return { tokens: own };
  return { tokens: { authToken: sessionToken, refreshToken: '' }, own };
}

/**
 * The user token this request speaks to the Merchant API with. Every consumer
 * reads it here rather than from the cookie: after a rotation the request
 * cookie still holds the old value, or none.
 */
export function getSessionToken(event: H3Event): string | undefined {
  const session = event.context?.session;
  if (session) {
    return session.status === 'active' ? session.tokens.authToken : undefined;
  }
  const { authToken } = getAuthCookies(event);
  return customerSessionToken(event, authToken) ?? authToken;
}
