const MASK = '***';

// Query keys whose values hold no personal data and help when reading a trace
// or a log.
// Every other value is masked: a search term, a login or reset token, an email.
const READABLE_QUERY_KEYS = new Set(['page', 'skip', 'sort', 'tab', 'take']);

/**
 * Masks the value of every query key outside a short list of known-safe keys,
 * so a URL can be traced or logged without the data a caller put in it.
 *
 * @param query - query string, with or without the leading `?`
 * @returns the query with masked values, keeping a leading `?` if one was given
 */
export function maskQuery(query: string): string {
  const prefix = query.startsWith('?') ? '?' : '';
  const body = prefix ? query.slice(1) : query;
  if (!body) return query;
  const pairs = body.split('&').map((pair) => {
    const separator = pair.indexOf('=');
    // A pair without `=` can be a bare value, such as a pasted email address.
    if (separator === -1) {
      return pair === '' || READABLE_QUERY_KEYS.has(decodeKey(pair))
        ? pair
        : MASK;
    }
    const key = pair.slice(0, separator);
    return READABLE_QUERY_KEYS.has(decodeKey(key)) ? pair : `${key}=${MASK}`;
  });
  return prefix + pairs.join('&');
}

/** Masks the query values ({@link maskQuery}) and any user info of a URL. */
export function maskUrl(url: string): string {
  const queryStart = url.indexOf('?');
  const base = queryStart === -1 ? url : url.slice(0, queryStart);
  const withoutUserInfo = base.replace(
    /^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i,
    `$1${MASK}@`,
  );
  return queryStart === -1
    ? withoutUserInfo
    : withoutUserInfo + maskQuery(url.slice(queryStart));
}

function decodeKey(key: string): string {
  try {
    return decodeURIComponent(key.replace(/\+/g, ' '));
  } catch {
    return key;
  }
}
