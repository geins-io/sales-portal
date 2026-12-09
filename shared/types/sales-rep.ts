/** The company a rep's customer session is for. */
export interface SalesRepSessionCompany {
  id: string;
  name: string;
  /** Studio's "External ID"; null when the company has none. */
  customerNumber: string | null;
}

/** The signed-in sales rep, as `/api/auth/me` answers it. */
export interface SalesRepProfile {
  id: string;
  name: string;
  /** The token's `name` claim; Geins refuses `getUser` for a rep-only login. */
  email: string;
  organization: {
    id: string;
    name: string;
    /** `AGENT` or `DISTRIBUTOR` as measured. */
    type: string;
  };
  /** Also a buyer at its own company; read from its own login, in a customer session too. */
  buysForOwnCompany: boolean;
  /** The company the rep works for in a customer session; null outside one. */
  sessionCompany: SalesRepSessionCompany | null;
}

/** `POST /api/sales-rep/session`: the session started, and the market it lands on. */
export interface SalesRepSessionStarted {
  company: SalesRepSessionCompany;
  /** The market alias to switch to, or null to stay. */
  market: string | null;
}

/** Why the rep reaches a company: granted directly, through a district, or both. */
export type SalesRepAccess = 'DIRECT' | 'DISTRICT' | 'BOTH';

/** A customer company the rep may work for. */
export interface SalesRepCompany {
  id: string;
  name: string;
  /** Studio's "External ID"; null when the company has none. */
  customerNumber: string | null;
  district: { id: string; name: string } | null;
  access: SalesRepAccess;
}

/** One page of the rep's companies; `count` is every company that matches. */
export interface SalesRepCompaniesResponse {
  count: number;
  companies: SalesRepCompany[];
}

/** The recently used companies the rep still reaches, and the ids Geins no longer answers. */
export interface SalesRepCompaniesByIdsResponse {
  companies: SalesRepCompany[];
  missing: string[];
}
