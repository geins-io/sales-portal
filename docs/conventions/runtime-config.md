# Runtime Config Conventions

## Overview

Nuxt's runtime config handles environment variables with proper typing and SSR support.

## Configuration

Define in `nuxt.config.ts`:

```typescript
export default defineNuxtConfig({
  runtimeConfig: {
    // Server-only (private - secrets, API keys)
    apiSecret: '',
    externalApiKey: '',

    // Public (exposed to client)
    public: {
      appName: 'Sales Portal',
    },
  },
});
```

## Environment Variables

Nuxt auto-maps env vars:

| Config Path                    | Environment Variable   |
| ------------------------------ | ---------------------- |
| `runtimeConfig.apiSecret`      | `NUXT_API_SECRET`      |
| `runtimeConfig.public.appName` | `NUXT_PUBLIC_APP_NAME` |

## Usage

### Server-side (API routes, plugins)

**Always pass `event`:**

```typescript
export default defineEventHandler(async (event) => {
  // Correct - pass event for proper request context
  const config = useRuntimeConfig(event);

  // Access private values
  const secret = config.apiSecret;

  // Access public values
  const appName = config.public.appName;
});
```

**Why pass event?** In SSR, multiple requests run concurrently. The `event` parameter ensures you get the config scoped to the current request context.

### Client-side (components, composables)

```typescript
const config = useRuntimeConfig();

// Only public values available
const appName = config.public.appName;
```

## Common Mistakes

```typescript
// Bad - missing event in server route
export default defineEventHandler(async () => {
  const config = useRuntimeConfig(); // Wrong!
});

// Bad - accessing private config on client
const secret = useRuntimeConfig().apiSecret; // undefined on client

// Good
export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig(event); // Correct
});
```

## Current Config

See `nuxt.config.ts` for the full runtime config. Key values:

**Server-only (private):**

- `externalApiBaseUrl` - External API URL
- `healthCheckSecret` - Secret for detailed health metrics
- `health.rssDegradedMb` / `health.rssUnhealthyMb` - RSS thresholds for
  `/api/health` in MB, 500 and 1200, alarms sized for Node 24 under the
  production heap cap
- `merchantApiUrl` - Merchant-api GraphQL URL; empty means the SDK default
- `geins.tenantApiUrl` - Tenant settings API
- `storage.driver` - KV storage driver: `redis` mounts Redis at startup, `memory` (or empty) stays in memory, anything else stops the server from starting
- `storage.redisUrl` - Redis connection: a `redis://`/`rediss://` URL or the Litium Cloud
  Sentinel string (`host:26379,host:26379,serviceName=mymaster`)
- `storage.redisPassword` - Redis password when it is not in the connection string
- `sentry.dsn` - Sentry error tracking DSN
- `logging.verboseRequests` - Enable verbose request logging (includes headers)

**Public (exposed to client):**

- `public.appName` - Application name
- `public.appVersion` - Application version
- `public.environment` - Current environment
- `public.features.analytics` - Analytics feature flag
