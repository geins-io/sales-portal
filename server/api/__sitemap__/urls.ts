import { getSitemapEntries } from '../../services/sitemap';
import { tenantRefusal } from '../../utils/tenant-refusal';

/**
 * The address source for @nuxtjs/sitemap (`sitemap.sources` in nuxt.config.ts).
 * Answers the complete list or an error, never a part of it.
 */
export default defineEventHandler(async (event) => {
  const { tenant } = event.context;
  if (!tenant?.config) {
    const { statusCode, statusMessage, message } =
      event.context.tenantRefusal ?? tenantRefusal(tenant?.resolution);
    throw createError({ statusCode, statusMessage, message });
  }
  return getSitemapEntries(event);
});
