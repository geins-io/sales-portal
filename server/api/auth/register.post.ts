import * as userService from '../../services/user';
import { registerRateLimiter, getClientIp } from '../../utils/rate-limiter';
import { RegisterSchema } from '../../schemas/api-input';
import { pageIdentityOf } from '../../utils/page-identity';

export default defineEventHandler(async (event) => {
  const clientIp = getClientIp(event);
  const rateLimit = await registerRateLimiter.check(clientIp);

  if (!rateLimit.allowed) {
    throw createAppError(
      ErrorCode.RATE_LIMITED,
      'Too many registration attempts',
    );
  }

  // Fail-open: missing tenant context or missing registration feature key
  // both default to enabled. Only a tenant explicitly setting
  // `features.registration.enabled === false` disables the endpoint.
  const registrationEnabled =
    event.context?.tenant?.config?.features?.registration?.enabled ?? true;
  if (!registrationEnabled) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Registration is disabled for this tenant',
    });
  }

  const body = await readValidatedBody(event, RegisterSchema.parse);

  const result = await userService.register(
    { username: body.username, password: body.password },
    body.user,
    event,
  );

  if (
    !result?.succeeded ||
    !result.tokens?.token ||
    !result.tokens?.refreshToken
  ) {
    throw createAppError(ErrorCode.BAD_REQUEST, 'Registration failed');
  }

  const { tokens, user } = result;

  setAuthCookies(event, {
    token: tokens.token!,
    refreshToken: tokens.refreshToken!,
    expiresIn: tokens.expiresIn,
  });
  // A login-as left in this browser would otherwise outrank the new token.
  clearSpoofedByCookie(event);
  expirePartitionedAuthToken(event);

  return {
    user,
    // The page stays as it is after register: it takes this as its identity.
    identity: pageIdentityOf(tokens.token!),
    expiresAt: tokens.expiresIn
      ? new Date(Date.now() + tokens.expiresIn * 1000).toISOString()
      : null,
  };
});
