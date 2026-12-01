import * as purchasedProductsService from '../../../services/purchased-products';
import { requireAuth } from '../../../utils/auth';
import { setPrivateCache } from '../../../utils/private-cache';

export default defineEventHandler(async (event) => {
  await requireAuth(event);
  return withErrorHandling(
    async () => {
      const result =
        await purchasedProductsService.getPurchasedProductsOverview(event);
      // Only on success: a cached error would come back to the page's retry.
      setPrivateCache(event, 300);
      return result;
    },
    { operation: 'orders.products.overview' },
  );
});
