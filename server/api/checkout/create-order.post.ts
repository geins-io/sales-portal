import type { CreateOrderOptions, CustomerType } from '@geins/types';
import type { H3Event } from 'h3';
import type { CompanyBuyer } from '#shared/types/company';
import { checkoutAddressFields } from '#shared/utils/checkout-address';
import { PlaceOrderSchema } from '../../schemas/api-input';
import { getCart } from '../../services/cart';
import { getCompany } from '../../services/company';
import { createOrder } from '../../services/checkout';
import { sessionForFeature } from '../../utils/feature-access';
import { createOrderRateLimiter, getClientIp } from '../../utils/rate-limiter';
import { assertCommerceMode } from '../../utils/catalog-mode';
import { orderRefusalCode } from '../../utils/order-refusal';
import { forgetCart } from '../../utils/cart-owner';
import { salesRepClaimsOf } from '../../utils/sales-rep';

/**
 * Reject an order for a cart the platform reports as having no lines.
 *
 * Fail-open on purpose: only a cart read that positively returns a list of
 * zero lines rejects. A missing field or a failed read places the order as
 * before — blocking a paying customer on a transient read error is worse than
 * the empty order this guards against.
 */
async function rejectEmptyCart(cartId: string, event: H3Event): Promise<void> {
  let items: unknown;
  try {
    items = (await getCart(cartId, event))?.items;
  } catch (error) {
    logger.warn('Cart read before order creation failed; order not blocked', {
      cartId,
      error: error instanceof Error ? error.message : String(error),
    });
    return;
  }

  if (Array.isArray(items) && items.length === 0) {
    throw createAppError(ErrorCode.EMPTY_CART, 'Cart has no items', { cartId });
  }
}

/**
 * Refuse a contact who is not an active buyer of the session's company: the
 * contact decides whose order it becomes. A failed company read refuses the
 * order too, rather than place it with the confirmation going elsewhere.
 */
async function requireActiveBuyer(
  contactId: string,
  event: H3Event,
): Promise<void> {
  let buyers: CompanyBuyer[] | null | undefined;
  try {
    buyers = (await getCompany(event))?.buyers;
  } catch (error) {
    logger.warn('Company read before a contact order failed', {
      error: error instanceof Error ? error.message : String(error),
    });
    throw createAppError(ErrorCode.ORDER_FAILED);
  }
  if (!buyers) throw createAppError(ErrorCode.ORDER_FAILED);
  const wanted = contactId.toLowerCase();
  if (!buyers.some((b) => b.active && b.id.toLowerCase() === wanted)) {
    throw createAppError(
      ErrorCode.BAD_REQUEST,
      'contactId is not an active buyer of the company',
    );
  }
}

export default defineEventHandler(async (event) => {
  assertCommerceMode(event);

  await sessionForFeature(event, 'orderPlacement');

  const ip = getClientIp(event);
  const { allowed } = await createOrderRateLimiter.check(ip);
  if (!allowed) {
    throw createAppError(ErrorCode.RATE_LIMITED, 'Too many order attempts');
  }

  const body = await readValidatedBody(event, PlaceOrderSchema.parse);
  // Only a rep's customer session may name a contact person.
  const contactId = salesRepClaimsOf(getSessionToken(event))?.sessionCompanyId
    ? body.contactId
    : undefined;

  return withErrorHandling(
    async () => {
      await Promise.all([
        rejectEmptyCart(body.cartId, event),
        contactId && requireActiveBuyer(contactId, event),
      ]);

      // @geins/types doesn't yet expose billingAddressId / shippingAddressId
      // or contactId on CheckoutInputType, but the live Geins GraphQL schema
      // accepts them (verified via introspection — the address ids are
      // required for company / B2B checkout). Build the options object
      // loosely and cast at the boundary so TS doesn't reject them.
      const options: CreateOrderOptions = {
        cartId: body.cartId,
        checkoutOptions: {
          paymentId: body.paymentId,
          shippingId: body.shippingId,
          email: body.email,
          identityNumber: body.identityNumber,
          message: body.message,
          acceptedConsents: body.acceptedConsents,
          customerType: body.customerType as CustomerType | undefined,
          customerOrderNumber: body.customerOrderNumber,
          contactId,
          goodsLabel: body.goodsLabel,
          desiredDeliveryDate: (() => {
            if (!body.desiredDeliveryDate) return undefined;
            const d = new Date(body.desiredDeliveryDate);
            if (isNaN(d.getTime())) {
              throw createAppError(
                ErrorCode.BAD_REQUEST,
                'Invalid desiredDeliveryDate',
              );
            }
            return d;
          })(),
          ...checkoutAddressFields(
            'billing',
            body.billingAddress,
            body.billingAddressId,
          ),
          ...checkoutAddressFields(
            'shipping',
            body.shippingAddress,
            body.shippingAddressId,
          ),
        } as CreateOrderOptions['checkoutOptions'],
      };

      const result = await createOrder(options, event);

      if (!result?.created) {
        // Geins' refusal text is untranslated English, so it is logged, never sent.
        logger.warn('Order refused by Geins', {
          cartId: body.cartId,
          code: result?.code,
          message: result?.message,
        });
        throw createAppError(orderRefusalCode(result?.code));
      }

      // The placed cart is done; the buyer's next sign-in starts a new one.
      forgetCart(event, getSessionToken(event), body.cartId);

      return { orderId: result.orderId, publicId: result.publicId };
    },
    { operation: 'checkout.createOrder' },
  );
});
