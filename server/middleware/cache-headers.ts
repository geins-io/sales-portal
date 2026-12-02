import { getPreviewCookie, getPreviewToken } from '../utils/cookies';
import { speaksAsSomeone } from '../utils/session';

/**
 * CDN-ready cache headers for page routes: per-host via Vary, stale for 10min
 * while revalidating. Exempt: non-page paths, preview, and any request with a
 * session token — its HTML carries the buyer's own data. See ADR-010.
 *
 * Preview requests must never be cached at the CDN. Their HTML is rendered
 * against unpublished overlays that would otherwise leak to every other
 * visitor sharing the host. Store-settings preview is driven purely by
 * ?preview=1 (never a cookie); CMS preview carries the preview_mode cookie and
 * the preview token cookie.
 */
export default defineEventHandler((event) => {
  const path = event.path || '';

  if (
    path.startsWith('/api/') ||
    path.startsWith('/_nuxt/') ||
    path.startsWith('/__nuxt')
  ) {
    return;
  }

  const query = getQuery(event);
  const isPreview =
    query.preview === '1' ||
    getPreviewCookie(event) ||
    Boolean(getPreviewToken(event));

  // Runs after 00.session, so a request it rotated already counts; an expired
  // one carries the cookie deletions.
  const expired = event.context.session?.status === 'expired';
  // A refused rep customer session counts as signed in: its page is the rep's.
  if (isPreview || expired || speaksAsSomeone(event)) {
    setHeader(event, 'Cache-Control', 'private, no-store');
    return;
  }

  setHeader(event, 'Vary', 'host, accept-encoding');
  setHeader(
    event,
    'Cache-Control',
    'public, s-maxage=60, stale-while-revalidate=600',
  );
});
