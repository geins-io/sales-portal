import * as ordersService from '../../services/orders';
import { sessionForFeature } from '../../utils/feature-access';
import { OrderIdSchema } from '../../schemas/api-input';
import { setPrivateCache } from '../../utils/private-cache';

export default defineEventHandler(async (event) => {
  await sessionForFeature(event, 'orderPlacement');
  const id = getRouterParam(event, 'id');
  const { id: validatedId } = OrderIdSchema.parse({ id });
  return withErrorHandling(
    async () => {
      const order = await ordersService.getOrder(
        { publicOrderId: validatedId },
        event,
      );
      if (!order) {
        throw createAppError(ErrorCode.NOT_FOUND, 'Order not found');
      }
      // Only on success: a cached error would come back on the next read.
      setPrivateCache(event, 30);
      return { order };
    },
    { operation: 'orders.get' },
  );
});
