import type { H3Event } from 'h3';

/** The module types its event for the next Nitro; this one passes h3's. */
const h3EventOf = (ctx: { event: unknown }) => ctx.event as H3Event;

/**
 * What `/sitemap.xml` answers when the module has no addresses to list. On its
 * own it answers 200 with an empty sitemap that shared caches may keep.
 */
export default defineNitroPlugin((nitroApp) => {
  // Before the source is read: a host that names no store has none to read.
  nitroApp.hooks.hook('sitemap:sources', (ctx) => {
    const event = h3EventOf(ctx);
    const refusal = event.context.tenantRefusal;
    if (!refusal) return;
    const { statusCode, statusMessage, message } = refusal;
    setResponseHeader(event, 'Cache-Control', 'no-store');
    throw createError({ statusCode, statusMessage, message });
  });

  // A list that was read always holds the locale roots, so none means failed.
  nitroApp.hooks.hook('sitemap:resolved', (ctx) => {
    if (ctx.urls.length > 0) return;
    const event = h3EventOf(ctx);
    setResponseHeader(event, 'Cache-Control', 'no-store');
    throw createError({
      statusCode: 503,
      statusMessage: 'Service Unavailable',
      message: 'The sitemap is temporarily unavailable.',
    });
  });

  // With the module's caches off it sends `no-store` on a good sitemap too.
  // No `stale-while-revalidate`: a shared cache would serve the old one first.
  nitroApp.hooks.hook('beforeResponse', (event) => {
    if (!event.context._isSitemap || getResponseStatus(event) !== 200) return;
    setResponseHeader(
      event,
      'Cache-Control',
      'public, max-age=600, s-maxage=600',
    );
  });
});
