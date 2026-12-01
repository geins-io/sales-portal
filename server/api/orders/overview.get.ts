import { getOrderOverview } from '../../services/orders';
import { requireAuth } from '../../utils/auth';
import { setPrivateCache } from '../../utils/private-cache';

/** The start page's newest orders and the company's order count. */
export default defineEventHandler(async (event) => {
  await requireAuth(event);
  return withErrorHandling(
    async () => {
      const result = await getOrderOverview(event);
      // Only on success: a cached error would come back to the page's retry.
      setPrivateCache(event, 30);
      return result;
    },
    { operation: 'orders.overview' },
  );
});
