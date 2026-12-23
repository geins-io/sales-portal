import { logger } from '../utils/logger';
import { lookupHostnameOverride } from '../utils/lookup-hostname';

/**
 * Warns when `TENANT_LOOKUP_HOSTNAME` is set: left on in a multi-tenant
 * deployment, it makes every storefront serve one store.
 */
export default defineNitroPlugin(() => {
  const override = lookupHostnameOverride();
  if (!override) return;
  logger.warn(
    `TENANT_LOOKUP_HOSTNAME is set: every hostname serves the store at "${override}"`,
  );
});
