import { getCompany } from '../../services/company';
import { requireRepWhoBuys } from '../../utils/sales-rep';

/**
 * The company a rep who also buys works at as itself, read with its own
 * token: in a customer session the request's token is the customer's.
 */
export default defineEventHandler(
  async (event): Promise<{ id: string; name: string | null }> => {
    const own = await requireRepWhoBuys(event);
    setResponseHeader(event, 'cache-control', 'no-store');

    const company = await getCompany(event, own.authToken);
    if (!company) {
      throw createAppError(ErrorCode.NOT_FOUND, 'COMPANY_NOT_FOUND');
    }
    return { id: company.id, name: company.name };
  },
);
