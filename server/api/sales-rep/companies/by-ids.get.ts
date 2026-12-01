import { z } from 'zod';
import type { SalesRepCompaniesByIdsResponse } from '#shared/types/sales-rep';
import { getSalesRepCompany } from '../../../services/sales-rep';
import { requireSalesRep } from '../../../utils/sales-rep';

/** The rep's recently used companies; the portal keeps three. */
const ByIdsQuerySchema = z.object({
  ids: z
    .string()
    .transform((s) =>
      s
        .split(',')
        .map((id) => id.trim())
        .filter((id) => id.length > 0),
    )
    .pipe(z.array(z.string().max(50)).min(1).max(3)),
});

export default defineEventHandler(async (event) => {
  const token = await requireSalesRep(event);
  const { ids } = await getValidatedQuery(event, (raw) =>
    ByIdsQuerySchema.parse(raw),
  );
  setResponseHeader(event, 'Cache-Control', 'private, no-cache');

  return withErrorHandling(
    async (): Promise<SalesRepCompaniesByIdsResponse> => {
      // One failed read fails the whole answer, so `missing` only ever holds
      // ids Geins answered as not the rep's.
      const found = await Promise.all(
        ids.map((id) => getSalesRepCompany(event, token, id)),
      );
      return {
        companies: found.filter((company) => company !== null),
        missing: ids.filter((_, i) => found[i] === null),
      };
    },
    { operation: 'sales-rep.companies.by-ids' },
  );
});
