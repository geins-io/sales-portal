import * as ordersService from '../../services/orders';
import { ListOrdersSchema } from '../../schemas/api-input';
import { requireAuth } from '../../utils/auth';
import { setPrivateCache } from '../../utils/private-cache';

/** One page of the order list. */
export default defineEventHandler(async (event) => {
  await requireAuth(event);
  const query = await getValidatedQuery(event, ListOrdersSchema.parse);
  return withErrorHandling(
    async () => {
      const result = await ordersService.listOrders(query, event);
      // Only on success: a cached error would come back to the page's retry.
      setPrivateCache(event, 30);
      return result;
    },
    { operation: 'orders.list' },
  );
});
