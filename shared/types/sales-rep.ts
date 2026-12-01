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
  buysForOwnCompany: boolean;
}
