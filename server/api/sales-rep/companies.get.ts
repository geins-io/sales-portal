import { z } from 'zod';
import { listSalesRepCompanies } from '../../services/sales-rep';
import { requireSalesRep } from '../../utils/sales-rep';

/** Geins wants `skip` to be a multiple of `take`; a fixed page size keeps it so. */
const PAGE_SIZE = 25;

const CompaniesQuerySchema = z.object({
  search: z
    .string()
    .max(100)
    .optional()
    .transform((s) => s?.trim() || undefined),
  page: z.coerce.number().int().min(0).default(0),
});

export default defineEventHandler(async (event) => {
  const token = await requireSalesRep(event);
  const { search, page } = await getValidatedQuery(event, (raw) =>
    CompaniesQuerySchema.parse(raw),
  );
  setResponseHeader(event, 'Cache-Control', 'private, no-cache');

  return withErrorHandling(
    () =>
      listSalesRepCompanies(event, token, {
        search,
        skip: page * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
    { operation: 'sales-rep.companies' },
  );
});
