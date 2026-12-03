import { ProductListSchema } from '../../schemas/api-input';
import { getFilters } from '../../services/product-lists';
import { varyByMarketCookies } from '../../utils/private-cache';

export default defineEventHandler(async (event) => {
  const validated = await getValidatedQuery(event, ProductListSchema.parse);
  const auth = await optionalAuth(event);

  setResponseHeader(
    event,
    'Cache-Control',
    auth?.authToken
      ? 'private, no-cache'
      : 'public, s-maxage=60, stale-while-revalidate=600',
  );
  varyByMarketCookies(event);

  return withErrorHandling(
    async () => {
      return await getFilters(
        { ...validated, userToken: auth?.authToken },
        event,
      );
    },
    { operation: 'product-lists.filters.get' },
  );
});
