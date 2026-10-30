/**
 * Health Check Endpoint
 *
 * Provides health status for the Sales Portal with multiple response levels:
 *
 * **Quick mode (fastest response):** Skips storage checks for fast startup
 * - GET /api/health?quick=true
 *
 * **Public (default):** Returns only status and timestamp
 * - GET /api/health
 *
 * **Detailed (requires secret):** Returns full metrics including:
 * - Application version and environment
 * - Storage connectivity (KV/Redis)
 * - Memory usage details
 * - Uptime information
 * - GET /api/health?key=YOUR_SECRET (`NUXT_HEALTH_CHECK_SECRET`)
 * - In Litium Cloud instead: GET /api/health with header
 *   `x-api-key: <LITIUMCLOUD_HEALTH_TOKEN>`, which its probes send
 *
 * Used by:
 * - Azure App Service health probes (public)
 * - Load balancers (public)
 * - Monitoring systems (detailed)
 * - Application Insights availability tests (public or detailed)
 */

import v8 from 'node:v8';
import type { H3Event } from 'h3';
import { createTimer, logger } from '../utils/logger';
import {
  countActiveResources,
  resolveRssThresholds,
} from '../utils/health-memory';
import { isDevMode } from '../utils/dev-mode';
import {
  isRunningInLitiumCloud,
  litiumCloudHealthToken,
} from '../utils/litium-cloud';

/**
 * Health check result for individual components
 */
interface ComponentHealth {
  status: 'healthy' | 'degraded' | 'unhealthy';
  latency?: number;
  message?: string;
  details?: Record<string, unknown>;
}

/**
 * Minimal health response (public)
 */
interface HealthResponseMinimal {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: string;
}

/**
 * Detailed health response (requires authentication)
 */
interface HealthResponseDetailed extends HealthResponseMinimal {
  version: string;
  commitSha: string;
  uptime: number;
  environment: string;
  checks: {
    storage?: ComponentHealth;
    memory?: ComponentHealth;
  };
}

/**
 * Whether the caller may see the detailed response. In Litium Cloud the
 * platform's probes present `LITIUMCLOUD_HEALTH_TOKEN` as `x-api-key`;
 * elsewhere the `key` query parameter must match `NUXT_HEALTH_CHECK_SECRET`.
 */
function isAuthorizedForDetails(
  event: H3Event,
  healthCheckSecret: string | undefined,
): boolean {
  if (isRunningInLitiumCloud()) {
    const token = litiumCloudHealthToken();
    return !!token && getHeader(event, 'x-api-key') === token;
  }
  const providedKey = getQuery(event).key as string | undefined;
  return (
    !!healthCheckSecret && !!providedKey && providedKey === healthCheckSecret
  );
}

async function getEnvironment(event: H3Event): Promise<string> {
  const config = useRuntimeConfig(event);
  return config.public.environment as string;
}

/**
 * Check storage connectivity (KV store)
 *
 * Reports the driver actually mounted on `kv` (`memory` or `redis`), not the
 * configured one: `NUXT_STORAGE_DRIVER=redis` without a connection string
 * stays in memory (see server/plugins/00.storage.ts).
 *
 * Note: Storage check is optional - a failing store reports 'degraded' rather
 * than 'unhealthy' since the app can function without KV storage for many use
 * cases.
 */
async function checkStorage(): Promise<ComponentHealth> {
  const timer = createTimer();
  const storageDriver = useStorage().getMount('kv').driver.name ?? 'unknown';

  try {
    const storage = useStorage('kv');

    // Try to read and write a test key
    const testKey = '_health_check';
    const testValue = Date.now().toString();

    await storage.setItem(testKey, testValue);
    const readValue = await storage.getItem(testKey);
    await storage.removeItem(testKey);

    const latency = timer.elapsed();

    if (String(readValue) !== String(testValue)) {
      return {
        status: 'degraded',
        latency,
        message: 'Storage read/write mismatch',
      };
    }

    return {
      status: 'healthy',
      latency,
      details: {
        driver: storageDriver,
      },
    };
  } catch (error) {
    const latency = timer.elapsed();
    const errorMessage =
      error instanceof Error ? error.message : 'Unknown error';

    logger.warn('Storage health check failed', {
      error: errorMessage,
      latency,
      driver: storageDriver,
    });

    // Storage is optional - the app can function without KV storage for most operations.
    // Always return 'degraded' rather than 'unhealthy' for storage failures to avoid
    // unnecessary restarts and failed health checks in environments where storage
    // might not be configured (CI, development, etc.)
    return {
      status: 'degraded',
      latency,
      message: `KV storage unavailable: ${errorMessage}`,
      details: {
        driver: storageDriver,
      },
    };
  }
}

/**
 * Check memory usage
 *
 * Uses RSS (Resident Set Size) for health determination rather than heap percentage.
 * Node.js heap starts small (~30MB) and grows dynamically toward its limit, so
 * heapUsedPercent is misleading for fresh processes.
 *
 * Thresholds come from `runtimeConfig.health` and default to production's
 * alarm levels. The dev server's memory follows the work Vite has done, so
 * it reports the numbers ungraded (`../utils/health-memory`).
 */
function checkMemory(event: H3Event): ComponentHealth {
  const config = useRuntimeConfig(event);
  const { degradedMb, unhealthyMb } = resolveRssThresholds(config.health);
  const gradeRss = !isDevMode();

  try {
    const memUsage = process.memoryUsage();
    const heapUsedMB = Math.round(memUsage.heapUsed / 1024 / 1024);
    const heapTotalMB = Math.round(memUsage.heapTotal / 1024 / 1024);
    const rssMB = Math.round(memUsage.rss / 1024 / 1024);
    const heapUsedPercent = Math.round(
      (memUsage.heapUsed / memUsage.heapTotal) * 100,
    );
    // ≈ 700 on Node 24 under the deployed --max-old-space-size=512, which caps
    // old space only; ≈ 2 200 without it.
    const heapLimitMB = Math.round(
      v8.getHeapStatistics().heap_size_limit / 1024 / 1024,
    );
    const activeHandles = countActiveResources(
      process.getActiveResourcesInfo(),
    );

    // Use RSS for health determination - it reflects actual memory consumption
    let status: ComponentHealth['status'] = 'healthy';
    let message: string | undefined;

    if (!gradeRss) {
      message = `Memory not graded outside a container (RSS: ${rssMB}MB)`;
    } else if (rssMB > unhealthyMb) {
      status = 'unhealthy';
      message = `Critical memory pressure (RSS: ${rssMB}MB)`;
    } else if (rssMB > degradedMb) {
      status = 'degraded';
      message = `High memory usage (RSS: ${rssMB}MB)`;
    }

    return {
      status,
      message,
      details: {
        heapUsedMB,
        heapTotalMB,
        rssMB,
        heapUsedPercent,
        externalMB: Math.round(memUsage.external / 1024 / 1024),
        heapLimitMB,
        activeHandles,
      },
    };
  } catch {
    return {
      status: 'degraded',
      message: 'Unable to read memory metrics',
    };
  }
}

/**
 * Calculate overall health status based on component checks
 */
function calculateOverallStatus(
  checks: Record<string, ComponentHealth | undefined>,
): HealthResponseMinimal['status'] {
  const statuses = Object.values(checks)
    .filter((check): check is ComponentHealth => check !== undefined)
    .map((check) => check.status);

  if (statuses.includes('unhealthy')) {
    return 'unhealthy';
  }
  if (statuses.includes('degraded')) {
    return 'degraded';
  }
  return 'healthy';
}

export default defineEventHandler(
  async (event): Promise<HealthResponseMinimal | HealthResponseDetailed> => {
    const config = useRuntimeConfig(event);
    const query = getQuery(event);

    // Check if authorized for detailed metrics (secret key provided)
    const isAuthorized = isAuthorizedForDetails(
      event,
      config.healthCheckSecret as string | undefined,
    );

    // Quick mode: Skip storage check for faster response during startup/load balancer checks
    // This is useful for Azure App Service health probes that need fast responses
    const quickMode = query.quick === 'true' || query.quick === '1';

    // Perform health checks in parallel (skip storage in quick mode for faster startup)
    const [storageHealth, memoryHealth] = await Promise.all([
      quickMode
        ? Promise.resolve({ status: 'healthy' as const })
        : checkStorage(),
      Promise.resolve(checkMemory(event)),
    ]);

    const checks = {
      storage: storageHealth,
      memory: memoryHealth,
    };

    const overallStatus = calculateOverallStatus(checks);
    const timestamp = new Date().toISOString();

    // Set appropriate status code based on health
    if (overallStatus === 'unhealthy') {
      setResponseStatus(event, 503); // Service Unavailable
    } else if (overallStatus === 'degraded') {
      setResponseStatus(event, 200); // Still return 200 for degraded to not trigger immediate restarts
    }

    // Add cache control headers to prevent caching of health checks
    setResponseHeaders(event, {
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
    });

    // Log health check result (at debug level to avoid noise)
    const requestLogger = event.context.logger;
    if (requestLogger) {
      requestLogger.trackMetric({
        name: 'health_check',
        value: overallStatus === 'healthy' ? 1 : 0,
        unit: 'count',
        dimensions: {
          status: overallStatus,
        },
      });

      // Return minimal response for public requests
      if (!isAuthorized) {
        return {
          status: overallStatus,
          timestamp,
          version: 'next',
        };
      }
    }
    const environment = await getEnvironment(event);
    // Return detailed response for authorized requests
    return {
      status: overallStatus,
      timestamp,
      version: config.public.appVersion as string,
      commitSha: config.public.commitSha as string,
      uptime: Math.round(process.uptime()),
      checks,
      environment,
    };
  },
);
