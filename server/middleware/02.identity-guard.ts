import { guardPageIdentity } from '../utils/page-identity';

/**
 * Refuses a write from a page rendered for another identity than the
 * browser's cookies now hold. After `00.session`, so the session is decided
 * and a rotation counts.
 */
export default defineEventHandler((event) => {
  guardPageIdentity(event);
});
