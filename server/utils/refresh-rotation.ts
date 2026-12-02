import type { H3Event } from 'h3';
import type { AuthResponse } from '@geins/types';
import * as authService from '../services/auth';
import { hashToken } from './request-identity';
import { createSingleFlight } from './single-flight';

/**
 * How long a settled rotation answers for the refresh token it consumed.
 * Geins refresh tokens are single use, and a page render sends the same stale
 * cookie on every internal hop, as parallel browser requests do.
 */
export const ROTATION_GRACE_MS = 10_000;

const rotations = createSingleFlight<AuthResponse | undefined>(
  ROTATION_GRACE_MS,
);

/**
 * Exchanges a refresh token once, however many requests carry it: callers
 * that arrive while the call is in flight, or up to `ROTATION_GRACE_MS` after
 * it settled, get the same answer. A thrown error is not kept.
 *
 * Keyed on the hostname, not the tenant id: the tenant plugin sets the id on a
 * page request but not on its `/api/` hops. Per process only.
 */
export function rotateOnce(
  refreshToken: string,
  event: H3Event,
): Promise<AuthResponse | undefined> {
  const key = `${event.context.tenant?.hostname ?? ''}:${hashToken(refreshToken)}`;
  return rotations(key, () => authService.refresh(refreshToken, event));
}
