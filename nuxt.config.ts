// https://nuxt.com/docs/api/configuration/nuxt-config
import type { Environment } from './shared/types/common';
import type { NuxtPage } from 'nuxt/schema';
import { outlineRoundedSubset, readIconSet } from './config/icon-collections';
import { NOINDEX_ROUTE_RULES } from './config/noindex-routes';
import { resolveSentryReplayWorker } from './config/sentry-replay-worker';
import {
  cacheMount,
  ICON_CACHE_BASE,
  iconCacheMount,
} from './server/utils/cache-mounts';
import {
  RESOLVE_URL_CACHE_BASE,
  resolveUrlCacheMount,
} from './server/utils/resolve-url-cache';

/**
 * Recursively create /:market/:locale-prefixed copies of page routes.
 * Each prefixed route uses the same component file but with the market/locale
 * segments as route params, so Vue Router matches /se/sv/search natively.
 */
function createPrefixedRoutes(pages: NuxtPage[], depth = 0): NuxtPage[] {
  const result: NuxtPage[] = [];

  for (const page of pages) {
    const prefixedPath =
      depth === 0
        ? `/:market/:locale${page.path === '/' ? '' : page.path}`
        : page.path;

    const prefixed: NuxtPage = {
      ...page,
      name: depth === 0 ? `locale-${page.name ?? ''}` : page.name,
      path: prefixedPath,
      children: page.children?.length
        ? createPrefixedRoutes(page.children, depth + 1)
        : page.children,
    };

    result.push(prefixed);
  }

  return result;
}

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  // Off when E2E=1: the DevTools frame intercepts taps at phone viewports.
  devtools: { enabled: !process.env.E2E },

  hooks: {
    'pages:extend'(pages) {
      // Register /:market/:locale-prefixed versions of all page routes.
      // This allows named pages (search.vue, checkout.vue, index.vue, etc.)
      // to be reached via /se/sv/search, /se/sv/checkout, /se/sv/ etc.
      // Without this, only the [...slug] catch-all works with prefixed URLs.
      // See: server/middleware/00.locale-market.ts for URL parsing.
      const prefixed = createPrefixedRoutes(pages);
      pages.push(...prefixed);
    },
  },

  modules: [
    // Always needed (aliases, auto-imports, component resolution)
    '~~/modules/graphql-loader',
    '@nuxt/eslint',
    '@nuxt/icon',
    '@nuxtjs/tailwindcss',
    '@nuxtjs/i18n',
    '@nuxtjs/seo',
    '@nuxt/test-utils',
    'shadcn-nuxt',
    '@pinia/nuxt',

    // Runtime-only modules (skip during tests — no aliases or auto-imports needed)
    ...(!process.env.VITEST
      ? [
          '@sentry/nuxt/module',
          'nuxt-security',
          '@nuxt/fonts',
          '@nuxt/scripts',
          // Skipped when E2E=1: its vue-tracer overlay is another such layer.
          ...(process.env.E2E ? [] : ['@nuxt/hints']),
        ]
      : []),
  ],

  security: {
    // Nonce-based CSP requires a single SSR pass so header and tag nonces
    // match. Vite dev mode renders in multiple passes, producing different
    // nonces that the browser rejects. Enable nonce + SRI only in prod.
    nonce: process.env.NODE_ENV === 'production',
    sri: process.env.NODE_ENV === 'production',
    // Its removal writes `vite.esbuild.drop`, which Vite 8 ignores; the
    // production minifier drops console and debugger instead (`$production`).
    removeLoggers: false,
    headers: {
      // Strict CSP for production only. In dev, nuxt-security still sets
      // other security headers (X-Content-Type-Options, etc.) but CSP is
      // disabled to avoid blocking scripts/styles via nonce mismatches.
      contentSecurityPolicy:
        process.env.NODE_ENV === 'production'
          ? {
              'default-src': ["'none'"],
              'script-src': ["'self'", "'strict-dynamic'", "'nonce-{{nonce}}'"],
              // Inline styles are allowed wholesale. Vue, radix-vue, and the
              // tenant theme block all emit inline styles (element and
              // attribute) whose values are dynamic, so a nonce or hash
              // allowlist can never cover them: a nonce on an SSR <style> does
              // not propagate to client-injected styles, and positioning /
              // transition style attributes change at runtime. Anything short
              // of 'unsafe-inline' silently breaks styling in WebKit/Safari,
              // which enforces this directive far more strictly than Chromium.
              // The meaningful protection — blocking injected scripts — is kept
              // by the strict nonce-based script-src below; CSS injection is a
              // low risk once script execution is locked down.
              'style-src': [
                "'self'",
                "'unsafe-inline'",
                'https://fonts.googleapis.com',
              ],
              'font-src': ["'self'", 'https://fonts.gstatic.com'],
              'img-src': ["'self'", 'data:', 'https:'],
              'connect-src': [
                "'self'",
                'https://merchantapi.geins.io',
                'https://*.sentry.io',
                'https://www.google-analytics.com',
                'https://www.googletagmanager.com',
              ],
              'frame-ancestors': [
                "'self'",
                'https://*.geins.io',
                'https://*.litium.io',
              ],
              // The two hosts VideoWidget.vue embeds.
              'frame-src': [
                "'self'",
                'https://www.youtube.com',
                'https://player.vimeo.com',
              ],
              'base-uri': ["'none'"],
              'form-action': ["'self'"],
              'object-src': ["'none'"],
              'script-src-attr': ["'none'"],
              'manifest-src': ["'self'"],
              'worker-src': ["'self'"],
              'upgrade-insecure-requests': true,
            }
          : false,
      xContentTypeOptions: 'nosniff',
      xFrameOptions: false,
      referrerPolicy: 'strict-origin-when-cross-origin',
      crossOriginEmbedderPolicy: false,
      // Merged into the module's defaults, which keep the other features off.
      permissionsPolicy: {
        fullscreen: [
          'self',
          '"https://www.youtube.com"',
          '"https://player.vimeo.com"',
        ],
      },
    },
    rateLimiter: false,
    requestSizeLimiter: false,
    xssValidator: false,
    corsHandler: false,
  },

  fonts: {
    families: [
      { name: 'Geist', provider: 'fontsource', weights: [400, 500, 600, 700] },
      // Served by the tenant's Google Fonts link; self-hosting it too downloads it twice.
      { name: 'Hanuman', provider: 'none' },
    ],
  },

  i18n: {
    restructureDir: 'app',
    defaultLocale: 'sv',
    locales: [
      { code: 'en', language: 'en', name: 'English', file: 'en.json' },
      { code: 'sv', language: 'sv-SE', name: 'Svenska', file: 'sv.json' },
      { code: 'nb', language: 'nb-NO', name: 'Norsk', file: 'nb.json' },
      { code: 'fi', language: 'fi-FI', name: 'Suomi', file: 'fi.json' },
      { code: 'da', language: 'da-DK', name: 'Dansk', file: 'da.json' },
      { code: 'de', language: 'de-DE', name: 'Deutsch', file: 'de.json' },
    ],
    langDir: 'locales',
    strategy: 'no_prefix',
    detectBrowserLanguage: false,
  },

  // @nuxtjs/seo configuration — per-tenant values set at request time
  // by server/middleware/seo-config.ts
  site: {
    // Placeholder — overridden per-request by server/middleware/seo-config.ts
    url: 'https://portal.litium.com',
    name: 'Sales Portal',
  },
  robots: { enabled: true },
  sitemap: {
    enabled: true,
    sources: ['/api/__sitemap__/urls'],
    // The app's own pages: account, cart, portal and the like.
    excludeAppSources: true,
    // The source keeps the list (server/services/sitemap.ts).
    cacheMaxAgeSeconds: 0,
  },
  routeRules: NOINDEX_ROUTE_RULES,
  schemaOrg: { enabled: true },
  // A page without its own title would otherwise be named after its last
  // route segment ("Sv" on /se/sv/), which schema.org's WebPage now picks up.
  seo: { fallbackTitle: false },
  ogImage: { enabled: false },
  linkChecker: { enabled: false },
  // Bundled and on by default since @nuxtjs/seo 6; neither is adopted here.
  aiReady: false,
  skewProtection: false,

  // Sentry build-time configuration for source maps (optional)
  // If SENTRY_AUTH_TOKEN is not set, source maps won't be uploaded
  // If SENTRY_DSN (server) is not set, server-side error tracking will be disabled at runtime
  sentry: {
    // Sentry organization and project slugs for source map uploads
    // Only required if you want source map uploads
    org: process.env.SENTRY_ORG || '',
    project: process.env.SENTRY_PROJECT || '',
    // Auth token for source map uploads (optional - if not set, source maps won't be uploaded)
    authToken: process.env.SENTRY_AUTH_TOKEN || '',
    // Without this the built server entry never imports sentry.server.config.mjs,
    // so the SDK is shipped in the image but never initialises and nothing is
    // reported from Azure. `nuxt dev` loads it either way, which is what makes
    // the gap invisible locally. The alternative is a --import flag on the
    // Dockerfile CMD, which breaks the moment anyone changes how the container
    // starts; this keeps it in the build.
    autoInjectServerSentry: 'top-level-import',
    // Replay's inlined worker starts from a `blob:` URL, which `worker-src`
    // refuses. sentry.client.config.ts passes a served one instead.
    bundleSizeOptimizations: { excludeReplayWorker: true },
  },

  // Enable client-side source maps for better error stack traces
  sourcemap: {
    client: 'hidden',
  },

  pinia: {
    storesDirs: ['./app/stores/**'],
  },

  css: ['~/assets/css/tailwind.css'],

  /**
   * ============================================================================
   * RUNTIME CONFIGURATION
   * ============================================================================
   *
   * All values below can be overridden at RUNTIME using environment variables.
   * Nuxt automatically maps config keys to env vars:
   *
   *   runtimeConfig.someKey         → NUXT_SOME_KEY
   *   runtimeConfig.nested.key      → NUXT_NESTED_KEY
   *   runtimeConfig.public.someKey  → NUXT_PUBLIC_SOME_KEY
   *
   * ┌─────────────────────────────────────────────────────────────────────────┐
   * │ WHERE TO SET ENVIRONMENT VARIABLES                                      │
   * ├─────────────────────────────────────────────────────────────────────────┤
   * │ AZURE APP SERVICE (runtime)     │ GITHUB SECRETS (build-time only)     │
   * │ ─────────────────────────────── │ ──────────────────────────────────── │
   * │ NUXT_MERCHANT_API_URL           │ SENTRY_AUTH_TOKEN                    │
   * │ NUXT_GEINS_TENANT_API_URL       │ SENTRY_ORG                           │
   * │ NUXT_STORAGE_DRIVER             │ SENTRY_PROJECT                       │
   * │ NUXT_STORAGE_REDIS_URL          │                                      │
   * │ NUXT_STORAGE_REDIS_PASSWORD     │                                      │
   * │ NUXT_HEALTH_CHECK_SECRET        │                                      │
   * │ NUXT_EXTERNAL_API_BASE_URL      │                                      │
   * │ NUXT_SENTRY_DSN                 │                                      │
   * │ SENTRY_ENVIRONMENT              │                                      │
   * │ NUXT_PUBLIC_SENTRY_DSN          │                                      │
   * │ NUXT_PUBLIC_SENTRY_ENVIRONMENT  │                                      │
   * │ NUXT_WEBHOOK_SECRET              │                                      │
   * │ NUXT_LOGGING_VERBOSE_REQUESTS   │                                      │
   * │ NUXT_PUBLIC_FEATURES_ANALYTICS  │                                      │
   * │ NUXT_CONFIGURATOR_BACKEND       │                                      │
   * └─────────────────────────────────────────────────────────────────────────┘
   *
   * NOTE: Values set here are defaults. Azure env vars override them at runtime.
   * Do NOT use process.env here - let Nuxt handle the mapping automatically.
   */
  runtimeConfig: {
    // ── Private Config (server-side only, not exposed to client) ────────────

    // The merchant-api GraphQL URL the Geins SDK talks to; empty means the
    // SDK's default endpoint.
    // Azure: NUXT_MERCHANT_API_URL (an app setting only when set)
    merchantApiUrl: '',

    // Geins store-settings registry
    // Azure: NUXT_GEINS_TENANT_API_URL
    geins: {
      tenantApiUrl: 'https://merchantapi.geins.io/store-settings',
    },

    // KV storage (`useStorage('kv')`): tenant configs, rate limits, webhook dedup.
    // `redis` mounts Redis at startup (server/plugins/00.storage.ts); `memory`
    // or empty keeps it in memory. Any other value, or `redis` without a
    // connection string, stops the server from starting.
    // redisUrl: a redis:// or rediss:// URL (Azure), or the .NET format Litium
    // Cloud injects, `host:26379,host:26379,serviceName=mymaster` (Sentinel).
    // redisPassword: Litium Cloud's separately injected password.
    // Azure: NUXT_STORAGE_DRIVER=redis, NUXT_STORAGE_REDIS_URL=rediss://...
    storage: {
      driver: 'memory',
      redisUrl: '',
      redisPassword: '',
    },

    // Proxies in front of the app that append to X-Forwarded-For; rate limits
    // key on the entry the outermost one wrote. 0 ignores the header.
    // Azure: NUXT_TRUSTED_PROXY_HOPS=1 (set by Bicep)
    trustedProxyHops: 0,

    // Secret for accessing detailed health check metrics
    // Azure: NUXT_HEALTH_CHECK_SECRET=your-secret-here
    healthCheckSecret: '',

    // RSS thresholds for /api/health, in MB: alarms sized for Node 24 under
    // the production heap cap (server/utils/health-memory.ts).
    // Azure: NUXT_HEALTH_RSS_DEGRADED_MB, NUXT_HEALTH_RSS_UNHEALTHY_MB
    health: {
      rssDegradedMb: 500,
      rssUnhealthyMb: 1200,
    },

    // External API base URL for the proxy
    // Azure: NUXT_EXTERNAL_API_BASE_URL=https://your-external-api.com
    externalApiBaseUrl: 'https://api.app.com',
    // Sentry error tracking (server-side only)
    // Azure: NUXT_SENTRY_DSN=https://xxx@sentry.io/xxx
    // Note: DSN is kept server-side only to avoid exposing configuration to clients.
    // Client-side error tracking is disabled by default for security hardening.
    sentry: {
      dsn: '',
    },

    // Shared secret for webhook signature verification
    // Azure: NUXT_WEBHOOK_SECRET=your-shared-secret-here
    webhookSecret: '',

    // Logging configuration
    // Azure: NUXT_LOGGING_VERBOSE_REQUESTS=true
    logging: {
      // When true, request logs include full headers (sanitized).
      // Useful for debugging but can be noisy in production.
      verboseRequests: false,
    },

    // Which implementation answers a product-configuration request. Empty
    // means 'merchant-api'; 'fixture' is the e2e override (CI and local
    // Playwright only), and any other value stops the server at startup
    // (server/services/configurator-backend-name.ts).
    configurator: {
      backend: '',
    },

    // When true, 500 responses include the error stack trace.
    // Always off in production by default — flip to debug live incidents.
    // Correlation ID + message + tenantId are surfaced regardless so
    // support can trace any error via App Insights without this flag.
    // Azure: NUXT_DEBUG_ERRORS=true
    debugErrors: false,

    // ── Public Config (exposed to client) ───────────────────────────────────
    public: {
      // App metadata (typically not overridden)
      appName: 'Sales Portal',
      appVersion: '1.0.1',
      versionX: 'n/a',

      // Build info - set by GitHub Actions during build, not in Azure
      commitSha: process.env.GITHUB_SHA || 'n/a',

      // Environment detection
      environment: (process.env.NODE_ENV as Environment) || 'development',

      // Feature flags
      // Azure: NUXT_PUBLIC_FEATURES_ANALYTICS=true
      features: {
        analytics: false,
      },

      // Sentry (browser). These keys must be declared here even though both
      // default to empty: Nitro's applyEnv walks only keys that already
      // exist, so an undeclared nested key means NUXT_PUBLIC_SENTRY_* is
      // read and silently dropped, and Sentry.init never runs client-side.
      // Azure: NUXT_PUBLIC_SENTRY_DSN, NUXT_PUBLIC_SENTRY_ENVIRONMENT
      sentry: {
        dsn: '',
        environment: '',
      },
    },
  },

  nitro: {
    storage: {
      // No build-time `kv` mount: without one it lives on the root memory
      // driver, and server/plugins/00.storage.ts mounts Redis there at
      // runtime when configured.
      [RESOLVE_URL_CACHE_BASE]: resolveUrlCacheMount,
    },
    // Enable compression
    compressPublicAssets: true,
    // Production optimizations
    minify: true,
    // Replaces Nitro's default "Server Error" scrubber with one that
    // surfaces the real message, correlation ID, tenantId, and stack
    // (stack only when NUXT_DEBUG_ERRORS=true). See server/error.ts.
    errorHandler: '~~/server/error',
  },

  components: [
    {
      path: '~/components',
      pathPrefix: false,
    },
  ],

  icon: {
    // SSR: collections bundled into the server, served via the /api/_nuxt_icon
    // endpoint for icons not in the client bundle below. lucide in full;
    // Material Symbols only in the rounded outline style, the icons a merchant
    // names in a USP block (app/utils/usp.ts).
    serverBundle: {
      collections: [
        'lucide',
        outlineRoundedSubset(readIconSet('material-symbols')),
      ],
    },
    // Off: an icon missing from the bundle renders nothing instead of being
    // fetched from api.iconify.design, by the server or the browser.
    fallbackToApi: false,
    // Client bundle: statically-named icons are auto-discovered via `scan`.
    // Names that are only known at runtime (passed as props, computed from
    // config, looked up in a map) MUST be listed here. The scanner cannot
    // see them, and without an entry here every client-side render of that
    // icon costs a round-trip to /api/_nuxt_icon, with a brief flicker on
    // cold cache and silent failure if the endpoint is unreachable.
    // See docs/conventions/icons.md for the rule and how to extend the list.
    clientBundle: {
      scan: true,
      icons: [
        // pages/portal/index.vue → PortalStatCard
        'lucide:file-text',
        'lucide:shopping-bag',
        'lucide:package',
        'lucide:users',
        // components/portal/PortalShell.vue → tab strip
        'lucide:layout-dashboard',
        'lucide:list',
        'lucide:building-2',
        // pages/portal/favorites.vue → view-toggle (both grid + list)
        'lucide:layout-grid',
        // components/layout/footer/LayoutFooterMain.vue → social row
        'lucide:facebook',
        'lucide:instagram',
        'lucide:twitter',
        'lucide:linkedin',
        'lucide:youtube',
      ],
    },
  },

  shadcn: {
    prefix: '',
    componentDir: './app/components/ui',
  },

  // TypeScript configuration
  typescript: {
    strict: true,
    typeCheck: false, // Disable for faster builds, run separately in CI
  },

  // App configuration
  app: {
    head: {
      charset: 'utf-8',
      viewport: 'width=device-width, initial-scale=1',
      link: [{ rel: 'preconnect', href: 'https://merchantapi.geins.io' }],
    },
  },

  // Experimental features
  experimental: {
    payloadExtraction: true,
    buildCache: true,
    // An old tab notices a new build within about 5 minutes, and Nuxt's
    // chunk-reload makes its next navigation a full load.
    checkOutdatedBuildInterval: 5 * 60 * 1000,
  },

  // `nuxt dev` otherwise listens on the hostname `localhost`, which Node
  // resolves to ::1 first — the dnsmasq wildcard answers 127.0.0.1, so local
  // hostnames would reach nothing. HOST/NUXT_HOST/NITRO_HOST still override
  // this, which is how `local:dev --lan` binds every interface.
  devServer: {
    host: '127.0.0.1',
  },

  // Vite configuration
  vite: {
    resolve: {
      alias: {
        // `?url` emits the file under /_nuxt/ and imports its URL. A Vite alias
        // because Nuxt's own would put the query into the generated tsconfig.
        '#sentry-replay-worker': `${resolveSentryReplayWorker()}?url`,
      },
    },
    plugins: [
      // Vite writes preloaded CSS names into a chunk after its hash is final,
      // so a renamed stylesheet could change a chunk without renaming it and
      // a browser's cached copy then failed SRI (nuxt/nuxt#36136). A salt per
      // commit renames every chunk; drop it once that is fixed upstream.
      {
        name: 'salt-chunk-hash',
        augmentChunkHash: () => process.env.GITHUB_SHA,
      },
    ],
    server: {
      allowedHosts: ['.litium.test'],
    },
  },

  $production: {
    nitro: {
      // Production only: `pnpm dev` keeps `cache` on disk (.nuxt/cache).
      storage: {
        cache: cacheMount,
        [ICON_CACHE_BASE]: iconCacheMount,
      },
    },
    vite: {
      build: {
        rolldownOptions: {
          output: {
            minify: { compress: { dropConsole: true, dropDebugger: true } },
          },
        },
      },
    },
  },
});
