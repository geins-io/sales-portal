const PRIVATE = 'noindex, nofollow';
/** The products a search finds may be followed, the result page not listed. */
const SEARCH = 'noindex, follow';

/** Pages search engines must not list, under every `/{market}/{locale}` prefix. */
export const NOINDEX_PAGES = new Map([
  ['account', PRIVATE],
  ['portal', PRIVATE],
  ['cart', PRIVATE],
  ['checkout', PRIVATE],
  ['order-confirmation', PRIVATE],
  ['login', PRIVATE],
  ['sales-rep', PRIVATE],
  ['search', SEARCH],
  ['s', SEARCH],
]);

/**
 * The robots meta tag for a path. On a noindex page the store's own setting
 * may add restrictions, such as `nofollow`, but never open the page again.
 */
export function robotsMetaFor(path: string, storeRobots = ''): string {
  const [, , , page = ''] = path.split('/');
  const pageRobots = NOINDEX_PAGES.get(page);
  if (!pageRobots) return storeRobots;

  const store = storeRobots.toLowerCase().split(/\s*,\s*/);
  const stricter = store.filter((d) => !['', 'index', 'follow'].includes(d));
  const directives = new Set([...pageRobots.split(', '), ...stricter]);
  if (directives.has('nofollow')) directives.delete('follow');
  return [...directives].join(', ');
}
