import type { H3Event } from 'h3';
import { ErrorCode } from '../utils/errors';
import { recordEndedSession } from '../utils/sales-rep-renewal';

/**
 * Notes a customer session Geins has answered `SalesRepSessionEnded` for, so
 * the next request ends it with no API call and settles the cookies on its
 * own response. Writes no cookie here: an SSR hop's would never reach the
 * browser.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('error', (error, { event }) => {
    const code = (error as { data?: { code?: unknown } }).data?.code;
    if (code !== ErrorCode.SALES_REP_CUSTOMER_GONE) return;
    const session = (event as H3Event | undefined)?.context?.session;
    if (session?.status === 'active' && session.own) {
      recordEndedSession(session.tokens.authToken);
    }
  });
});
