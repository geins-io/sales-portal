import type { H3Event } from 'h3';
import { LRUCache } from 'lru-cache';
import type { SalesRepProfile } from '#shared/types/sales-rep';
import { getTenantSDK } from './_sdk';
import { loadQuery } from './graphql/loader';
import { unwrapGraphQL } from './graphql/unwrap';
import { decodeJwtPayload } from '../utils/auth';
import { hashToken } from '../utils/request-identity';
import { salesRepClaimsOf } from '../utils/sales-rep';

const NAME_CLAIM = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name';

/** `/api/auth/me` runs on every page render; a rep's profile is read at most once a minute. */
export const SALES_REP_CACHE_TTL_MS = 60_000;

interface CacheEntry {
  profile: SalesRepProfile;
  expires: number;
}

const profiles = new LRUCache<string, CacheEntry>({ max: 5000 });

interface RawSalesRep {
  id: string;
  name: string;
  organization: { id: string; name: string; type: string };
}

/**
 * The signed-in rep's profile, or null for a token that carries no rep or
 * when Geins answers none. Throws when the call fails. Only an answered
 * profile is kept, per storefront and token.
 */
export async function getSalesRep(
  event: H3Event,
  token: string,
): Promise<SalesRepProfile | null> {
  const claims = salesRepClaimsOf(token);
  if (!claims) return null;

  const key = `${event.context.tenant?.hostname ?? ''}:${hashToken(token)}`;
  const cached = profiles.get(key);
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
  };
  profiles.set(key, { profile, expires: Date.now() + SALES_REP_CACHE_TTL_MS });
  return profile;
}
