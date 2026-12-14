import type { H3Event } from 'h3';
import type { CompanyBuyer } from '#shared/types/company';
import { getCompany } from '../services/company';
import type { ErrorCode } from './errors';

/**
 * Refuse a contact who is not an active buyer of the session's company: the
 * contact decides whose order or request it becomes. A failed company read
 * refuses too, rather than let the answer go elsewhere.
 */
export async function requireActiveBuyer(
  contactId: string,
  event: H3Event,
  codes: { refused: ErrorCode; unreadable: ErrorCode },
): Promise<void> {
  let buyers: CompanyBuyer[] | null | undefined;
  try {
    buyers = (await getCompany(event))?.buyers;
  } catch (error) {
    logger.warn('Company read before naming a contact failed', {
      error: error instanceof Error ? error.message : String(error),
    });
    throw createAppError(codes.unreadable);
  }
  if (!buyers) throw createAppError(codes.unreadable);
  const wanted = contactId.toLowerCase();
  if (!buyers.some((b) => b.active && b.id.toLowerCase() === wanted)) {
    throw createAppError(
      codes.refused,
      'contactId is not an active buyer of the company',
    );
  }
}
