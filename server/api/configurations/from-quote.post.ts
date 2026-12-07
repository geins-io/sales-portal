import { QuoteLineOfProductSchema } from '../../schemas/api-input';
import { reopenQuoteLine } from '../../services/configurator-replay';
import { getQuoteLineChoices } from '../../services/quotes';
import {
  inQuotationMarket,
  requireConfigurator,
} from '../../utils/configurator-route';
import { assertQuoteRequestAccess } from '../../utils/feature-access';

/**
 * A new session from a configured draft line, in the draft's market whatever
 * the page's: Geins takes a configuration onto the draft only from there. The
 * answer names that market, which the page sends on every later call.
 */
export default defineEventHandler(async (event) => {
  const { backend, ctx } = await requireConfigurator(event);
  await assertQuoteRequestAccess(event);
  const { productId, quoteId, lineId } = await readValidatedBody(
    event,
    QuoteLineOfProductSchema.parse,
  );

  return withErrorHandling(
    async () => {
      const line = await getQuoteLineChoices(quoteId, lineId, event);
      const inDraft = await inQuotationMarket(event, ctx, line.quotation);
      const reopened = await reopenQuoteLine(
        backend,
        { productId, quoteId, lineId, line },
        inDraft.ctx,
      );
      return { ...reopened, marketId: inDraft.marketId };
    },
    { operation: 'configurator.fromQuote' },
  );
});
