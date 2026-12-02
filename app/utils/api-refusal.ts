import type { IdentityNow } from '#shared/types/identity-refusal';
import { isIdentityNow } from '#shared/utils/page-identity';
import { isSafeInternalPath } from '#shared/utils/redirect';

/**
 * What the client does when one of our `/api/` routes refuses a call for a
 * reason the whole page must act on, whichever call it was.
 */
export type ApiRefusalReaction =
  | { kind: 'sign-in' }
  /** A rep's customer is gone, or the rep is inactive: the picker says which. */
  | { kind: 'sales-rep-picker' }
  /** A rep's customer session could not be renewed just now. */
  | { kind: 'sales-rep-retry' }
  /** Another tab changed who is signed in: who it is now. */
  | { kind: 'identity-changed'; now: IdentityNow };

/** A row of the table; `now` is read from the answer. */
type ReactionRow =
  | Exclude<ApiRefusalReaction, { kind: 'identity-changed' }>
  | { kind: 'identity-changed' };

/** Error code (the error body's `data.code`) → the reaction. */
const REACTIONS: Readonly<Record<string, ReactionRow>> = {
  SESSION_EXPIRED: { kind: 'sign-in' },
  SALES_REP_CUSTOMER_GONE: { kind: 'sales-rep-picker' },
  SALES_REP_INACTIVE: { kind: 'sales-rep-picker' },
  SALES_REP_SESSION_UNAVAILABLE: { kind: 'sales-rep-retry' },
  IDENTITY_CHANGED: { kind: 'identity-changed' },
};

const WATCHED_STATUSES = new Set([401, 403, 409, 503]);

function requestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : String(input);
}

/** A call to our own `/api/` routes on this site. */
export function isOwnApiCall(
  input: RequestInfo | URL,
  origin: string,
): boolean {
  try {
    const url = new URL(requestUrl(input), origin);
    return url.origin === origin && url.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

/** A response worth reading a refusal code from. */
export function isWatchedResponse(
  input: RequestInfo | URL,
  response: Response,
  origin: string,
): boolean {
  return (
    WATCHED_STATUSES.has(response.status) &&
    /\bjson\b/i.test(response.headers.get('content-type') ?? '') &&
    isOwnApiCall(input, origin)
  );
}

/** The reaction to an error body's `data`, or null when there is none. */
export function reactionTo(data: unknown): ApiRefusalReaction | null {
  const code = (data as { code?: unknown } | null | undefined)?.code;
  if (typeof code !== 'string' || !Object.hasOwn(REACTIONS, code)) return null;
  const row = REACTIONS[code];
  if (row?.kind !== 'identity-changed') return row ?? null;
  const now = (data as { now?: unknown }).now;
  return isIdentityNow(now) ? { ...row, now } : null;
}

/**
 * Replaces `target.fetch` with one that reads a clone of each watched
 * response and hands its reaction to `react`. The caller always gets the
 * original response, or the original rejection.
 */
export function watchApiResponses(
  target: { fetch: typeof fetch },
  options: {
    origin: () => string;
    react: (reaction: ApiRefusalReaction) => void;
  },
): void {
  const original = target.fetch;
  target.fetch = async (input, init) => {
    const response = await original(input, init);
    try {
      if (isWatchedResponse(input, response, options.origin())) {
        const body: { data?: unknown } | null = await response.clone().json();
        const reaction = reactionTo(body?.data);
        if (reaction) options.react(reaction);
      }
    } catch {
      // The call's own handling still gets the response.
    }
    return response;
  };
}

/**
 * Runs the handler for each reaction until one leaves the page: a handler
 * answers whether it did, and the reactions after it are dropped. A handler
 * that stays (sign-in on the sign-in page itself, say) leaves the page open to
 * the next refusal. Handlers are synchronous, so refusals that arrive together
 * cannot both leave. `reset` is for a page restored from the back-forward
 * cache, which keeps the state of the page that was left.
 */
export function createRefusalReactor(
  handlers: Partial<
    Record<
      ApiRefusalReaction['kind'],
      (reaction: ApiRefusalReaction) => boolean
    >
  >,
): { react: (reaction: ApiRefusalReaction) => void; reset: () => void } {
  let left = false;
  return {
    react(reaction) {
      if (left) return;
      left = handlers[reaction.kind]?.(reaction) === true;
    },
    reset() {
      left = false;
    },
  };
}

/**
 * Build the login redirect URL. Guards against redirect loops (already on
 * /login) and uses `isSafeInternalPath` so attacker-controlled values from
 * the current URL can never lead to an open redirect.
 *
 * Returns `null` when no redirect should happen.
 */
export function buildLoginRedirect(params: {
  loginPath: string;
  currentPath: string;
}): string | null {
  const { loginPath, currentPath } = params;

  // Never redirect when the user is already on a login page — this prevents
  // loops when the login page itself makes an authenticated API call.
  // Use a segment-anchored match so sibling paths like `/login-as-user` or
  // `/checkout/login-return` still get redirected normally. Strip any trailing
  // query string first so `/login?redirect=...` is still recognised as login.
  const pathOnly = currentPath.split('?')[0] ?? currentPath;
  const segments = pathOnly.split('/').filter(Boolean);
  if (segments.includes('login')) {
    return null;
  }

  // Only preserve the current path if it's a safe in-app path.
  const redirectTarget = isSafeInternalPath(currentPath) ? currentPath : null;

  if (!redirectTarget) {
    return loginPath;
  }

  return `${loginPath}?redirect=${encodeURIComponent(redirectTarget)}`;
}
