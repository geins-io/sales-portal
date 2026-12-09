/**
 * The identity a page was rendered for, and the guard that refuses a write
 * from a page rendered for someone else: another tab signed in, out, or
 * switched customer, and the cookies are the whole browser's.
 */

import { createHash } from 'node:crypto';
import { getHeader, type H3Error, type H3Event } from 'h3';
import type { IdentityNow } from '#shared/types/identity-refusal';
import {
  ANONYMOUS_PAGE_IDENTITY,
  PAGE_IDENTITY_HEADER,
} from '#shared/utils/page-identity';
import { decodeJwtPayload } from './auth';
import { getSalesRepCompanyCookie } from './cookies';
import { createIdentityChangedError } from './errors';
import { lostCompanyOf, salesRepClaimsOf } from './sales-rep';
import {
  getSessionToken,
  salesRepRefusal,
  sessionTokenOrRefuse,
} from './session';

/** Per person; the token's `MemberId` is per company. As `buyerIdOf`. */
const SID_CLAIM = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/sid';
const NAME_CLAIM = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name';

/** The company part of a sign-in that is in no rep's customer session. */
const OWN = 'own';
/** The company part of a rep who has chosen no customer. */
const NONE = 'none';

/**
 * Non-GET routes that read no session, plus the ones that change it on
 * purpose. Every other write is guarded, a new route included.
 */
const EXEMPT = [
  '/api/auth/',
  '/api/sales-rep/session',
  '/api/sales-rep/own-company',
  '/api/internal/',
  '/api/newsletter/',
  '/api/external/',
];

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const PART = /^[0-9a-f]{16}$/;

function hashed(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}

const companyPart = (companyId: string) => hashed(`c:${companyId}`);

/** The sid and the company part, the same claims `buyerIdOf` reads. */
function partsOf(token: string): { sid: string; company: string } | null {
  const sid = decodeJwtPayload(token)?.[SID_CLAIM];
  if (typeof sid !== 'string' || sid === '') return null;
  const rep = salesRepClaimsOf(token);
  if (rep?.sessionCompanyId) {
    return { sid, company: `c:${rep.sessionCompanyId}` };
  }
  return { sid, company: rep && !rep.buysForOwnCompany ? NONE : OWN };
}

/**
 * Opaque: `anon`, or a hash of the person and one of the company. Null for a
 * sign-in with no sid, which is never checked.
 */
export function pageIdentityOf(token: string | undefined): string | null {
  if (!token) return ANONYMOUS_PAGE_IDENTITY;
  const parts = partsOf(token);
  return parts ? `${hashed(parts.sid)}.${hashed(parts.company)}` : null;
}

/**
 * The identity a page rendered now is for, as `/api/auth/me` answers it. A
 * refused customer session renders the rep's own pair; an expired sign-in
 * renders none, so nothing it sends is compared.
 *
 * Must agree with `currentPageToken` for the same cookies, or a page is told
 * another tab changed who is signed in when nothing did. Guarded by
 * tests/server/page-identity-agrees-with-itself.test.ts. A reload after a
 * sign-out cannot loop because of that, and because a page with no auth
 * cookie renders `anon` (tests/server/identity-signed-out-roundtrip.test.ts)
 * and a signed-in page is never kept by a shared cache (cache-headers.test.ts,
 * "marks a page request with a session as uncacheable").
 */
export function renderedIdentityOf(event: H3Event): string | null {
  const session = event.context.session;
  if (session?.status === 'refused') {
    return pageIdentityOf(session.own.authToken);
  }
  if (session?.status === 'expired') return null;
  return pageIdentityOf(getSessionToken(event));
}

/**
 * The token to compare a page with, or null when there is nothing to compare:
 * no session was decided, or the sign-in expired (the route answers
 * `SESSION_EXPIRED` as before). Throws the refusal of a rep's customer session
 * that cannot speak, which is what the route would answer.
 *
 * Must agree with `renderedIdentityOf` for the same cookies; guarded by
 * tests/server/page-identity-agrees-with-itself.test.ts.
 */
export function currentPageToken(
  event: H3Event,
): { token: string | undefined } | null {
  const session = event.context.session;
  if (!session || session.status === 'expired') return null;
  return { token: sessionTokenOrRefuse(event) };
}

function nameOf(token: string): string {
  const name = decodeJwtPayload(token)?.[NAME_CLAIM];
  return typeof name === 'string' ? name : '';
}

/** Who the browser is now. A rep's name is its sign-in name, the email. */
function identityNowOf(event: H3Event, token: string | undefined): IdentityNow {
  if (!token) return { kind: 'signed-out' };
  const rep = salesRepClaimsOf(token);
  if (rep?.sessionCompanyId) {
    const mark = getSalesRepCompanyCookie(event);
    return {
      kind: 'customer',
      companyId: rep.sessionCompanyId,
      name: mark?.id === rep.sessionCompanyId ? (mark.name ?? '') : '',
    };
  }
  if (rep && !rep.buysForOwnCompany)
    return { kind: 'rep', name: nameOf(token) };
  return { kind: 'buyer', name: nameOf(token) };
}

/** The page's own customer session, gone since: the rep's lost-access answer. */
function lostThePagesCompany(
  event: H3Event,
  page: [string, string],
  token: string,
): boolean {
  const parts = partsOf(token);
  if (!parts || hashed(parts.sid) !== page[0]) return false;
  if (parts.company !== OWN && parts.company !== NONE) return false;
  const lost = lostCompanyOf(event);
  return lost !== null && companyPart(lost.companyId) === page[1];
}

/**
 * The refusal for a page rendered as `page` when the browser is `token` now,
 * or null when they are the same, or when either cannot be compared.
 */
export function identityChangeOf(
  event: H3Event,
  page: string,
  token: string | undefined,
): H3Error | null {
  const current = pageIdentityOf(token);
  if (current === null || current === page) return null;
  if (page !== ANONYMOUS_PAGE_IDENTITY) {
    const parts = page.split('.');
    if (parts.length !== 2 || !parts.every((part) => PART.test(part))) {
      return null;
    }
    if (token && lostThePagesCompany(event, parts as [string, string], token)) {
      return salesRepRefusal('SALES_REP_CUSTOMER_GONE');
    }
  }
  return createIdentityChangedError(identityNowOf(event, token));
}

/** Refuses a write sent from a page rendered for another identity. */
export function guardPageIdentity(event: H3Event): void {
  if (SAFE_METHODS.has(event.method.toUpperCase())) return;
  const [path = ''] = event.path.split('?');
  if (!path.startsWith('/api/')) return;
  if (EXEMPT.some((prefix) => path.startsWith(prefix))) return;
  const page = getHeader(event, PAGE_IDENTITY_HEADER);
  if (!page) return;
  const current = currentPageToken(event);
  if (!current) return;
  const refusal = identityChangeOf(event, page, current.token);
  if (refusal) throw refusal;
}

/** For the exempt-list test. */
export const IDENTITY_GUARD_EXEMPT: readonly string[] = EXEMPT;
