import type { H3Event } from 'h3';

/**
 * Lets the browser reuse a signed-in answer for `seconds`, only while it sends
 * the same cookies. The URL names no buyer or company, so without `Vary:
 * Cookie` the next sign-in, or a rep's next customer, in this browser would
 * get this answer. Appends to a `Vary` already set.
 */
export function setPrivateCache(event: H3Event, seconds: number): void {
  setResponseHeader(
    event,
    'Cache-Control',
    `private, max-age=${seconds}, must-revalidate`,
  );
  const current = getResponseHeader(event, 'Vary');
  const vary = [current ?? '']
    .flat()
    .join(',')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (
    !vary.some((entry) => entry === '*' || entry.toLowerCase() === 'cookie')
  ) {
    vary.push('Cookie');
  }
  setResponseHeader(event, 'Vary', vary.join(', '));
}
