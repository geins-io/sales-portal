import { getPublicConfig } from '../services/tenant-config';
import { createTenantLogger } from '../utils/logger';
import { tenantRefusal } from '../utils/tenant-refusal';

/** Not cached: the tenant plugin has already put the config on the request. */
export default defineEventHandler(async (event) => {
  const { hostname } = event.context.tenant;
  const log = createTenantLogger(hostname);

  return withErrorHandling(
    async () => {
      log.debug('Fetching tenant configuration');
      const publicConfig = await getPublicConfig(event);
      if (!publicConfig) {
        // The status a page gets for this host: the plugin's own refusal
        // when it made one (no host, loopback), else the lookup outcome's.
        // Thrown, not returned: a null return is an empty 204.
        const { statusCode, statusMessage, message } =
          event.context.tenantRefusal ??
          tenantRefusal(event.context.tenant.resolution);
        throw createError({ statusCode, statusMessage, message });
      }
      log.debug('Tenant configuration loaded successfully');

      return publicConfig;
    },
    { tenantId: hostname, operation: 'config.get' },
  );
});
