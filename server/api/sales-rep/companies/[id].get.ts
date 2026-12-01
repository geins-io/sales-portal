import { z } from 'zod';
import { getSalesRepCompany } from '../../../services/sales-rep';
import { requireSalesRep } from '../../../utils/sales-rep';

const CompanyIdSchema = z.string().min(1).max(50);

export default defineEventHandler(async (event) => {
  const token = await requireSalesRep(event);
  const id = CompanyIdSchema.parse(getRouterParam(event, 'id'));
  setResponseHeader(event, 'Cache-Control', 'private, no-cache');

  return withErrorHandling(
    async () => {
      const company = await getSalesRepCompany(event, token, id);
      if (!company) {
        throw createAppError(ErrorCode.NOT_FOUND, 'Not one of your customers');
      }
      return { company };
    },
    { operation: 'sales-rep.company' },
  );
});
