import type { IdentityNow } from '#shared/types/identity-refusal';

/** Sent with a write: who the page was rendered for, as `/api/auth/me` answered it. */
export const PAGE_IDENTITY_HEADER = 'x-portal-identity';

/** The page identity of a browser with no sign-in. */
export const ANONYMOUS_PAGE_IDENTITY = 'anon';

/** Whether `value` reads as an `IdentityNow`, as a refusal from our server carries it. */
export function isIdentityNow(value: unknown): value is IdentityNow {
  if (!value || typeof value !== 'object') return false;
  const { kind, name, companyId } = value as Record<string, unknown>;
  switch (kind) {
    case 'signed-out':
      return true;
    case 'rep':
    case 'buyer':
      return typeof name === 'string';
    case 'customer':
      return typeof name === 'string' && typeof companyId === 'string';
    default:
      return false;
  }
}
