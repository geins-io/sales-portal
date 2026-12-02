import type { H3Event } from 'h3';
import { LRUCache } from 'lru-cache';
import type { SalesRepSessionCompany } from '#shared/types/sales-rep';
import { startSalesRepSession } from '../services/sales-rep';
import { ErrorCode, appErrorCodeOf } from './errors';
import { ROTATION_GRACE_MS } from './refresh-rotation';
import { hashToken } from './request-identity';
import { salesRepClaimsOf } from './sales-rep';
import { createSingleFlight } from './single-flight';

/** How long a settled renewal answers for the session token it replaced. */
export const RENEWAL_GRACE_MS = ROTATION_GRACE_MS;

export type RenewalOutcome =
  | { kind: 'renewed'; token: string; company: SalesRepSessionCompany }
  | {
      kind: 'refused';
      code: 'SALES_REP_CUSTOMER_GONE' | 'SALES_REP_INACTIVE';
    };

const renewals = createSingleFlight<RenewalOutcome>(RENEWAL_GRACE_MS);

/** A refusal that says the session cannot come back; anything else is transient. */
function definitiveRefusal(error: unknown): RenewalOutcome | null {
  const code = appErrorCodeOf(error);
  // startSalesRepSession answers a company that is no longer the rep's as 404.
  if (
    code === ErrorCode.NOT_FOUND ||
    code === ErrorCode.SALES_REP_CUSTOMER_GONE
  ) {
    return { kind: 'refused', code: 'SALES_REP_CUSTOMER_GONE' };
  }
  if (code === ErrorCode.SALES_REP_INACTIVE) {
    return { kind: 'refused', code: 'SALES_REP_INACTIVE' };
  }
  return null;
}

/**
 * A new customer session for the company of `sessionToken`, started with the
 * rep's own token, once however many requests carry the same old token: an
 * SSR render, its hops and the browser's parallel fetches get one session.
 * A definitive refusal is kept for the grace window too; a transient failure
 * throws and is not kept, so the next request tries again.
 */
export function renewCustomerSession(
  event: H3Event,
  ownToken: string,
  sessionToken: string,
): Promise<RenewalOutcome> {
  const companyId = salesRepClaimsOf(sessionToken)?.sessionCompanyId;
  if (!companyId) {
    return Promise.reject(new Error('Not a customer session'));
  }
  const key = `${event.context.tenant?.hostname ?? ''}:${hashToken(sessionToken)}`;
  return renewals(key, async () => {
    try {
      const started = await startSalesRepSession(event, ownToken, companyId);
      return {
        kind: 'renewed',
        token: started.token,
        company: started.company,
      };
    } catch (error) {
      const refused = definitiveRefusal(error);
      if (refused) return refused;
      throw error;
    }
  });
}

/**
 * Customer sessions Geins has answered `SalesRepSessionEnded` for, by token
 * hash. The request after it ends the session with no API call. Per process:
 * another instance finds out from its own first call.
 */
const endedSessions = new LRUCache<string, true>({
  max: 5000,
  ttl: 60 * 60 * 1000,
});

export function recordEndedSession(sessionToken: string): void {
  endedSessions.set(hashToken(sessionToken), true);
}

export function isEndedSession(sessionToken: string): boolean {
  return endedSessions.has(hashToken(sessionToken));
}
