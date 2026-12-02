/**
 * Why the server refused to speak for a rep's customer session. Answered as an
 * error's `data.code`, with nothing else in the data.
 */
export type SalesRepRefusalCode =
  /** Access to the company ended. */
  | 'SALES_REP_CUSTOMER_GONE'
  /** The rep or its sales organisation was deactivated. */
  | 'SALES_REP_INACTIVE'
  /** The session ran out and could not be renewed just now; try again. */
  | 'SALES_REP_SESSION_UNAVAILABLE';

/** A company of a rep's customer session, as this browser kept it. */
export interface SalesRepCompanyRef {
  companyId: string;
  /** Null when the name was never kept in this browser. */
  name: string | null;
}

/** What `/api/auth/me` answers about a rep who has to choose a customer again. */
export interface SalesRepStanding {
  /** Refused on this request. */
  salesRepRefusal?: SalesRepRefusalCode;
  /** The company of the session refused on this request. */
  salesRepRefusedCompany?: SalesRepCompanyRef;
  /** The company the rep lost, until it starts a new session. */
  salesRepLost?: SalesRepCompanyRef;
  /** The rep or its organisation is deactivated, until a session starts again. */
  salesRepInactive?: true;
}
