import { getHeader } from 'h3';
import { PAGE_IDENTITY_HEADER } from '#shared/utils/page-identity';
import { currentPageToken, identityChangeOf } from '../../utils/page-identity';

/**
 * Whether the page that asks still holds the browser's identity, from the
 * cookies alone. A changed one answers the refusal a write would get.
 */
export default defineEventHandler((event) => {
  setResponseHeader(event, 'Cache-Control', 'no-store');
  setResponseHeader(event, 'Vary', 'Cookie');
  const page = getHeader(event, PAGE_IDENTITY_HEADER);
  const current = page ? currentPageToken(event) : null;
  const refusal = current && identityChangeOf(event, page!, current.token);
  if (refusal) throw refusal;
  return { changed: false };
});
