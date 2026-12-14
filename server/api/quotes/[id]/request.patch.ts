import * as quotesService from '../../../services/quotes';
import { UpdateQuoteRequestSchema } from '../../../schemas/api-input';
import {
  quoteDraftRateLimiter,
  getClientIp,
} from '../../../utils/rate-limiter';
import { assertQuoteRequestAccess } from '../../../utils/feature-access';
import { salesRepClaimsOf } from '../../../utils/sales-rep';
import { requireActiveBuyer } from '../../../utils/active-buyer';

export default defineEventHandler(async (event) => {
  await requireAuth(event);
  await assertQuoteRequestAccess(event);

  const { allowed } = await quoteDraftRateLimiter.check(getClientIp(event));
  if (!allowed) {
    throw createAppError(
      ErrorCode.RATE_LIMITED,
      'Too many quote draft changes',
    );
  }

  const { contactId, ...details } = await readValidatedBody(
    event,
    UpdateQuoteRequestSchema.parse,
  );
  const id = getRouterParam(event, 'id');

  // Only a rep's customer session names a contact. Geins checks it as well,
  // but answers a refusal with no code to tell it from an outage.
  const repContact = salesRepClaimsOf(getSessionToken(event))?.sessionCompanyId
    ? contactId
    : undefined;
  if (repContact) {
    await requireActiveBuyer(repContact, event, {
      refused: ErrorCode.QUOTE_CONTACT_REFUSED,
      unreadable: ErrorCode.EXTERNAL_API_ERROR,
    });
  }

  const quote = await quotesService.updateQuoteRequest(
    id as string,
    repContact ? { ...details, contactId: repContact } : details,
    event,
  );

  return { quote };
});
