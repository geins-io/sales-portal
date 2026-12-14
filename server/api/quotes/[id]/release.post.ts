import * as quotesService from '../../../services/quotes';
import {
  quoteRespondRateLimiter,
  getClientIp,
} from '../../../utils/rate-limiter';
import { assertQuoteRequestAccess } from '../../../utils/feature-access';
import { salesRepClaimsOf } from '../../../utils/sales-rep';

export default defineEventHandler(async (event) => {
  await requireAuth(event);
  await assertQuoteRequestAccess(event);

  const { allowed } = await quoteRespondRateLimiter.check(getClientIp(event));
  if (!allowed) {
    throw createAppError(ErrorCode.RATE_LIMITED, 'Too many quote responses');
  }

  const id = getRouterParam(event, 'id') as string;

  // A rep's request goes out naming a contact, who gets the answer.
  if (salesRepClaimsOf(getSessionToken(event))?.sessionCompanyId) {
    const draft = await quotesService.getQuote(id, event);
    if (!draft.customer?.id) {
      throw createAppError(
        ErrorCode.QUOTE_CONTACT_REFUSED,
        "A rep's request names no contact",
      );
    }
  }

  const quote = await quotesService.releaseQuoteRequest(id, event);

  return { quote };
});
