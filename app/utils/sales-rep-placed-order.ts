import type { CompanyBuyer } from '#shared/types/company';

/**
 * A rep's order as its confirmation names it: the checkout saves it in session
 * storage under the order's public id, and the confirmation reads it there. The
 * contact's email is kept out of the confirmation's URL that way.
 */
export const PLACED_ORDERS_KEY = 'sales-rep-placed-orders';

export interface PlacedOrder {
  customer: string;
  /** The contact person's name; null when the order had none. */
  contact: string | null;
}

/** By the order's public id. */
export type PlacedOrders = Record<string, PlacedOrder>;

/** A buyer as the checkout's contact list names them. */
export function buyerName(buyer: CompanyBuyer): string {
  return (
    [buyer.firstName, buyer.lastName].filter(Boolean).join(' ') || buyer.id
  );
}

/** The order placed for `customer`, with the contact `contactId` ('' = none). */
export function placedOrder(
  customer: string,
  buyers: CompanyBuyer[],
  contactId: string,
): PlacedOrder {
  if (!contactId) return { customer, contact: null };
  const buyer = buyers.find((b) => b.id === contactId);
  return { customer, contact: buyer ? buyerName(buyer) : contactId };
}
