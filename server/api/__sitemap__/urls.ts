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
  // Unpublished settings must not reach the public list, and the module never
  // asks for a preview.
  if (getQuery(event).preview === '1') {
    throw createError({ statusCode: 404, statusMessage: 'Not Found' });
  }
  return getSitemapEntries(event);
});
