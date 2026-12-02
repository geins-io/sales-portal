import type { H3Event } from 'h3';
import { LRUCache } from 'lru-cache';
import type {
  SalesRepAccess,
  SalesRepCompaniesResponse,
  SalesRepCompany,
  SalesRepProfile,
  SalesRepSessionCompany,
} from '#shared/types/sales-rep';
import { getTenantSDK } from './_sdk';
import { loadQuery } from './graphql/loader';
import { unwrapGraphQL } from './graphql/unwrap';
import { decodeJwtPayload } from '../utils/auth';
import { hashToken } from '../utils/request-identity';
import { salesRepClaimsOf } from '../utils/sales-rep';
import { salesRepRefusalOf } from '../utils/sdk-error';

const NAME_CLAIM = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name';

/** `/api/auth/me` runs on every page render; a rep's profile is read at most once a minute. */
export const SALES_REP_CACHE_TTL_MS = 60_000;

interface CacheEntry {
  profile: SalesRepProfile;
  expires: number;
}

const profiles = new LRUCache<string, CacheEntry>({ max: 5000 });

interface RawCompany {
  id: string;
  name: string;
  customerNumber?: string | null;
}

interface RawSalesRep {
  id: string;
  name: string;
  organization: { id: string; name: string; type: string };
  sessionCompany?: RawCompany | null;
}

/** The merchant API sends an empty string for an unset customer number. */
function companyOf(raw: RawCompany): SalesRepSessionCompany {
  return {
    id: raw.id,
    name: raw.name,
    customerNumber: raw.customerNumber || null,
  };
}

/**
 * The signed-in rep's profile, or null for a token that carries no rep or
 * when Geins answers none. Throws when the call fails. Only an answered
 * profile of the rep's own token is kept, per storefront and token: a
 * customer session is read every time, so a session that ended shows on the
 * next page load and not a minute later.
 */
export async function getSalesRep(
  event: H3Event,
  token: string,
): Promise<SalesRepProfile | null> {
  const claims = salesRepClaimsOf(token);
  if (!claims) return null;

  const cacheable = !claims.sessionCompanyId;
  const key = `${event.context.tenant?.hostname ?? ''}:${hashToken(token)}`;
  const cached = cacheable ? profiles.get(key) : undefined;
  if (cached && cached.expires > Date.now()) return cached.profile;

  const sdk = await getTenantSDK(event);
  // The field takes no channel, language or market arguments and refuses them.
  const raw = await wrapServiceCall(
    () =>
      sdk.core.graphql.query({
        queryAsString: loadQuery('sales-rep/get-sales-rep.graphql'),
        userToken: token,
      }),
    'sales-rep',
  );
  const rep = unwrapGraphQL(raw) as RawSalesRep | null;
  if (!rep) return null;

  const email = decodeJwtPayload(token)?.[NAME_CLAIM];
  const profile: SalesRepProfile = {
    id: rep.id,
    name: rep.name,
    email: typeof email === 'string' ? email : '',
    organization: {
      id: rep.organization.id,
      name: rep.organization.name,
      type: rep.organization.type,
    },
    buysForOwnCompany: claims.buysForOwnCompany,
    sessionCompany: rep.sessionCompany ? companyOf(rep.sessionCompany) : null,
  };
  if (cacheable) {
    profiles.set(key, {
      profile,
      expires: Date.now() + SALES_REP_CACHE_TTL_MS,
    });
  }
  return profile;
}

interface RawSalesRepCompany {
  id: string;
  name: string;
  customerNumber: string | null;
  districtId: string | null;
  districtName: string | null;
  access: SalesRepAccess;
}

function toCompany(raw: RawSalesRepCompany): SalesRepCompany {
  return {
    id: raw.id,
    name: raw.name,
    // The merchant API answers an unset field as an empty string.
    customerNumber: raw.customerNumber || null,
    district:
      raw.districtId && raw.districtName
        ? { id: raw.districtId, name: raw.districtName }
        : null,
    access: raw.access,
  };
}

/**
 * One page of the companies the rep reaches, matched on name and customer
 * number by Geins. `skip` must be a multiple of `take`. Read fresh every
 * time, so a company that moved away is gone.
 */
export async function listSalesRepCompanies(
  event: H3Event,
  token: string,
  page: { search?: string; skip: number; take: number },
): Promise<SalesRepCompaniesResponse> {
  const sdk = await getTenantSDK(event);
  const raw = await wrapServiceCall(
    () =>
      sdk.core.graphql.query({
        queryAsString: loadQuery('sales-rep/sales-rep-companies.graphql'),
        variables: page.search ? page : { skip: page.skip, take: page.take },
        userToken: token,
      }),
    'sales-rep',
  );
  const result = unwrapGraphQL(raw) as {
    count: number;
    companies: RawSalesRepCompany[];
  } | null;
  if (!result) return { count: 0, companies: [] };
  return { count: result.count, companies: result.companies.map(toCompany) };
}

/** One of the rep's companies, or null when it is not the rep's or does not exist. */
export async function getSalesRepCompany(
  event: H3Event,
  token: string,
  companyId: string,
): Promise<SalesRepCompany | null> {
  const sdk = await getTenantSDK(event);
  const raw = await wrapServiceCall(
    () =>
      sdk.core.graphql.query({
        queryAsString: loadQuery('sales-rep/sales-rep-company.graphql'),
        variables: { companyId },
        userToken: token,
      }),
    'sales-rep',
  );
  const company = unwrapGraphQL(raw) as RawSalesRepCompany | null;
  return company ? toCompany(company) : null;
}

export interface StartedSalesRepSession {
  token: string;
  expiresAt: string;
  company: SalesRepSessionCompany;
}

/**
 * Starts a customer session for `companyId` with the rep's own token: a
 * one-hour token that speaks as the company, with no refresh token.
 *
 * @throws 404 NOT_FOUND for a company that is not the rep's
 */
export async function startSalesRepSession(
  event: H3Event,
  ownToken: string,
  companyId: string,
): Promise<StartedSalesRepSession> {
  const sdk = await getTenantSDK(event);
  // The field takes no channel, language or market arguments.
  const raw = await wrapServiceCall(async () => {
    try {
      return await sdk.core.graphql.mutation({
        queryAsString: loadQuery('sales-rep/start-sales-rep-session.graphql'),
        variables: { companyId },
        userToken: ownToken,
      });
    } catch (error) {
      if (salesRepRefusalOf(error) === 'out-of-scope') {
        throw createAppError(ErrorCode.NOT_FOUND, 'Not one of your customers');
      }
      throw error;
    }
  }, 'sales-rep');
  const started = unwrapGraphQL(raw) as {
    token: string;
    expiresAt: string;
    company: RawCompany;
  } | null;
  if (!started?.token) {
    throw new Error('startSalesRepSession answered no session');
  }
  return {
    token: started.token,
    expiresAt: started.expiresAt,
    company: companyOf(started.company),
  };
}
