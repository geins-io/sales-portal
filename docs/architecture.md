---
outline: deep
---

# Sales Portal Architecture

This document provides a comprehensive overview of the Sales Portal architecture, covering multi-tenant support, theming capabilities, and the overall system design.

## Table of Contents

- [Overview](#overview)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Multi-Tenant Architecture](#multi-tenant-architecture)
- [Theming System](#theming-system)
- [API Layer](#api-layer)
- [Configuration](#configuration)
- [Error Handling & Logging](#error-handling--logging)
- [SEO & Analytics](#seo--analytics)
- [Development Guidelines](#development-guidelines)

---

## Overview

The Sales Portal is a multi-tenant storefront application built on Nuxt 4, designed to serve multiple merchants/brands from a single codebase. Each tenant can have their own:

- **Branding** (logos, colors, typography)
- **Theme** (complete visual customization via CSS variables)
- **Configuration** (features, settings, integrations)
- **Content** (via CMS integration)

### Key Features

- **Multi-Tenant Support**: Single deployment serves multiple tenants based on hostname
- **Self-Service Theming**: Tenants can customize appearance without code changes
- **Managed Hosting**: Infrastructure-as-code approach for consistent deployments
- **Type-Safe**: Full TypeScript support throughout the codebase
- **Modern UI**: Built on shadcn-vue + Tailwind CSS 4 design system
- **Product configurator**: Configurable products are built by the buyer before they are bought — see [How the configurator behaves](/configurator-behaviour) and the [technical reference](/configurator)

---

## Tech Stack

| Technology            | Purpose                                                       |
| --------------------- | ------------------------------------------------------------- |
| **Nuxt 4**            | Vue 3 meta-framework with SSR, routing, and server middleware |
| **Vue 3**             | Reactive UI framework with Composition API                    |
| **Tailwind CSS 4**    | Utility-first CSS framework with design tokens                |
| **shadcn-vue**        | Accessible UI component library (Reka UI based)               |
| **TypeScript**        | Static typing and enhanced developer experience               |
| **Nitro**             | Server engine with multi-platform deployment support          |
| **ESLint + Prettier** | Code quality and formatting                                   |
| **PNPM**              | Fast, disk-efficient package manager                          |

### External Integrations

- **Geins SDK**: E-commerce platform integration (products, orders, customers)
- **Redis/KV Storage**: Tenant configuration persistence (production)
- **File System**: Local storage for development

---

## Project Structure

```
/
├── app/                        # Frontend application code
│   ├── app.vue                 # Root Vue component
│   ├── assets/
│   │   └── css/
│   │       └── tailwind.css    # Tailwind config + design tokens + fallback defaults
│   ├── components/
│   │   ├── layout/             # Header, Footer, Navigation components
│   │   ├── shared/             # Reusable cross-page components
│   │   │   ├── AddressBlock.vue      # Billing/shipping address card (used in quotes + orders)
│   │   │   ├── ProductThumbnail.vue  # Product image with GeinsImage CDN + fallback icon
│   │   │   └── GeinsImage.vue        # Every product/CMS image: library srcset or legacy raw (docs/patterns/images.md)
│   │   └── ui/                 # shadcn-vue UI primitives
│   ├── composables/
│   │   ├── useTenant.ts        # Tenant data access
│   │   ├── useErrorTracking.ts # Error tracking & reporting
│   │   ├── useFeatureAccess.ts # Feature access control (auth gating)
│   │   ├── useAnalyticsConsent.ts # Per-tenant analytics consent (GDPR)
│   │   ├── useImpersonation.ts    # Admin impersonation state (spoofed-by cookie)
│   │   ├── useCmsPreview.ts       # CMS preview mode toggle
│   │   ├── useLocaleMarket.ts     # Locale/market selection + localePath()
│   │   ├── useMenuData.ts         # CMS menu navigation data
│   │   ├── usePagination.ts       # Client-side pagination (page/total/ellipsis/clamp)
│   │   └── useSeoLinks.ts         # Canonical + hreflang links
│   ├── layouts/
│   │   └── default.vue         # Default page layout
│   ├── lib/
│   │   └── utils.ts            # Utility functions (cn, etc.)
│   ├── pages/                  # File-based routing (type-prefixed)
│   │   ├── c/[...category].vue # Category PLP (/c/...)
│   │   ├── p/[...alias].vue    # Product PDP (/p/...)
│   │   ├── b/[...brand].vue    # Brand PLP (/b/...)
│   │   ├── s/[query].vue       # Search results (/s/...)
│   │   ├── [...slug].vue       # CMS content catch-all
│   │   └── index.vue           # Homepage
│   ├── utils/
│   │   ├── client-helpers.ts      # SSR-safe browser APIs (safeConfirm, safeScrollTo, etc.)
│   │   ├── filter-labels.ts       # PLP filter group label i18n dictionary (ralph-storefront pattern)
│   │   ├── quote-status.ts        # One map: quote status → Badge variant and label key
│   │   └── logger.ts              # Client-side structured logging
│   └── plugins/
│       ├── 00.refusal-redirect.client.ts # window.fetch watcher — SESSION_EXPIRED → sign-in, with the way back
│       ├── identity-watch.client.ts # Learns of a sign-in, sign-out or customer switch in another tab
│       ├── auth-init.ts        # Early auth session check (parallel with tenant)
│       ├── cart-init.ts        # SSR cart hydration; client reuses Nuxt payload
│       ├── cms-preview-listener.client.ts # PostMessage listener for CMS Studio iframe preview
│       ├── error-context.ts    # Sentry tenant/user context + navigation breadcrumbs
│       ├── favorites-init.client.ts # Favorites hydration from storage
│       ├── i18n-locale.ts      # Tenant default locale when the URL has no prefix
│       ├── tenant-seo.ts       # SEO meta tags, lang attr, schema.org
│       └── tenant-analytics.ts # GA/GTM with consent gating (client-only)
│       # Theming is NOT a client plugin — see server/plugins/04.tenant-css.ts
│
├── server/                     # Backend/server code
│   ├── api/
│   │   ├── config.get.ts       # Tenant config endpoint
│   │   └── external/
│   │       └── [...].ts        # Proxy for external APIs
│   ├── middleware/             # runs AFTER plugin request hooks — see Request Flow
│   │   ├── 00.locale-market.ts # Parses /{market}/{locale}/, cookies, root redirect
│   │   ├── 01.buyer-market.ts  # 302s a buyer off a market their pricelist disallows
│   │   ├── 02.identity-guard.ts # 409s a write from a page rendered for another identity
│   │   ├── cache-headers.ts    # Vary + s-maxage + stale-while-revalidate
│   │   └── csrf-guard.ts       # Rejects non-JSON content types on mutating requests (415)
│   ├── schemas/
│   │   ├── store-settings.ts   # Zod schema + inferred types (ADR-007)
│   │   └── api-input.ts        # Zod schemas for POST route validation
│   ├── services/               # Service layers
│   │   ├── tenant-config.ts    # Tenant config accessor (ADR-007)
│   │   ├── _sdk.ts             # SDK factory (per-tenant singleton cache)
│   │   ├── auth.ts             # CRM auth (login, logout, refresh)
│   │   ├── user.ts             # CRM user (profile, register)
│   │   ├── cms.ts              # CMS (menu, pages, areas) — language fallback, displaySetting, preview
│   │   ├── cart.ts             # OMS cart operations
│   │   ├── checkout.ts         # OMS checkout + orders
│   │   ├── orders.ts           # OMS order lookup
│   │   ├── products.ts         # Direct GraphQL (no SDK PIM yet)
│   │   ├── product-lists.ts    # Listing, filtering, category/brand pages
│   │   ├── search.ts           # Product search
│   │   ├── brands.ts           # Brand listing
│   │   ├── categories.ts       # Category listing
│   │   ├── channels.ts         # Storefront config
│   │   ├── newsletter.ts       # Newsletter subscribe
│   │   ├── quotes.ts           # Quotation management (real Geins GraphQL API)
│   │   ├── purchased-products.ts # Purchased product aggregation from order history
│   │   ├── url-resolver.ts     # Resolves/repairs entity URLs (ADR-017, ADR-019)
│   │   ├── company.ts          # B2B organisation data
│   │   ├── _locale-fallback.ts # Locale fallback for products + product-lists
│   │   ├── index.ts            # Re-exports all services
│   │   └── graphql/            # .graphql query files + loader
│   │   # Saved lists are client-side only — no server service. See
│   │   # docs/patterns/lists.md.
│   │       ├── loader.ts       # Reads .graphql files, resolves fragments
│   │       ├── fragments/      # Shared GraphQL fragments
│   │       ├── products/       # Product queries/mutations
│   │       ├── product-lists/  # Listing + filter queries
│   │       ├── search/         # Search queries
│   │       ├── brands/         # Brand queries
│   │       ├── categories/     # Category queries
│   │       ├── channels/       # Channel queries
│   │       ├── newsletter/     # Newsletter mutations
│   │       ├── quotes/         # Quotation queries + mutations (list, get, accept, reject)
│   │       │                   #   Uses fragments: QuotationCartItem, QuotationCartSummary,
│   │       │                   #   QuotationCore, QuotationWithAddresses
│   │       └── orders/         # Order list query
│   ├── plugins/
│   │   ├── 02.tenant-context.ts # Request-level tenant context + tenantId resolution + config caching
│   │   ├── 01.request-logging.ts # Correlation ID, request timing, tenant-scoped logging
│   │   └── 04.tenant-css.ts    # Tenant CSS + fonts + favicon injection into HTML
│   ├── utils/
│   │   ├── tenant.ts           # Tenant resolution, fetching, hostname mapping, negative cache
│   │   ├── tenant-css.ts       # CSS/theme generation (colors, radius, fonts, override CSS)
│   │   ├── theme.ts            # OKLCH color derivation
│   │   ├── cookies.ts          # Cookie helpers (auth, tenant, cart, preview, locale)
│   │   ├── errors.ts           # Error codes, createAppError, wrapServiceCall
│   │   ├── sanitize.ts         # CSS/HTML/URL sanitization (tenant CSS, HTML attrs)
│   │   ├── rate-limiter.ts     # Per-endpoint rate limiters (login, register, refresh)
│   │   ├── auth.ts             # Auth token validation helpers
│   │   ├── locale.ts           # getRequestLocale, getRequestMarket (cookie-based)
│   │   ├── seo.ts              # SEO utilities (buildSiteUrl, isIndexable)
│   │   ├── feature-access.ts   # Server-side feature gating (canAccessFeatureServer, assertFeatureAccess)
│   │   ├── logger.ts           # Structured logging
│   │   ├── webhook-handler.ts  # Webhook checks around a tenant config refresh
│   │   └── webhook.ts          # Webhook signature verification
│   ├── routes/
│   │   └── llms.txt.ts         # Per-tenant /llms.txt (cached 1h)
│   └── event-context.d.ts      # H3 context type extensions
│
├── shared/                     # Shared code (client + server)
│   ├── constants/
│   │   └── storage.ts          # KV_STORAGE_KEYS, LOCAL_STORAGE_KEYS, COOKIE_NAMES
│   ├── utils/
│   │   ├── feature-access.ts   # Evaluator registry (evaluateAccess, canAccessFeature)
│   │   ├── locale-market.ts    # Pure locale/market parser (resolveLocaleMarket, SupportedLocale)
│   │   ├── redirect.ts         # isSafeInternalPath — open-redirect guard
│   │   └── filters.ts          # Filter builder + sort map
│   └── types/
│       ├── index.ts            # Type exports
│       ├── tenant-config.ts    # Tenant configuration types
│       ├── layout.ts           # Layout-related types
│       ├── quote.ts            # Quote, QuoteLineItem, QuoteAddress, QuoteCompany, QuoteStatus
│       └── commerce.ts         # OrderSummaryType, DetailProduct, CampaignInfo
│
├── mockdata/                   # Mock API responses for development
├── public/                     # Static assets
├── tests/                      # Test suite
│   ├── components/             # Component tests (mount + assert DOM)
│   ├── composables/            # Composable tests (usePagination, useLocaleMarket, etc.)
│   ├── server/                 # Server service + API route tests
│   ├── stores/                 # Pinia store tests
│   ├── utils/                  # Utility function tests (filter-labels, quote-status, etc.)
│   ├── unit/                   # Plugin + pure function unit tests
│   ├── fixtures/               # Shared test factories (makeQuote, makeQuoteListItem, makeRawQuotationCart)
│   ├── e2e/                    # Playwright E2E tests
│   └── utils/component.ts      # Shared mount helper + global stubs (Icon, NuxtIcon, NuxtLink)
│
├── docs/                       # Documentation
│   ├── adr/                    # Architecture Decision Records
│   ├── conventions/            # Coding standards
│   ├── patterns/               # Implementation patterns
│   └── guide/                  # VitePress user guide
│
├── nuxt.config.ts              # Nuxt configuration
├── package.json                # Dependencies and scripts
├── tsconfig.json               # TypeScript configuration
└── eslint.config.mjs           # ESLint configuration
```

### Portal Pages

Authenticated user portal at `/portal/`:

| Page                 | Route                             | Features                                                                                                                                                                          |
| -------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overview             | `/portal`                         | Stat cards, latest orders, pending quotes, saved lists, purchased products                                                                                                        |
| Orders               | `/portal/orders`                  | Order history table, search, pagination, status badges                                                                                                                            |
| Order Detail         | `/portal/orders/[id]`             | Items table, summary sidebar, addresses, reorder button                                                                                                                           |
| Quotations           | `/portal/quotations`              | Quote list (real Geins GraphQL), search, pagination, a status pill per API quotation status                                                                                       |
| Quotation Detail     | `/portal/quotations/[id]`         | Items table, shipping/tax summary, customer info, invoice/delivery address blocks, accept/decline with error banner, back link, section icons                                     |
| Order from Quotation | `/portal/quotations/[id]/order`   | Checkout layout: the quotation's lines, summary, company, addresses and payment terms read-only; terms box; places the order. Not gated by `orderPlacement`                       |
| Quote Request        | `/portal/quotations/[id]/request` | Checkout parts: a `REQUEST_DRAFT`'s lines read-only; desired date, reference and message; no terms box; writes the details, then sends the request. Other statuses go to the view |
| Products             | `/portal/products`                | Purchased product history, aggregated from orders                                                                                                                                 |
| Saved Lists          | `/portal/lists`                   | List of named lists. Client-only via SDK ListsSession (localStorage). Create + open detail.                                                                                       |
| List Detail          | `/portal/saved-lists/[id]`        | Items as ProductCards. Add-all-to-cart, rename, delete, remove items. Items are product aliases — fresh product data fetched at render time.                                      |
| Account              | `/portal/account`                 | User profile form                                                                                                                                                                 |
| Organisation         | `/portal/organisation`            | Company details via `/api/portal/company`                                                                                                                                         |
| Organisation People  | `/portal/organisation/persons`    | People belonging to the company                                                                                                                                                   |
| Favorites            | `/portal/favorites`               | Wishlist via SDK ListsSession (same store as saved lists, just the built-in `__favorites__` list)                                                                                 |

---

## Multi-Tenant Architecture

### How Tenancy Works

The system identifies tenants based on the request hostname. Each tenant is mapped to a configuration that defines their branding, theme, and features.

```
┌─────────────────┐      ┌─────────────────┐      ┌─────────────────┐
│ alpha.example   │      │ beta.example    │      │ gamma.example   │
└────────┬────────┘      └────────┬────────┘      └────────┬────────┘
         │                        │                        │
         └────────────────────────┼────────────────────────┘
                                  │
                    ┌─────────────▼─────────────┐
                    │    Sales Portal Server    │
                    │                           │
                    │  1. Extract hostname      │
                    │  2. Lookup tenant config  │
                    │  3. Inject into context   │
                    │  4. Serve themed response │
                    └───────────────────────────┘
```

### Request Flow

```
┌─ request hook ────────────────────────────────────────────┐
│  01.request-logging   timer, correlation ID               │
│  02.tenant-context    hostname → resolveTenant() → ctx    │
└───────────────────────────────────────────────────────────┘
                            ↓
┌─ middleware ──────────────────────────────────────────────┐
│  00.locale-market     parse /{market}/{locale}/, cookies, │
│                       trailing-slash + root redirects     │
│  01.buyer-market      block buyer on disallowed market    │
│  02.identity-guard    refuse a write from a stale tab     │
│  cache-headers        Vary + Cache-Control for page routes│
│  csrf-guard           reject non-JSON mutating /api/ calls│
│  seo-config           per-tenant site config: URL,        │
│                       locale, indexability                │
└───────────────────────────────────────────────────────────┘
                            ↓
              route match → handler → data fetch
                            ↓
┌─ render:html ─────────────────────────────────────────────┐
│  04.tenant-css          data-theme, CSS, favicon, fonts   │
└───────────────────────────────────────────────────────────┘

  'error' / 'beforeResponse' → 01.request-logging
```

**Plugin numbers are registration order, not execution order.** Each file in `server/plugins/`
registers a hook, and the hooks fire in different phases. Nitro calls `callHook('request')` from the
h3 app's `onRequest`, before any `h3App.use()` handler — and middleware are `use()` handlers, so
request hooks always run first. nuxt-site-config starts its per-request stack in a request hook
registered before ours, so the tenant values are pushed from middleware (`seo-config.ts`), once
`02.tenant-context` and `00.locale-market` have run.

`00.locale-market.ts` is middleware deliberately — `sendRedirect` there lets `nuxt-security` apply
route-rule headers before the redirect flushes, instead of throwing `ERR_HTTP_HEADERS_SENT`.

`resolveTenant()`: negative cache → `tenant:id:{hostname}` → `tenant:config:{storefront key}` →
merchant API. Cache hits are re-checked against the config's own hostname list, self-healing stale
aliases. A stored config 60 minutes old or more is used and refreshed behind the request; a refresh
that fails keeps it (see [ADR-009](adr/009-webhook-cache-invalidation.md)). Missing or inactive tenants do not resolve, nor does a hostname the returned tenant does not
register (the merchant API matches by substring), in every environment: the tenant plugin answers
404 without rendering, and 503 when the merchant API could not be reached at all (see
`server/plugins/02.tenant-context.ts`). In development every lookup logs
one `[tenant] resolve host=… kv=… api=… outcome=…` line, and the 404 page repeats it; the
`outcome=` token separates `unknown-tenant` (the merchant API answered 404) from
`transport-failure` (it could not be reached). Failed lookups log at warn; resolved ones at debug,
which `nuxt dev` only prints with `CONSOLA_LEVEL=4` (the CLI wraps `console` in consola, whose
default level drops `console.debug`). A production build emits neither.

Two hostnames, easily confused:

```
event.context.tenant.hostname         → what the browser asked for, lower case, no port
event.context.tenant.config.hostname  → the tenant's canonical host
```

They differ under an alias or custom domain, and canonical output must use the config one.

### Tenant Context

The tenant context is available in all server handlers via `event.context.tenant`:

```typescript
// In any server route/middleware
export default defineEventHandler((event) => {
  const { hostname, tenantId, config } = event.context.tenant;
  // hostname: Request hostname (e.g., "example.litium.test")
  // tenantId: Resolved tenant ID (e.g., "example") — set for page routes, optional for API routes
  // config: Full TenantConfig object (cached per-request, avoids redundant KV lookups)
});
```

Plugin `02.tenant-context.ts` resolves the tenant once per request and stores the full `TenantConfig` in `event.context.tenant.config`. Downstream plugins (03, 04), services, and routes read from context instead of re-resolving.

### Storage Keys

Tenant data uses a 2-step KV lookup model so a storefront with multiple hostnames (primary, aliases) stores its config only once:

- `tenant:id:{hostname}` → storefront key (string) — one entry per hostname
- `tenant:config:{storefront key}` → `{ answer, fetchedAt }`, the merchant API's answer as received and when it was asked for — stored once. Each instance builds its `TenantConfig` from it and keeps that in memory, shared by every request: never write to it

The storefront key is the Geins account and channel, `{accountName}:{channel}|{tld}` (e.g. `acme:1|se`), from `storefrontKey()` in `server/utils/tenant.ts`. Not the account name alone: every channel of an account shares it, so two channels would share one entry. When account or channel is empty, the key falls back to the config's hostname, then the requested hostname. The stored tenant config, the channel-markets cache, the per-storefront SDK instance and the category tree use the same key.

Lookup: `hostname` → storefront key → `TenantConfig`. On cache miss, `resolveTenant()` fetches from the API and writes all hostname mappings + the answer under the storefront key.

---

## Theming System

### Design Token Architecture

The theming system uses CSS custom properties (variables) that map to Tailwind CSS 4 design tokens:

```
┌─────────────────────────────────────────────────────────────┐
│                    CSS Custom Properties                     │
│  --primary, --background, --foreground, --border, etc.      │
└─────────────────────────────────────┬───────────────────────┘
                                      │
                    ┌─────────────────▼─────────────────┐
                    │      Tailwind CSS 4 Theme         │
                    │  @theme { --color-primary: ... }  │
                    └─────────────────┬─────────────────┘
                                      │
                    ┌─────────────────▼─────────────────┐
                    │      Component Classes            │
                    │  bg-primary, text-foreground      │
                    └───────────────────────────────────┘
```

### Theme Configuration

Each tenant defines a theme validated by a Zod schema (see [ADR-007](adr/007-tenant-config-schema-service-layer.md)):

```typescript
// From server/schemas/store-settings.ts
interface ThemeConfig {
  name: string; // Theme identifier
  displayName?: string | null; // Human-readable name
  colors: ThemeColors; // 6 required + 34 optional OKLCH colors
  radius?: string | null; // Base border radius (e.g., "0.625rem")
  typography?: ThemeTypography | null;
}
```

The 6 required colors are: `primary`, `primaryForeground`, `secondary`, `secondaryForeground`, `background`, `foreground`. The remaining 36 optional colors are 26 derived palette colors (card, muted, accent, destructive, border, input, ring, chart1-5, sidebar\*, etc.), derived server-side from the 6 core colors when null/omitted, plus 10 surface keys (top bar, footer, nav bar, site, button backgrounds, and top-bar/footer/button text).

### Color Derivation

The `deriveThemeColors()` function in `server/utils/theme.ts` fills in all 26 derived palette colors from the 6 core colors using OKLCH color space manipulation. The 10 surface keys are resolved separately by the CSS emitter via `SURFACE_FALLBACKS`, so every surface variable is always defined. A key the merchant API omits takes its storefront default (`server/utils/storefront-settings-defaults.ts`, e.g. `#ffffff` button text), and so does `""`, which is not a colour and is stripped at the parse; the fallback applies only to `null`. Button text falls back to `var(--primary-foreground)` and purchase button text to `var(--button-text)`, mirroring the background chain. API-provided non-null values are preserved.

### Dynamic CSS Generation

The `generateTenantCss()` function in `server/utils/tenant-css.ts` creates CSS from derived colors, radius variants, and override CSS:

```typescript
// Input: 6 core OKLCH colors
// Output: CSS with all 40 color variables + base radius
[data-theme='acme'] {
  --primary: oklch(0.47 0.13 195.71);
  --primary-foreground: oklch(0.985 0 0);
  /* ... all 40 colors */
  --radius: 0.625rem;
}
// Radius variants (sm/md/lg/xl) are defined in tailwind.css @theme inline
// via calc(var(--radius) - Npx) — single source of truth.
```

---

## API Layer

### Client-Side API Access

Use `useFetch` for API calls from a component or composable:

```typescript
// In a component or composable
const { data, pending, error, refresh } = useFetch<ResponseType>(
  '/api/endpoint',
  {
    dedupe: 'defer',
  },
);
```

`dedupe` is a per-call-site choice. `'defer'` keeps an in-flight request and drops the duplicate —
the right choice where the request key is stable, which covers most calls here. `'cancel'` (Nuxt's
default) aborts the in-flight request instead, so the newest parameters win.

### Server API Routes

API routes in `server/api/` automatically have access to:

- Tenant context via `event.context.tenant`
- KV storage via `useStorage('kv')`
- Runtime config via `useRuntimeConfig(event)` (always pass the event!)

### CMS Service (`server/services/cms.ts`)

The CMS service wraps Geins SDK calls for menus, pages, and widget areas with:

- **Language fallback**: Menus retry without `languageId` when content doesn't exist for the user's locale. Widget areas always carry `languageId` and pages do not fallback (different aliases per language).
- **Preview mode**: Menu, page and area reads send the Merchant Center preview token (`cms_preview_token` cookie) as the user token, in place of the session token. Menu and area reads never send `preview: true`: with that flag Geins answers every area with the draft. The token is a key to CMS drafts, not a sign-in; every other read uses the session.
- **Page drafts**: Geins gives a page draft only with `preview: true`, and then for any alias, with the draft's own id. In preview the page read is made with and without the flag, and the flagged answer is shown only when it is page-shaped (blocks, no family, page area 0) and belongs to the URL: its title, slugified as Geins makes aliases, is the alias, or the published page there has the same title. Preview entry lands a page draft on that slug instead of the start page.
- **Display setting**: Widget area queries fetch both the `desktop` and `mobile` legs and merge them; the client shows each container by breakpoint.
- **LRU caching**: Menu and area results cached with 60s TTL. The cache is bypassed while a preview token is present; a signed-in caller gets its own cache key rather than no cache (ADR-014).

### Caching

`/api/config` is not cached: it maps the config the tenant plugin already put on the request.
`/api/markets` reshapes the storefront's channel markets, which `getChannelMarkets`
(`server/utils/channel-markets.ts`) caches with `defineCachedFunction`:

- SWR (stale-while-revalidate) enabled
- 1-hour max age
- One entry per storefront, cleared by the config webhook and when the store settings change

### External API Proxy

The `server/api/external/[...].ts` handler proxies requests to external APIs with tenant context. The base URL is configurable via runtime config (`NUXT_EXTERNAL_API_BASE_URL`):

```typescript
// Request: GET /api/external/products
// Proxied to: {externalApiBaseUrl}/{tenantHostname}/products
// Default: https://api.app.com/{tenantHostname}/products
```

---

## Configuration

### Environment Variables

See [`.env.example`](https://github.com/geins-io/sales-portal/blob/main/.env.example) for the full list. Key variables:

| Variable                         | Description                                                | Default                 |
| -------------------------------- | ---------------------------------------------------------- | ----------------------- |
| `NUXT_MERCHANT_API_URL`          | Merchant-api GraphQL URL the Geins SDK talks to            | empty = the SDK default |
| `NUXT_GEINS_TENANT_API_URL`      | Geins Tenant API URL (server-only)                         | —                       |
| `NUXT_STORAGE_DRIVER`            | KV storage: `memory` or `redis` (see below)                | `memory`                |
| `NUXT_STORAGE_REDIS_URL`         | Redis URL or Litium Cloud Sentinel string (see below)      | —                       |
| `NUXT_STORAGE_REDIS_PASSWORD`    | Redis password when not in the connection string           | —                       |
| `NUXT_HEALTH_CHECK_SECRET`       | Secret for detailed `/api/health` metrics                  | —                       |
| `NUXT_HEALTH_RSS_DEGRADED_MB`    | RSS above this reports `degraded`                          | `500`                   |
| `NUXT_HEALTH_RSS_UNHEALTHY_MB`   | RSS above this reports `unhealthy` (503)                   | `1200`                  |
| `NUXT_WEBHOOK_SECRET`            | Webhook signature verification secret                      | —                       |
| `NUXT_SENTRY_DSN`                | Sentry DSN (server-only)                                   | —                       |
| `LOG_LEVEL`                      | Logging verbosity (`debug`/`info`/`warn`/`error`/`silent`) | `info`                  |
| `OTEL_EXPORTER_OTLP_ENDPOINT`    | Exports server logs, traces and metrics over OTLP          | —                       |
| `OTEL_LOGS_EXPORTER`             | `none` keeps logs on the console with an endpoint set      | —                       |
| `NUXT_PUBLIC_FEATURES_ANALYTICS` | Enable analytics scripts                                   | `false`                 |
| `RUNNING_IN_LITIUM_CLOUD`        | `true` behind the Litium Cloud edge (see below)            | —                       |
| `LITIUMCLOUD_HEALTH_TOKEN`       | Litium Cloud probe key for the detailed `/api/health`      | —                       |
| `TENANT_LOOKUP_HOSTNAME`         | Testing aid: look every request up as this hostname        | —                       |

- `NUXT_STORAGE_DRIVER=redis` mounts `kv` on Redis at startup, keys prefixed `sales-portal:`.
  `NUXT_STORAGE_REDIS_URL` is a `redis://`/`rediss://` URL (Azure) or the Sentinel string Litium
  Cloud injects, `host:26379,host:26379,serviceName=mymaster`, with the password in
  `NUXT_STORAGE_REDIS_PASSWORD`. `memory` (or empty) keeps `kv` in memory, per instance; any other
  driver, or `redis` without a connection string, stops the server from starting.
- `RUNNING_IN_LITIUM_CLOUD=true`: the host comes from `X-Forwarded-Host`, the scheme from
  `X-Forwarded-Proto` (https unless it says `http`), and the client IP from `X-Forwarded-For`.
  Litium CDN replaces all three with values of its own, so they are trusted as is. Unset, the
  server drops `X-Forwarded-Host` from every request.
- `LITIUMCLOUD_HEALTH_TOKEN` is the `x-api-key` the Litium Cloud probes send; it replaces
  `NUXT_HEALTH_CHECK_SECRET` there.
- `OTEL_EXPORTER_OTLP_ENDPOINT`: see [OpenTelemetry Export](#opentelemetry-export-litium-cloud).

### Runtime Configuration

Access runtime config in:

**Server-side:**

```typescript
const config = useRuntimeConfig();
console.log(config.geins.tenantApiUrl); // Private
console.log(config.public.appName); // Public
```

**Client-side:**

```typescript
const config = useRuntimeConfig();
console.log(config.public.appName); // Only public values
```

---

## Error Handling & Logging

### Error Codes

Standard error codes are defined in `server/utils/errors.ts`:

| Code                 | HTTP Status | Description               |
| -------------------- | ----------- | ------------------------- |
| `TENANT_NOT_FOUND`   | 404         | No tenant for hostname    |
| `TENANT_INACTIVE`    | 403         | Tenant is disabled        |
| `VALIDATION_ERROR`   | 422         | Request validation failed |
| `EXTERNAL_API_ERROR` | 502         | External service failure  |
| `STORAGE_ERROR`      | 500         | KV storage failure        |

### Creating Errors

```typescript
import { createAppError, ErrorCode } from '../utils/errors';

// Simple error
throw createAppError(ErrorCode.NOT_FOUND, 'Product not found');

// With details
throw createAppError(ErrorCode.VALIDATION_ERROR, 'Invalid input', {
  validationErrors: { email: ['Invalid format'] },
});

// Convenience functions
throw createTenantNotFoundError(hostname);
throw createTenantInactiveError(tenantId);
```

### Service Error Handling (`wrapServiceCall`)

All service functions use `wrapServiceCall` for standardized error handling. It catches errors, logs them with context, and re-throws typed application errors:

```typescript
// In a service file
export async function getProducts(event: H3Event) {
  return wrapServiceCall(
    async () => {
      const sdk = await getSdk(event);
      return sdk.products.list();
    },
    'products', // service name for logging
    GeinsError, // known error class to detect
    ErrorCode.BAD_REQUEST, // error code for unknown errors
  );
}
```

See [Patterns: wrapServiceCall](patterns/README.md#wrapservicecall) for details.

### Input Validation

All POST routes use Zod schemas from `server/schemas/api-input.ts` with H3's `readValidatedBody`:

```typescript
import { LoginSchema } from '../../schemas/api-input';

export default defineEventHandler(async (event) => {
  const body = await readValidatedBody(event, LoginSchema.parse);
  // body is typed and validated, invalid input returns 422
});
```

### Logging

Use the structured logger for all server-side logging:

```typescript
import {
  createTenantLogger,
  createRequestLogger,
  logger,
} from '../utils/logger';

// Default logger
logger.info('Application started');
logger.error('Operation failed', error, { context: 'details' });

// Tenant-scoped logger
const log = createTenantLogger(hostname);
log.info('Processing order', { orderId: '123' });

// Request-scoped logger with correlation ID
const requestLog = createRequestLogger(correlationId);
requestLog.info('Processing request', { path: '/api/products' });

// Track custom metrics
logger.trackMetric({
  name: 'order_value',
  value: 99.99,
  unit: 'count',
  dimensions: { currency: 'USD' },
});

// Track external dependencies
logger.trackDependency('Redis', 'cache.redis.io', 15, true);
```

Log levels: `debug` < `info` < `warn` < `error` < `silent` (disables all logging)

### Request Logging

All HTTP requests are automatically logged with:

- **Correlation ID**: Unique identifier for distributed tracing
- **Request timing**: Duration in milliseconds
- **Tenant context**: Tenant ID and hostname
- **Status codes**: HTTP response status

The correlation ID is automatically extracted from incoming headers or generated:

- `X-Correlation-Id`
- `X-Request-Id`
- `traceparent` (W3C Trace Context)

---

## Monitoring & Observability

### Overview

The Sales Portal includes comprehensive monitoring through Azure Application Insights:

```
┌─────────────────────────────────────────────────────────────────────┐
│                         Monitoring Stack                             │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐          │
│  │   Client     │    │   Server     │    │   Azure      │          │
│  │   Errors     │───▶│   Logger     │───▶│ App Insights │          │
│  └──────────────┘    └──────────────┘    └──────┬───────┘          │
│                                                  │                   │
│  ┌──────────────┐    ┌──────────────┐    ┌──────▼───────┐          │
│  │  Health      │    │   Request    │    │ Log Analytics│          │
│  │  Checks      │───▶│   Logging    │───▶│  Workspace   │          │
│  └──────────────┘    └──────────────┘    └──────┬───────┘          │
│                                                  │                   │
│                                           ┌──────▼───────┐          │
│                                           │ Alert Rules  │          │
│                                           │ (Email/SMS)  │          │
│                                           └──────────────┘          │
│                                                                      │
└─────────────────────────────────────────────────────────────────────┘
```

### Client-Side Error Tracking

Use the `useErrorTracking` composable for frontend error reporting:

```typescript
// In a component
const { trackError, trackEvent, startTimer } = useErrorTracking();

// Track an error
try {
  await fetchData();
} catch (error) {
  trackError(error, { component: 'ProductList', action: 'fetchData' });
}

// Track a custom event
trackEvent('product_viewed', { productId: '123', category: 'electronics' });

// Measure performance
const timer = startTimer('api_call');
await fetchData();
const duration = timer.stop(); // Logs metric automatically
```

### Error Boundaries

Use `useErrorBoundary` in parent components to catch and report child errors:

```vue
<script setup>
const { error, clearError } = useErrorBoundary({ component: 'ProductSection' });
</script>

<template>
  <div v-if="error" class="error-state">
    <p>Something went wrong</p>
    <button @click="clearError">Try Again</button>
  </div>
  <slot v-else />
</template>
```

### Health Endpoint

The `/api/health` endpoint provides health status with two response levels for security:

#### Public Response (default)

`GET /api/health`

Returns minimal information suitable for load balancers and public monitoring:

```json
{
  "status": "healthy",
  "timestamp": "2026-01-20T10:30:00.000Z"
}
```

#### Detailed Response (requires secret)

`GET /api/health?key=YOUR_SECRET`

When a valid `HEALTH_CHECK_SECRET` is provided, returns comprehensive metrics:

```json
{
  "status": "healthy",
  "timestamp": "2026-01-20T10:30:00.000Z",
  "version": "1.0.0",
  "environment": "production",
  "uptime": 86400,
  "checks": {
    "storage": {
      "status": "healthy",
      "latency": 5
    },
    "memory": {
      "status": "healthy",
      "details": {
        "heapUsedMB": 128,
        "heapTotalMB": 256,
        "heapUsedPercent": 50
      }
    }
  }
}
```

Configure the secret via environment variable:

```bash
HEALTH_CHECK_SECRET=your-secret-key
```

#### Status Codes

- `200`: Healthy or degraded (still serving traffic)
- `503`: Unhealthy (should not receive traffic)

### Azure Integration

In Azure environments, logs are automatically sent to Application Insights via:

1. **Structured JSON logging**: Production logs are JSON-formatted for parsing
2. **App Insights SDK**: Auto-configured via environment variables
3. **Correlation IDs**: Distributed tracing across services

Configure via environment variables:

- `APPLICATIONINSIGHTS_CONNECTION_STRING`: Connection string from Azure
- `APPINSIGHTS_INSTRUMENTATIONKEY`: Instrumentation key (legacy)
- `LOG_LEVEL`: Minimum log level (debug, info, warn, error, silent)

### OpenTelemetry Export (Litium Cloud)

When an OTLP endpoint is set (`OTEL_EXPORTER_OTLP_ENDPOINT`, or a signal-specific
`OTEL_EXPORTER_OTLP_{LOGS,TRACES,METRICS}_ENDPOINT`), as Litium Cloud does, `server/plugins/00.otel.ts` loads
`server/otel/telemetry.ts` and the OpenTelemetry SDK (`server/otel/sdk.ts`), and exports over OTLP with HTTP/protobuf
(the Litium Cloud default; any other `OTEL_EXPORTER_OTLP_*PROTOCOL` logs a warning). Requests wait until it has
loaded. Without an endpoint, or with `OTEL_SDK_DISABLED=true`, none of that code is loaded.

- traces: a SERVER span per request, named by the matched route, with the outgoing `fetch` calls (undici) as
  child spans. `/_nuxt/*`, `/api/health`, `/favicon.ico` and `/robots.txt` get no spans, nor do their `fetch`
  calls. Query values are masked as `key=***` in the server span's `url.query` and the client spans' `url.full`
  and `url.query`, except `page`, `skip`, `sort`, `tab` and `take` (`server/utils/telemetry-url.ts`). The request
  log (`01.request-logging`) masks its paths the same way, with or without an endpoint;
- metrics: `http.server.request.duration`, `http.client.request.duration` and the Node runtime metrics (event
  loop, heap, GC);
- logs: `logger.ts` lines under the instrumentation scope `app` (context keys become attributes unchanged; the
  error becomes `exception.type`/`exception.message`/`exception.stacktrace`; metrics become `metrics.<name>`;
  `LOG_LEVEL` still filters first), and every `console.*` call, ours and our dependencies', under the scope
  `console`. Only warnings and errors are printed as well, so they reach `kubectl logs` when the collector is
  down. A line logged while a request is handled carries its trace id. Direct writes to `process.stdout`/`stderr`
  still reach the container console.

The SDK reads these variables: `OTEL_SERVICE_NAME` and `OTEL_RESOURCE_ATTRIBUTES` (plus host, process and OS
attributes), `OTEL_LOGS_EXPORTER`, `OTEL_TRACES_EXPORTER` or `OTEL_METRICS_EXPORTER` set to `none` to turn one
signal off (`none` for logs keeps the console output), `OTEL_TRACES_SAMPLER`/`_ARG`,
`OTEL_METRIC_EXPORT_INTERVAL`/`_TIMEOUT`, `OTEL_LOG_LEVEL`, and the exporters' `OTEL_EXPORTER_OTLP_*` settings. An
incoming `traceparent` is continued. On shutdown (SIGTERM/SIGINT) the console is restored and pending telemetry is
flushed.

The OpenTelemetry packages stay on API 1.9 and SDK 2.x, the versions `@sentry/nuxt` accepts. With
`NUXT_SENTRY_DSN` set, Sentry registers the OpenTelemetry globals first and the SDK's registrations are refused,
so at least traces are not exported; the server logs a warning naming the signals that are off. Run Sentry or OTLP export,
not both.

---

## Development Guidelines

### Adding New Tenants

A tenant exists when the merchant API returns settings for its hostname. Registration happens
there, in the merchant admin — not in this repository, and not in a database this application
owns. `resolveTenant()` looks the hostname up on demand and caches the result in KV. The merchant
API's store-settings endpoint is unauthenticated and answers per hostname (confirmed 2026-08-25 and
2026-09-03): no key is sent, and the tenant's storefront API key arrives in the response.

The same rule holds locally: only a hostname the merchant API knows renders, and an unknown one
answers 404; see [Multi-Tenant Architecture](guide/multi-tenant.md#local-development).

### Creating Components

1. Use shadcn-vue components when available:

   ```bash
   pnpm dlx shadcn-vue add button
   ```

2. Place shared components in `app/components/layout/` or `app/components/ui/`

3. Use design tokens for all colors/spacing:
   ```vue
   <template>
     <div class="bg-background text-foreground border-border">
       <!-- Content -->
     </div>
   </template>
   ```

### Adding Pages

1. Create file in `app/pages/`:

   ```
   app/pages/products/[id].vue → /products/:id
   ```

2. Use the `useTenant` composable for tenant-aware data:
   ```vue
   <script setup>
   const { tenant, hasFeature } = useTenant();
   </script>
   ```

### Testing

```bash
# Unit tests (Vitest)
pnpm test

# E2E tests (Playwright)
pnpm test:e2e

# Type checking (strict mode)
pnpm typecheck

# Linting
pnpm lint
pnpm lint:fix

# Format
pnpm format
```

### Building for Production

```bash
# Build production bundle
pnpm build

# Preview production build
pnpm preview
```

---

## SEO & Analytics

### SEO Foundation ([ADR-008](adr/008-seo-foundation.md))

The `@nuxtjs/seo` meta-module provides dynamic `robots.txt`, `sitemap.xml`, and `schema.org` structured data. All config is per-tenant:

- **Server middleware** (`server/middleware/seo-config.ts`) — overrides `site-config` per-request with tenant URL, name, locale, and indexability
- **Client plugin** (`app/plugins/tenant-seo.ts`) — sets meta tags (`og:locale`, `og:image`, `twitter:card`, verification codes), `lang` attribute, `titleTemplate`, and Organization + WebSite JSON-LD
- **Server utility** (`server/utils/seo.ts`) — `buildSiteUrl()` and `isIndexable()` helpers
- **LLM route** (`server/routes/llms.txt.ts`) — per-tenant `/llms.txt` with 1-hour cache

### Analytics & Consent (GDPR)

Analytics scripts (GA/GTM) load through `@nuxt/scripts` registry composables in `app/plugins/tenant-analytics.ts`. Three gates must pass before scripts fire:

1. **Runtime feature flag** — `NUXT_PUBLIC_FEATURES_ANALYTICS=true`
2. **Tenant feature** — `hasFeature('analytics')` (tenant config)
3. **User consent** — `useAnalyticsConsent().consent.value === true`

The `useAnalyticsConsent()` composable stores consent per-tenant in localStorage (`analytics-consent-{tenantId}`) via VueUse `useStorage`. Default is `false`. The plugin uses `useScriptTriggerConsent({ consent })` to keep scripts dormant until consent is granted.

---

## Feature Access Control

The feature access system provides two levels of checks across client and server:

- **`hasFeature(name)`** — simple "is it enabled?" (checks `.enabled` only). Use in templates for UI visibility.
- **`canAccess(name)` / `canAccessFeatureServer()`** — full evaluation (`.enabled` + `.access` rules: auth). Use when authorization matters.

### Architecture

```
shared/utils/feature-access.ts    → Pure evaluator registry (strategy pattern)
app/composables/useFeatureAccess.ts → canAccess() — combines useTenant() + useAuthStore()
server/utils/feature-access.ts    → canAccessFeatureServer(), assertFeatureAccess() (throws 403)
app/middleware/feature.ts         → Route guard using canAccess()
```

### Access Rules

| Rule                | Behavior             |
| ------------------- | -------------------- |
| `'all'`             | Everyone             |
| `'authenticated'`   | Logged-in users only |
| _(no access field)_ | Defaults to `'all'`  |

`{ group }`, `{ accountType }`, `{ permission }` and `{ role }` are retired: the app cannot evaluate them, so `FeatureAccess` no longer represents them. `FeatureAccessSchema` still accepts them so a stored config stays valid, and `normalizeFeatureAccess` (`server/utils/tenant.ts`) rewrites a feature carrying one to `{ enabled: false }` with a warn log. Every object rule is retired now, so the check is fail-closed: a new one is denied until `isEvaluableAccess` is widened for it.

See [Patterns: Feature Access Control](patterns/README.md#feature-access-control) for implementation examples.

---

## Performance Optimizations

### Navigation Performance

Client-side navigation latency is reduced through two techniques:

1. **Parallel Auth Initialization** (`app/plugins/auth-init.ts`)
   - Server awaits `fetchUser()` so SSR HTML is correct; the client fires it without awaiting
   - Auth check runs in parallel with page render instead of sequentially in middleware
   - `fetchUser()` uses promise deduplication — concurrent calls share one in-flight request
   - Middleware still calls `fetchUser()` but awaits the already-in-flight promise

2. **Cache headers for page routes** (`server/middleware/cache-headers.ts`)
   - Page routes get `s-maxage=60, stale-while-revalidate=600`
   - `Vary: host` keeps tenants isolated at a shared cache; authenticated routes belong in the
     exemption list before one is enabled (see ADR-010)
   - Preview requests (`?preview=1` or the preview cookie) are `private, no-store`

Route resolution prefetching was removed in the type-prefixed routing migration (ADR-015). URLs now encode the content type directly in the path, eliminating the need for server-side route classification.

### Caching Strategy Overview

| Layer                  | Scope           | TTL       | What                                  |
| ---------------------- | --------------- | --------- | ------------------------------------- |
| Page cache headers     | Page HTML       | 60s + SWR | Page routes (`Vary: host`)            |
| `defineCachedFunction` | Server function | 1 hour    | Channel markets (`getChannelMarkets`) |
| `useAsyncData` payload | SSR → client    | Hydration | All `useAsyncData` calls              |

---

## Security

### Content Security Policy

The `nuxt-security` module enforces strict CSP with nonce-based script/style loading, SRI, and `strict-dynamic`. See `nuxt.config.ts` `security` block for the full policy.

### CSRF Protection

`server/middleware/csrf-guard.ts` rejects non-JSON content types on mutating API requests (returns 415). Combined with `SameSite=Lax` cookies, this eliminates CSRF without tokens.

### Writes from a stale tab

Tabs share the session cookies. Every write to our own `/api/` routes carries
`x-portal-identity`, the opaque identity the page was rendered for (from
`/api/auth/me`; `app/utils/page-locale-fetch.ts`). `server/middleware/02.identity-guard.ts`
answers 409 `IDENTITY_CHANGED`, naming who is signed in now, when the cookies
hold another identity, so a tab showing customer A never writes for customer B.
A request without the header, with no decided session, or with an expired
sign-in passes: it is a safety net, not access control. For the same cookies,
the identity `/api/auth/me` renders and the one the guard and
`/api/auth/identity` compare with are always the same, so a page never
disagrees with itself; `tests/server/page-identity-agrees-with-itself.test.ts`
runs every session state through both. `identity-watch.client.ts`
also tells the page without a click, by a `BroadcastChannel` and a check when
it becomes visible or comes back with Back.

A page signed out in another tab reloads in place at once, also in a hidden
tab: a public page then shows signed out, a portal page goes to sign-in. The
reloaded page is rendered signed out, so it holds the browser's identity and
nothing tells it to reload again. Someone else signed in, or another customer,
gets a blocking dialog (`AuthIdentityChangedDialog`) that names them.

### Rate Limiting

Pre-configured rate limiters in `server/utils/rate-limiter.ts`:

- Login: 5 requests/min per IP
- Register: 3 requests/min per IP
- Token refresh: 10 requests/min per IP

Rate limiter uses `useStorage('kv')`, shared across instances when `kv` is on Redis (`NUXT_STORAGE_DRIVER=redis`).

### Tenant CSS Sanitization

`server/utils/sanitize.ts` provides `sanitizeTenantCss()`, `sanitizeHtmlAttr()`, `sanitizeUrl()`, and `escapeCssString()` to prevent injection via tenant-provided content.

---

## Discount & Pricing UI

The storefront renders discount and pricing information from Geins through several layers:

### Data Flow

```
Geins GraphQL API → GraphQL fragments (list-product, product) → SDK types
→ commerce.ts types (DetailProduct, ListProduct) → Vue components
```

Key enriched fields from GraphQL (not in base SDK types):

- `discountType` — `NONE | SALE_PRICE | PRICE_CAMPAIGN | PRICE_LIST | EXTERNAL`. A `PRICE_LIST` price (a price list that is not enforced) arrives flagged discounted against the ordinary price, but it is the buyer's agreed price and renders as an ordinary price (`isShownAsDiscount`). Cart lines carry it on `product.discountType`.
- `discountCampaigns` — `{ name, hideTitle }[]`
- `lowestPrice` — EU omnibus directive lowest price (30-day)

The `DetailProduct` interface in `shared/types/commerce.ts` extends `ProductType` with these enriched fields, replacing incompatible SDK shapes (e.g., `DiscountType` enum vs string, `LowestPriceType` vs `LowestPriceInfo`).

### Components

| Component                 | What it shows                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------- |
| `PriceDisplay`            | Selling/regular price, discount percentage badge, discount type label (Sale/Campaign) |
| `ProductCard`             | Campaign badges overlaid on product image                                             |
| `ProductDetails`          | Campaign badges, PriceDisplay with full context                                       |
| `VolumePricingTable`      | Tiered quantity pricing from `CampaignPriceType[]`                                    |
| `CartItem`                | Per-item campaign badges                                                              |
| `CartDrawer` / `CartPage` | Cart-level discount line, applied campaign names                                      |

### Shared Patterns

- **Badges**: the shadcn `Badge` with the `destructive-soft` tone for sales and campaigns
- **Campaign filter**: `filterVisibleCampaigns()` in `shared/types/commerce.ts` — filters `hideTitle: true` campaigns
- **Cart discount getters**: `discountAmount` and `visibleCartCampaigns` live in the cart Pinia store to avoid duplication between CartDrawer and CartPage

---

## Future Considerations

- **Admin Dashboard**: Self-service tenant management
- **CDN & Caching**: Edge caching for static assets (see EDGE-TENANT-CONFIG design doc)
- **A/B Testing**: Feature flagging per tenant
- **GraphQL Codegen**: Type-safe query/mutation types (replacing `Promise<unknown>` returns)

---

_Last updated: April 2026_
