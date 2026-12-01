import type { SalesRepCompany } from '#shared/types/sales-rep';

/**
 * Start working for a company the rep chose, then go to `to` (a safe internal
 * path) or the start page. Answers false while there is no session to start,
 * and the caller shows a placeholder instead.
 */
export async function handOverToCustomer(
  _company: SalesRepCompany,
  _to?: string,
): Promise<boolean> {
  return false;
}
