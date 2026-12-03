import type { TenantConfig } from '#shared/types/tenant-config';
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
 *
 * A URL whose alias names more than one channel market (`DK|SEK`, `DK|DKK`)
 * renders the market `market-id` chooses, which the URL does not show: it
 * stays out of shared caches too.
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

  if (aliasNamesSeveralMarkets(event)) {
    setHeader(event, 'Cache-Control', 'private, no-cache');
    return;
  }

  setHeader(event, 'Vary', 'host, accept-encoding');
  setHeader(
    event,
    'Cache-Control',
    'public, s-maxage=60, stale-while-revalidate=600',
  );
});

/** The store settings list one alias per channel market, in channel order. */
function aliasNamesSeveralMarkets(event: import('h3').H3Event): boolean {
  const alias = event.context.localeMarket?.market;
  const aliases = (event.context.tenant?.config as TenantConfig | undefined)
    ?.channelSettings?.markets;
  if (!alias || !aliases) return false;
  return aliases.filter((a) => a === alias).length > 1;
}
