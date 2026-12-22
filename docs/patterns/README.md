# Implementation Patterns

Reusable patterns for common tasks.

## Data Fetching

### Component with Server Data

```vue
<script setup lang="ts">
interface Product {
  id: string;
  name: string;
}

const {
  data: products,
  pending,
  error,
  refresh,
} = useFetch<Product[]>('/api/products', { dedupe: 'defer' });
</script>

<template>
  <div v-if="pending">Loading...</div>
  <div v-else-if="error">Error: {{ error.message }}</div>
  <ul v-else>
    <li v-for="product in products" :key="product.id">
      {{ product.name }}
    </li>
  </ul>
</template>
```

### Server Route with External API

```typescript
// server/api/products.get.ts
export default defineEventHandler(
  withErrorHandling(async (event) => {
    const config = useRuntimeConfig(event);
    const { hostname } = event.context.tenant;

    const products = await $fetch(
      `${config.externalApiBaseUrl}/${hostname}/products`,
    );

    return products;
  }),
);
```

### Calling Our Own Routes During SSR

Every server-side call to `/api/*` from a store, composable, middleware or
plugin goes through `internalFetch`, which forwards the incoming request's
headers (Host, cookie, X-Forwarded-Proto) across the internal hop. A bare
`$fetch` resolves the tenant as `localhost`. See
[internal-fetch.md](internal-fetch.md).

## Multi-Tenancy

### Tenant-Aware Component

Features are keyed by string name (e.g., `'search'`, `'cart'`, `'wishlist'`). Each feature is `{ enabled: boolean, access?: ... }` — `hasFeature()` checks `.enabled`.

```vue
<script setup>
const { tenant, hasFeature, brandName } = useTenant();
</script>

<template>
  <header>
    <h1>{{ brandName }}</h1>
    <nav v-if="hasFeature('wishlist')">
      <a href="/wishlist">Wishlist</a>
    </nav>
  </header>
</template>
```

### Tenant-Aware Server Route

```typescript
export default defineEventHandler(async (event) => {
  const { id, hostname } = event.context.tenant;

  // Use tenant context
  const data = await getTenantData(id);

  return data;
});
```

## Feature Access Control

Two levels of feature checks:

- **`hasFeature(name)`** — simple "is it enabled?" check (`.enabled` only). Use in templates for UI visibility.
- **`canAccess(name)`** — full access evaluation (`.enabled` + `.access` rules: auth). Use when access control matters.

### Client-side — template gating

```vue
<script setup>
const { hasFeature } = useTenant();
const { canAccess } = useFeatureAccess();
</script>

<template>
  <!-- Simple: is feature on? -->
  <SearchBar v-if="hasFeature('search')" />

  <!-- Access-controlled: does the user have permission? -->
  <QuoteButton v-if="canAccess('quotes')" />
</template>
```

### Client-side — route middleware

```vue
<script setup>
definePageMeta({
  middleware: 'feature',
  feature: 'quotes', // Evaluates canAccess() — checks both enabled + access rules
});
</script>
```

### Server-side — route handler

```typescript
export default defineEventHandler(async (event) => {
  const tokens = await optionalAuth(event);
  await assertFeatureAccess(event, 'quotes', { authenticated: !!tokens });

  // Feature is accessible — proceed
});
```

### Access rule types

| Rule                | Behavior             |
| ------------------- | -------------------- |
| `'all'`             | Everyone             |
| `'authenticated'`   | Logged-in users only |
| _(no access field)_ | Defaults to `'all'`  |

A config carrying `{ group }`, `{ accountType }`, `{ permission }` or `{ role }` still parses, but the feature is normalised to `{ enabled: false }` with a warn log — the app cannot evaluate those rules.

### Price and stock visibility

Use the pre-built composables instead of calling `hasFeature`/`canAccess` inline. Both are fail-open: if the feature key is absent from tenant config, the content is shown.

```vue
<script setup>
const { showPrice, canUnlockByAuth } = usePriceVisibility();
const { showStock } = useStockVisibility();
</script>

<template>
  <PriceDisplay v-if="showPrice" :price="product.price" />
  <StockIndicator v-if="showStock" :stock="product.stock" />
</template>
```

`usePriceVisibility()` exposes a second flag, `canUnlockByAuth`, that is true when the price is hidden but auth would reveal it. Surfaces that want to tell guests they can sign in to see prices should gate the hint on `canUnlockByAuth`, not just on `!showPrice`. When the feature is outright disabled the hint silently disappears.

Never add a raw `hasFeature('priceVisibility')` check in a new component. Always go through the composable so the logic stays in one place. The composable handles three states: feature absent (fail-open), feature present but disabled (no hint, no price), and feature enabled with access control (hint when access is the only blocker).

### Canonical feature catalog

The storefront recognises the following keys from `appSettings.features` on the merchant API response. Most are toggleable in Geins admin per tenant. Names match the Geins admin contract; do not invent new keys without coordinating with the platform team.

| Key                 | Gate type            | Storefront surfaces                                                                                                                                                                              |
| ------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `priceVisibility`   | `enabled` + `access` | Price displays across PLP, PDP, cart, checkout, variant selector                                                                                                                                 |
| `stockStatus`       | `enabled` + `access` | Stock badges on PLP and PDP, stock chip in variant selector                                                                                                                                      |
| `orderPlacement`    | `enabled` + `access` | Add-to-cart on PLP, PDP, saved-list rows; cart and checkout                                                                                                                                      |
| `cart`              | `enabled` + `access` | Header cart icon, `/cart` route                                                                                                                                                                  |
| `checkout`          | `enabled` + `access` | `/checkout` route                                                                                                                                                                                |
| `wishlist`          | `enabled` + `access` | Wishlist star on product cards and PDP, `/portal/favorites` route                                                                                                                                |
| `lists`             | `enabled` + `access` | Add-to-list buttons, `/portal/lists`, `/portal/saved-lists/[id]`                                                                                                                                 |
| `orderHistory`      | `enabled` + `access` | `/portal/orders`, `/portal/orders/[id]`                                                                                                                                                          |
| `quotes`            | `enabled` + `access` | `/portal/quotations` and every page under it                                                                                                                                                     |
| `quoteRequests`     | derived, never set   | `POST /api/quotes/requests`; on when `quotes.enabled` is true and `quotes.quoteRequests` is `true` (or the older `"enabled"`)                                                                    |
| `quoteConversation` | derived, never set   | Writing, replying and deleting in the quote log (`POST`/`DELETE /api/quotes/:id/messages`); on when `quotes.enabled` is true and `quotes.quoteConversation` is `true` (or the older `"enabled"`) |
| `reorder`           | `enabled` + `access` | Reorder button on order detail                                                                                                                                                                   |
| `newsletter`        | `enabled` only       | Footer newsletter signup block                                                                                                                                                                   |
| `applyForAccount`   | `enabled` only       | Topbar apply link, `/login` and auth-sheet apply sections                                                                                                                                        |
| `registration`      | `enabled` only       | Auth-sheet sign-up tab, `/api/auth/register` endpoint                                                                                                                                            |
| `search`            | `enabled` only       | Search bar in header (when wired)                                                                                                                                                                |
| `productComparison` | `enabled` only       | Reserved for a compare feature (not yet implemented)                                                                                                                                             |
| `mfa`               | `enabled` only       | Reserved for multi-factor login (not yet implemented)                                                                                                                                            |
| `analytics`         | `enabled` only       | Tenant analytics plugin and CookieBanner consent gate                                                                                                                                            |

Three of these (`priceVisibility`, `orderPlacement`, `stockStatus`) are the canonical defaults the platform team backs with hard-coded fallbacks. The rest still come from the live API response and must be honored when present.

### Catalog mode

`isCatalogMode` from `useTenant()` hides all commerce UI when a tenant runs in browse-only mode.

```vue
<script setup>
const { isCatalogMode } = useTenant();
</script>

<template>
  <AddToCartButton v-if="!isCatalogMode" />
</template>
```

Pages that serve no purpose in catalog mode (cart, checkout) redirect at setup time:

```typescript
const { isCatalogMode } = useTenant();
if (isCatalogMode.value) {
  await navigateTo(localePath('/'), { replace: true });
}
```

Server routes that mutate cart/checkout state throw 403 in catalog mode:

```typescript
if (event.context.tenant?.config?.mode === 'catalog') {
  throw createError({
    statusCode: 403,
    statusMessage: 'Not available in catalogue mode',
  });
}
```

## Forms

### Debounced Search

```vue
<script setup>
import { useDebounceFn } from '@vueuse/core'

const query = ref('')
const { data: results } = useFetch(() => `/api/search?q=${query.value}`, {
  dedupe: 'defer',
  watch: [query]
})

const onInput = useDebounceFn((value: string) => {
  query.value = value
}, 300)
</script>

<template>
  <input @input="(e) => onInput(e.target.value)" placeholder="Search..." />
  <ul>
    <li v-for="result in results" :key="result.id">{{ result.name }}</li>
  </ul>
</template>
```

## Cookie Handling

All cookie operations go through `server/utils/cookies.ts` (see [ADR-006](../adr/006-cookie-utility-module.md)).

### Setting auth cookies after login/register

```typescript
// server/api/auth/login.post.ts
const { tokens, user } = result;

setAuthCookies(event, {
  token: tokens.token!,
  refreshToken: tokens.refreshToken!,
  expiresIn: tokens.expiresIn,
});
```

### Reading auth cookies

```typescript
// server/utils/auth.ts
const { authToken, refreshToken } = getAuthCookies(event);
```

### Clearing cookies on logout

```typescript
// server/api/auth/logout.post.ts
clearAuthCookies(event);
```

### Cookie names as constants

```typescript
import { COOKIE_NAMES } from '#shared/constants/storage';
// COOKIE_NAMES.AUTH_TOKEN, COOKIE_NAMES.REFRESH_TOKEN, etc.
```

## Analytics & Consent

Analytics requires three gates: the `NUXT_PUBLIC_FEATURES_ANALYTICS` runtime flag, the tenant `hasFeature('analytics')` check, AND user consent via `useAnalyticsConsent()`.

### Checking consent status

```typescript
const { consent } = useAnalyticsConsent();
// consent.value is false until accept() is called
```

### Cookie banner (future component)

```vue
<script setup>
const { consent, accept, revoke } = useAnalyticsConsent();
</script>

<template>
  <div v-if="!consent">
    <p>We use cookies for analytics.</p>
    <button @click="accept">Accept</button>
  </div>
</template>
```

### Storage key constants

```typescript
import { LOCAL_STORAGE_KEYS } from '#shared/constants/storage';
// LOCAL_STORAGE_KEYS.ANALYTICS_CONSENT_PREFIX → 'analytics-consent-'
// Full key: 'analytics-consent-{tenantId}'
```

## Error Handling

### Page with Error Recovery

```vue
<script setup>
const { data, error, refresh } = useFetch('/api/data');
const { trackError } = useErrorTracking();

watch(error, (err) => {
  if (err) trackError(err, { page: 'MyPage' });
});
</script>

<template>
  <div v-if="error" class="error-state">
    <p>Failed to load data</p>
    <button @click="refresh">Try Again</button>
  </div>
  <main v-else>
    <!-- content -->
  </main>
</template>
```

## Navigation Performance

### Promise Deduplication

The auth store's `fetchUser()` deduplicates concurrent calls by holding the in-flight promise, so
several callers in one page render share a single `/api/auth/me` round trip:

```typescript
// Multiple callers share the same in-flight request
await Promise.all([
  authStore.fetchUser(), // Makes the $fetch call
  authStore.fetchUser(), // Returns same promise — no extra request
  authStore.fetchUser(), // Returns same promise — no extra request
]);
```

**The promise must be declared inside the store's setup function, never at module scope.** A
module-scoped promise is one per server process rather than one per request, so under SSR a second
request awaits the first request's promise and its own store never populates — the user renders as
signed out. `app/stores/auth.ts` declares it inside the factory for exactly this reason, and
`tests/stores/auth.test.ts` covers the isolation.

This pattern is used by `auth-init.ts` (fires on both server and client, awaits only on the
server) and by the auth and guest middleware, which await the same promise later.

---

## Server-Side Patterns

### Caching / SWR

Use `defineCachedFunction` with stale-while-revalidate for expensive lookups:

```typescript
// server/utils/channel-markets.ts
export const getChannelMarkets = defineCachedFunction(
  async (event: H3Event) => {
    // ... read the channel from Geins
    return markets;
  },
  {
    name: CHANNEL_MARKETS_CACHE_NAME,
    // Tenant-aware. Hex: Nitro stores the key unescaped, and a colon becomes a storage level
    getKey: (event) => marketsResponseCacheKey(storefrontCacheKey(event)),
    swr: true, // Serve stale while revalidating
    maxAge: 60 * 60, // 1-hour cache
  },
);
```

### Rate Limiting

KV-backed sliding-window rate limiter (`server/utils/rate-limiter.ts`).
Uses `useStorage('kv')` — in-memory in dev, shared across instances when KV is backed by Redis.

```typescript
import { RateLimiter, getClientIp } from '../utils/rate-limiter';

const limiter = new RateLimiter({
  limit: 10,
  windowMs: 60_000,
  prefix: 'my-endpoint',
});

export default defineEventHandler(async (event) => {
  const clientIp = getClientIp(event);
  const result = await limiter.check(clientIp);
  if (!result.allowed) {
    throw createAppError(ErrorCode.RATE_LIMITED, 'Too many requests');
  }
  // ... handle request
});
```

Pre-configured limiters: `loginRateLimiter` (5 failed logins/min), `registerRateLimiter` (3/min) and `refreshRateLimiter` (10/min).

`getClientIp` keys on the `X-Forwarded-For` entry the trusted proxy appended, port stripped, and
ignores what the client sent itself. `NUXT_TRUSTED_PROXY_HOPS` says how many proxies append (1 on
Azure App Service, 0 locally, where the connection address is used). In Litium Cloud
(`RUNNING_IN_LITIUM_CLOUD=true`) Litium CDN replaces the header with the client IP alone, so the
first entry is the client.
To count only failures, as login does, `check` up front and `refund(key)` on success.

### Structured Logging

Always use `logger` from `server/utils/logger.ts` — never bare `console.*`:

```typescript
import {
  logger,
  createTenantLogger,
  createRequestLogger,
} from '../utils/logger';

// Default logger
logger.info('App started');
logger.error('Operation failed', error, { context: 'details' });

// Tenant-scoped (adds [tenant:hostname] prefix)
const log = createTenantLogger(hostname);
log.info('Processing order', { orderId: '123' });

// Request-scoped (adds correlation ID)
const reqLog = createRequestLogger(correlationId);
reqLog.info('Handling request', { path: '/api/products' });
```

### Service Error Handling — `wrapServiceCall`

All service functions (`server/services/*.ts`) use `wrapServiceCall` for standardized error handling. It re-throws H3 errors, maps known SDK errors to specific error codes, and wraps anything else as `EXTERNAL_API_ERROR`.

```typescript
// SDK-backed service (cart, checkout, auth, user) — with known error class
import { CartError } from '@geins/oms';

export async function getCart(cartId: string, event: H3Event) {
  const sdk = await getTenantSDK(event);
  return wrapServiceCall(
    () => sdk.oms.cart.get(cartId),
    'cart',
    CartError, // Known SDK error → maps to BAD_REQUEST
  );
}
```

```typescript
// GraphQL service (products, search, cms, brands, etc.) — no known error class
export async function getProducts(options: ProductListOptions, event: H3Event) {
  const sdk = await getTenantSDK(event);
  return wrapServiceCall(
    () =>
      sdk.core.graphql.query({
        queryAsString: loadQuery('product-lists/products.graphql'),
        variables: { ...options, ...getRequestChannelVariables(sdk, event) },
      }),
    'product-lists',
  );
}
```

The signature: `wrapServiceCall<T>(fn, service, knownError?, errorCode?)` — defined in `server/utils/errors.ts`.

### SDK Singleton

Per-tenant lazy singleton in `server/services/_sdk.ts`. Same tenant reuses the same SDK instance:

```typescript
import { getTenantSDK } from '../services/_sdk';

export default defineEventHandler(async (event) => {
  const sdk = await getTenantSDK(event); // Cached TenantSDK for this tenant
  const products = await sdk.core.products.list();
  return products;
});
```

## Further Reading

- [CMS Menu](./cms-menu.md) — how navigation menus are fetched from the Geins CMS and rendered.
- [Color Coercion](./color-coercion.md): how arbitrary CSS color strings from the merchant admin are coerced to canonical OKLCH and how the resilient parser keeps tenants alive.
- [Sidebar Info Card](./sidebar-info-card.md) — canonical class set for the bordered label-and-value cards used on portal detail pages.
- [PLP Sorting](./plp-sorting.md): how each sort option maps to the Geins SortType enum and when price sorts are hidden.
- [Images](./images.md): where an image URL comes from, how `sizes` and the width ladder pick a file, and which image gets priority.
