import type { H3Event } from 'h3';
import { decodeJwtPayload, requireAuth } from './auth';

export interface SalesRepClaims {
  salesRepId: string;
  /** The token also carries a `MemberId`: the rep is a buyer of their own company. */
  buysForOwnCompany: boolean;
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

/**
 * The rep a sign-in token belongs to, read from its claims with no API call.
 * Geins leaves `SalesRepId` empty for a rep or organisation deactivated
 * before sign-in; that reads as no rep.
 */
export function salesRepClaimsOf(
  token: string | undefined,
): SalesRepClaims | null {
  if (!token) return null;
  const payload = decodeJwtPayload(token);
  if (!nonEmpty(payload?.SalesRepId)) return null;
  return {
    salesRepId: payload.SalesRepId,
    buysForOwnCompany: nonEmpty(payload.MemberId),
  };
}

/** A rep who buys for no company: Geins refuses every buyer call for this token. */
export function isRepOnlyToken(token: string | undefined): boolean {
  const claims = salesRepClaimsOf(token);
  return claims !== null && !claims.buysForOwnCompany;
}

/** The signed-in rep's token; anyone else is refused. */
export async function requireSalesRep(event: H3Event): Promise<string> {
  const { authToken } = await requireAuth(event);
  if (!salesRepClaimsOf(authToken)) {
    throw createAppError(ErrorCode.FORBIDDEN, 'Sales rep only');
  }
  return authToken;
}
