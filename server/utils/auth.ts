import type { H3Event } from 'h3';
import type { AuthResponse } from '@geins/types';
import { GeinsCustomerType } from '@geins/types';
import { logger } from './logger';
import { rotateOnce } from './refresh-rotation';
import {
  clearCartCookie,
  clearSalesRepCookies,
  clearSalesRepSessionCookie,
  getSalesRepCompanyCookie,
  getSalesRepSessionCookie,
  setCartCookie,
  setSalesRepCompanyCookie,
  setSalesRepSessionCookie,
} from './cookies';
import { switchCartOwner } from './cart-owner';
import { customerSessionFor, isLiveToken, salesRepClaimsOf } from './sales-rep';
import { isEndedSession, renewCustomerSession } from './sales-rep-renewal';
import { salesRepRefusal, sessionTokenOrRefuse } from './session';
import type { AuthTokens, SessionState } from './session';

/**
 * `@geins/crm` renews the refresh token inside `getUser` when the auth token
 * has less than this left, and its caller never sees the new pair. The SDK
 * does not export the value; `tests/server/utils/sdk-expires-soon.test.ts`
 * pins it to the installed version.
 */
export const EXPIRES_SOON_SECONDS = 90;

/** Whole seconds left on a token, as the SDK counts them; NaN when unreadable. */
function secondsLeft(token: string): number {
  return Number(decodeJwtPayload(token)?.exp) - Math.floor(Date.now() / 1000);
}

export function isExpiringSoon(token: string): boolean {
  return secondsLeft(token) < EXPIRES_SOON_SECONDS;
}

function isRotated(result: AuthResponse | undefined): result is AuthResponse & {
  tokens: { token: string; refreshToken: string };
} {
  return Boolean(
    result?.succeeded && result.tokens?.token && result.tokens.refreshToken,
  );
}

async function decideSession(
  event: H3Event,
): Promise<SessionState | undefined> {
  const { authToken, refreshToken } = getAuthCookies(event);

  // Impersonation (login-as) tokens come without a refresh token.
  if (authToken && !refreshToken) {
    return { status: 'active', tokens: { authToken, refreshToken: '' } };
  }
  if (authToken && refreshToken && !isExpiringSoon(authToken)) {
    return { status: 'active', tokens: { authToken, refreshToken } };
  }
  if (!refreshToken) return { status: 'anonymous' };

  let rotation: AuthResponse | undefined;
  try {
    rotation = await rotateOnce(refreshToken, event);
  } catch (error) {
    // @geins/crm answers every refresh failure, a Geins outage included, with
    // { succeeded: false }; a throw comes from our own layer and says nothing
    // about the session.
    logger.warn('Session not decided: refresh threw', {
      hostname: event.context.tenant?.hostname,
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }

  if (!isRotated(rotation)) {
    // A refused early renewal leaves a token that still works: a Geins hiccup
    // or a dropped response must not sign the buyer out. The request after it
    // runs out decides.
    if (authToken && secondsLeft(authToken) > 0) {
      return { status: 'active', tokens: { authToken, refreshToken } };
    }
    clearAuthCookies(event);
    return { status: 'expired' };
  }

  setAuthCookies(event, {
    token: rotation.tokens.token,
    refreshToken: rotation.tokens.refreshToken,
    expiresIn: rotation.tokens.expiresIn,
  });
  return {
    status: 'active',
    tokens: {
      authToken: rotation.tokens.token,
      refreshToken: rotation.tokens.refreshToken,
    },
    rotation,
  };
}

type ActiveSession = Extract<SessionState, { status: 'active' }>;

/**
 * Ends a customer session that can no longer come back. The browser's cart is
 * noted for the lost company and the cart cookie becomes the own pair's noted
 * cart, or none, as at a switch. The company cookie keeps what happened, for
 * the page loads that follow.
 */
function endCustomerSession(
  event: H3Event,
  state: ActiveSession,
  sessionToken: string,
  code: 'SALES_REP_CUSTOMER_GONE' | 'SALES_REP_INACTIVE',
): SessionState {
  const company = companyOf(event, sessionToken);
  clearSalesRepSessionCookie(event);
  setSalesRepCompanyCookie(event, {
    ...company,
    state: code === 'SALES_REP_CUSTOMER_GONE' ? 'lost' : 'inactive',
  });
  const cartId = switchCartOwner(event, sessionToken, state.tokens.authToken);
  if (cartId) setCartCookie(event, cartId);
  else clearCartCookie(event);
  return refused(state, code, company);
}

/** The session's company, named from the company cookie when it is the same one. */
function companyOf(
  event: H3Event,
  sessionToken: string,
): { id: string; name: string | null } {
  const id = salesRepClaimsOf(sessionToken)?.sessionCompanyId ?? '';
  const mark = getSalesRepCompanyCookie(event);
  return { id, name: mark?.id === id ? mark.name : null };
}

function refused(
  state: ActiveSession,
  code: Extract<SessionState, { status: 'refused' }>['code'],
  company: { id: string; name: string | null },
): SessionState {
  return {
    status: 'refused',
    code,
    own: state.tokens,
    company,
    ...(state.rotation ? { rotation: state.rotation } : {}),
  };
}

async function renewOnTop(
  event: H3Event,
  state: ActiveSession,
  sessionToken: string,
): Promise<SessionState> {
  const own = state.tokens;
  try {
    const outcome = await renewCustomerSession(
      event,
      own.authToken,
      sessionToken,
    );
    if (outcome.kind === 'refused') {
      return endCustomerSession(event, state, sessionToken, outcome.code);
    }
    setSalesRepSessionCookie(event, outcome.token);
    setSalesRepCompanyCookie(event, {
      id: outcome.company.id,
      state: 'active',
      name: outcome.company.name,
    });
    return {
      ...state,
      tokens: { authToken: outcome.token, refreshToken: '' },
      own,
    };
  } catch (error) {
    logger.warn('Customer session not renewed', {
      hostname: event.context.tenant?.hostname,
      error: error instanceof Error ? error.message : String(error),
    });
    // As own rotation: a session with time left still works.
    if (isLiveToken(sessionToken)) {
      return {
        ...state,
        tokens: { authToken: sessionToken, refreshToken: '' },
        own,
      };
    }
    return refused(
      state,
      'SALES_REP_SESSION_UNAVAILABLE',
      companyOf(event, sessionToken),
    );
  }
}

/**
 * Puts a rep's customer session on top of an active own pair: as it is,
 * renewed for the same company, or refused. Deletes a session cookie that can
 * never count for it.
 */
async function onTopOfOwnPair(
  event: H3Event,
  state: SessionState,
): Promise<SessionState> {
  if (state.status !== 'active') return state;
  const sessionToken = getSalesRepSessionCookie(event);
  const verdict = customerSessionFor(state.tokens.authToken, sessionToken);
  if (verdict === 'ignore' || !sessionToken) return state;
  if (verdict === 'drop') {
    clearSalesRepCookies(event);
    return state;
  }
  if (isEndedSession(sessionToken)) {
    return endCustomerSession(
      event,
      state,
      sessionToken,
      'SALES_REP_CUSTOMER_GONE',
    );
  }
  if (verdict === 'renew') return renewOnTop(event, state, sessionToken);
  return {
    ...state,
    tokens: { authToken: sessionToken, refreshToken: '' },
    own: state.tokens,
  };
}

/**
 * Decides the session once per request and leaves it on `event.context`.
 * Rotates when the auth cookie is gone or about to expire; never throws.
 * `undefined` means not decided, and the request cookie stays the source.
 */
export async function resolveSession(
  event: H3Event,
): Promise<SessionState | undefined> {
  if (event.context.session) return event.context.session;
  const decided = await decideSession(event);
  if (!decided) return undefined;
  const session = await onTopOfOwnPair(event, decided);
  event.context.session = session;
  return session;
}

function tokensOf(
  event: H3Event,
  session: SessionState | undefined,
): AuthTokens | null {
  if (session?.status === 'refused') throw salesRepRefusal(session.code);
  if (session) return session.status === 'active' ? session.tokens : null;
  const { authToken, refreshToken } = getAuthCookies(event);
  if (!authToken) return null;
  const speaking = sessionTokenOrRefuse(event) ?? authToken;
  return speaking === authToken
    ? { authToken, refreshToken: refreshToken ?? '' }
    : { authToken: speaking, refreshToken: '' };
}

/**
 * The session tokens for an authenticated API route:
 * ```ts
 * const { authToken, refreshToken } = await requireAuth(event);
 * ```
 *
 * @throws 401 SESSION_EXPIRED when Geins refused the refresh — the only code
 *   the client redirects to login on; a rep refusal while the rep's customer
 *   session cannot speak; 401 UNAUTHORIZED otherwise
 */
export async function requireAuth(event: H3Event): Promise<AuthTokens> {
  const session = await resolveSession(event);
  if (session?.status === 'expired') {
    throw createAppError(ErrorCode.SESSION_EXPIRED, 'Session expired');
  }
  const tokens = tokensOf(event, session);
  if (!tokens) {
    throw createAppError(ErrorCode.UNAUTHORIZED, 'Authentication required');
  }
  return tokens;
}

/**
 * Like requireAuth but returns null instead of throwing when not authenticated.
 * Useful for routes that work for both authenticated and anonymous users.
 * Still throws a rep refusal: anonymous instead would be someone else too.
 */
export async function optionalAuth(event: H3Event): Promise<AuthTokens | null> {
  return tokensOf(event, await resolveSession(event));
}

/**
 * Extracts the customer type from the current user's JWT payload.
 * Returns undefined for anonymous users and invalid tokens.
 *
 * The claim is `CustomerType`, PascalCase, and its value is a numeric enum:
 * 1 is a private person, 2 an organisation, and 0 means unset.
 */
export async function getCustomerType(
  event: H3Event,
): Promise<GeinsCustomerType | undefined> {
  const auth = await optionalAuth(event);
  if (!auth) {
    return undefined;
  }

  try {
    const payload = decodeJwtPayload(auth.authToken);
    if (payload?.CustomerType === undefined || payload.CustomerType === null) {
      return undefined;
    }

    switch (String(payload.CustomerType).trim()) {
      case '1':
        return GeinsCustomerType.PersonType;
      case '2':
        return GeinsCustomerType.OrganizationType;
      default:
        return undefined;
    }
  } catch {
    return undefined;
  }
}

export function decodeJwtPayload(
  token: string,
): Record<string, unknown> | null {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    // Claims are UTF-8; atob would read each byte of å, ä, ö as a character.
    // base64url decoding also accepts standard base64 with padding.
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}
