import * as userService from '../../services/user';
import { decodeJwtPayload, requireAuth } from '../../utils/auth';
import { ChangePasswordSchema } from '../../schemas/api-input';
import {
  changePasswordRateLimiter,
  getClientIp,
} from '../../utils/rate-limiter';

const NAME_CLAIM = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name';

export default defineEventHandler(async (event) => {
  const clientIp = getClientIp(event);
  const rateLimit = await changePasswordRateLimiter.check(clientIp);

  if (!rateLimit.allowed) {
    throw createAppError(
      ErrorCode.RATE_LIMITED,
      'Too many password change attempts',
    );
  }

  const { authToken, refreshToken } = await requireAuth(event);
  const body = await readValidatedBody(event, ChangePasswordSchema.parse);

  // Geins signs the change with the username, so it must be the signed-in
  // user's own sign-in name.
  const username = decodeJwtPayload(authToken)?.[NAME_CLAIM];
  if (typeof username !== 'string' || !username) {
    throw createAppError(ErrorCode.BAD_REQUEST, 'Password change failed');
  }

  const result = await userService.changePassword(
    {
      username,
      password: body.currentPassword,
      newPassword: body.newPassword,
    },
    refreshToken,
    event,
  );

  // @geins/crm answers every failure, a wrong current password included, with
  // { succeeded: false }.
  if (!result?.succeeded) {
    throw createAppError(ErrorCode.BAD_REQUEST, 'Password change failed');
  }

  // The password endpoint takes the refresh token and answers with a new pair,
  // the same exchange as a refresh; the old one is spent.
  if (result.tokens?.token && result.tokens.refreshToken) {
    setAuthCookies(event, {
      token: result.tokens.token,
      refreshToken: result.tokens.refreshToken,
      expiresIn: result.tokens.expiresIn,
    });
  }

  return { success: true };
});
