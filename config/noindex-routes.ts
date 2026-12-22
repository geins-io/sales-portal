import { NOINDEX_PAGES } from '../shared/utils/noindex-pages';

/**
 * Sends `noindex` on those pages. A route rule, not robots.txt: a disallowed
 * page is never read, so its `noindex` would never be seen. `/**` also matches
 * the page itself.
 */
export const NOINDEX_ROUTE_RULES = Object.fromEntries(
  Array.from(NOINDEX_PAGES, ([page, robots]) => [
    `/*/*/${page}/**`,
    { robots },
  ]),
);
